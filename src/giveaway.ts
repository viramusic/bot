import { randomInt } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SeparatorBuilder,
  SeparatorSpacingSize,
  SlashCommandBuilder,
  TextDisplayBuilder,
  type AutocompleteInteraction,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Client,
  type GuildMember,
} from "discord.js";
import { clip, postLog } from "./logs.js";
import { PING_ROLES } from "./panels.js";

/**
 * Giveaways: /giveaway start posts a message with an Enter button; when time is up the bot
 * picks random winners, updates the message and announces them. Saved in data/giveaways.json,
 * so a restart never loses one or forgets to end it.
 */

export const GIVEAWAY_ENTER_ID = "vira-gw-enter";
const GOLD = 0xf5c542;
const ENDED = 0x7f8c9d;
const HOST_ROLES = ["Owner", "Team Management", "Community Manager", "Admin"];
const FILE = fileURLToPath(new URL("../data/giveaways.json", import.meta.url));
const MAX_DURATION = 30 * 24 * 60 * 60 * 1000;

interface Giveaway {
  messageId: string;
  channelId: string;
  guildId: string;
  prize: string;
  description?: string;
  winners: number;
  endsAt: number;
  hostId: string;
  requiredRoleId?: string;
  entrants: string[];
  ended: boolean;
  cancelled?: boolean;
  winnerIds: string[];
}

let giveaways: Giveaway[] = [];
let client: Client | null = null;

async function load(): Promise<void> {
  try {
    giveaways = JSON.parse(await readFile(FILE, "utf8"));
  } catch {
    giveaways = [];
  }
}

let saving: Promise<void> = Promise.resolve();
function save(): Promise<void> {
  // One write at a time, always of the latest state.
  saving = saving.then(async () => {
    await mkdir(dirname(FILE), { recursive: true });
    await writeFile(FILE, JSON.stringify(giveaways, null, 2));
  });
  return saving;
}

// ---------------------------------------------------------------- command

export const giveawayCommand = new SlashCommandBuilder()
  .setName("giveaway")
  .setDescription("Run giveaways")
  .addSubcommand((s) => s.setName("start").setDescription("Start a giveaway in this channel")
    .addStringOption((o) => o.setName("prize").setDescription("What they win").setRequired(true).setMaxLength(200))
    .addStringOption((o) => o.setName("duration").setDescription("How long, e.g. 30m, 2h, 1d, 1d12h (max 30 days)").setRequired(true))
    .addIntegerOption((o) => o.setName("winners").setDescription("How many winners (default 1)").setMinValue(1).setMaxValue(20))
    .addStringOption((o) => o.setName("description").setDescription("Extra details or rules").setMaxLength(1000))
    .addRoleOption((o) => o.setName("required-role").setDescription("Only members with this role can enter"))
    .addBooleanOption((o) => o.setName("ping").setDescription("Ping the Giveaway Ping role (default yes)")))
  .addSubcommand((s) => s.setName("end").setDescription("End a giveaway now and pick winners")
    .addStringOption((o) => o.setName("giveaway").setDescription("Which giveaway").setRequired(true).setAutocomplete(true)))
  .addSubcommand((s) => s.setName("reroll").setDescription("Pick new winners for an ended giveaway")
    .addStringOption((o) => o.setName("giveaway").setDescription("Which giveaway").setRequired(true).setAutocomplete(true))
    .addIntegerOption((o) => o.setName("winners").setDescription("How many new winners (default: same as before)").setMinValue(1).setMaxValue(20)))
  .addSubcommand((s) => s.setName("cancel").setDescription("Cancel a running giveaway without winners")
    .addStringOption((o) => o.setName("giveaway").setDescription("Which giveaway").setRequired(true).setAutocomplete(true)))
  .addSubcommand((s) => s.setName("list").setDescription("Show running giveaways"));

/** "1d12h", "30m", "2 h" → milliseconds, or null. */
export function parseDuration(text: string): number | null {
  const units: Record<string, number> = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 };
  const clean = text.toLowerCase().replace(/\s+/g, "");
  if (!/^(\d+[smhdw])+$/.test(clean)) return null;
  let total = 0;
  for (const [, n, unit] of clean.matchAll(/(\d+)([smhdw])/g)) total += Number(n) * units[unit];
  return total;
}

const ts = (ms: number, style = "R") => `<t:${Math.floor(ms / 1000)}:${style}>`;

function canHost(member: GuildMember): boolean {
  return member.permissions.has(PermissionFlagsBits.ManageGuild) || member.roles.cache.some((r) => HOST_ROLES.includes(r.name));
}

// ---------------------------------------------------------------- message

function giveawayMessage(g: Giveaway) {
  const container = new ContainerBuilder().setAccentColor(g.ended ? ENDED : GOLD);
  const lines: (string | null)[] = g.ended
    ? [
      `## 🎁 ${g.prize}`,
      g.cancelled ? "**This giveaway was cancelled.**" : g.winnerIds.length ? `🏆 **Winner${g.winnerIds.length === 1 ? "" : "s"}:** ${g.winnerIds.map((id) => `<@${id}>`).join(", ")}` : "**No one won:** there weren’t any valid entries.",
      `**Entries:** ${g.entrants.length} · **Ended:** ${ts(Math.min(g.endsAt, Date.now()))}`,
      `**Hosted by:** <@${g.hostId}>`,
    ]
    : [
      `## 🎉 GIVEAWAY: ${g.prize}`,
      g.description ? clip(g.description, 1000) : null,
      `**Ends:** ${ts(g.endsAt)} (${ts(g.endsAt, "f")})`,
      `**Winners:** ${g.winners} · **Entries:** ${g.entrants.length}`,
      g.requiredRoleId ? `**Must have:** <@&${g.requiredRoleId}>` : null,
      `**Hosted by:** <@${g.hostId}>`,
    ];
  container
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(lines.filter(Boolean).join("\n")))
    .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small))
    .addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(GIVEAWAY_ENTER_ID)
        .setLabel(g.ended ? "Ended" : `Enter (${g.entrants.length})`)
        .setEmoji("🎉").setStyle(g.ended ? ButtonStyle.Secondary : ButtonStyle.Primary).setDisabled(g.ended),
    ))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(g.ended ? "-# Vira giveaways" : "-# Press Enter to join. Press it again to leave."));
  return { components: [container], allowedMentions: { parse: [] as [] } };
}

async function fetchMessage(g: Giveaway) {
  const channel = await client?.channels.fetch(g.channelId).catch(() => null);
  if (!channel?.isTextBased() || !("messages" in channel)) return null;
  return channel.messages.fetch(g.messageId).catch(() => null);
}

// Entry counts change a lot; batch message edits so Discord's rate limit is never hit.
const pendingEdits = new Map<string, NodeJS.Timeout>();
function scheduleEdit(g: Giveaway): void {
  if (pendingEdits.has(g.messageId)) return;
  pendingEdits.set(g.messageId, setTimeout(async () => {
    pendingEdits.delete(g.messageId);
    const message = await fetchMessage(g);
    await message?.edit(giveawayMessage(g)).catch((error) => console.error("Giveaway edit failed:", error.message));
  }, 3_000));
}

function pickWinners(g: Giveaway, count: number, exclude: string[] = []): string[] {
  const pool = g.entrants.filter((id) => !exclude.includes(id));
  const winners: string[] = [];
  while (winners.length < count && pool.length) winners.push(pool.splice(randomInt(pool.length), 1)[0]);
  return winners;
}

async function endGiveaway(g: Giveaway): Promise<void> {
  if (g.ended) return;
  g.ended = true;
  // People who left the server can't win.
  const guild = client?.guilds.cache.get(g.guildId);
  if (guild) {
    const present = await guild.members.fetch({ user: g.entrants }).catch(() => null);
    if (present) g.entrants = g.entrants.filter((id) => present.has(id));
  }
  g.winnerIds = pickWinners(g, g.winners);
  await save();

  const message = await fetchMessage(g);
  if (message) {
    await message.edit(giveawayMessage(g)).catch(() => undefined);
    await message.reply({
      content: g.winnerIds.length
        ? `🎉 Congratulations ${g.winnerIds.map((id) => `<@${id}>`).join(", ")}! You won **${g.prize}**. <@${g.hostId}> will get in touch.`
        : `The giveaway for **${g.prize}** ended without any valid entries.`,
      allowedMentions: { users: g.winnerIds },
    }).catch(() => undefined);
  }
  if (guild) {
    await postLog(guild, "server-logs", {
      title: "Giveaway ended", color: "info",
      lines: [`**Prize:** ${g.prize}`, `**Entries:** ${g.entrants.length}`, `**Winners:** ${g.winnerIds.map((id) => `<@${id}>`).join(", ") || "none"}`, message ? `[Open giveaway](${message.url})` : null],
    });
  }
}

/** Ends giveaways whose time is up. Runs every 15 seconds, so restarts don't matter. */
export async function startGiveaways(readyClient: Client): Promise<void> {
  client = readyClient;
  await load();
  const tick = async () => {
    for (const g of giveaways.filter((x) => !x.ended && x.endsAt <= Date.now())) {
      await endGiveaway(g).catch((error) => console.error("Ending giveaway failed:", error));
    }
  };
  await tick();
  setInterval(tick, 15_000);
}

// ---------------------------------------------------------------- handlers

function findGiveaway(guildId: string, value: string): Giveaway | undefined {
  const id = value.match(/\d{15,}/g)?.at(-1) ?? value; // accepts a message ID or link
  return giveaways.find((g) => g.guildId === guildId && g.messageId === id);
}

export async function handleGiveawayCommand(interaction: ChatInputCommandInteraction): Promise<void> {
  if (!interaction.inCachedGuild()) return;
  const sub = interaction.options.getSubcommand();

  if (sub === "list") {
    const running = giveaways.filter((g) => g.guildId === interaction.guildId && !g.ended);
    await interaction.reply({
      content: running.length
        ? running.map((g) => `🎁 **${g.prize}** in <#${g.channelId}> · ends ${ts(g.endsAt)} · ${g.entrants.length} entries · [open](https://discord.com/channels/${g.guildId}/${g.channelId}/${g.messageId})`).join("\n")
        : "No giveaways are running.",
      ephemeral: true,
    });
    return;
  }

  if (!canHost(interaction.member)) {
    await interaction.reply({ content: `Only ${HOST_ROLES.join(", ")} or people with Manage Server can run giveaways.`, ephemeral: true });
    return;
  }

  if (sub === "start") {
    const duration = parseDuration(interaction.options.getString("duration", true));
    if (!duration || duration < 60_000 || duration > MAX_DURATION) {
      await interaction.reply({ content: "Use a duration from 1 minute to 30 days, like `30m`, `2h`, `1d` or `1d12h`.", ephemeral: true });
      return;
    }
    const channel = interaction.channel;
    if (!channel || !("send" in channel)) {
      await interaction.reply({ content: "Run this in a text channel.", ephemeral: true });
      return;
    }
    const g: Giveaway = {
      messageId: "",
      channelId: channel.id,
      guildId: interaction.guildId,
      prize: interaction.options.getString("prize", true),
      description: interaction.options.getString("description") ?? undefined,
      winners: interaction.options.getInteger("winners") ?? 1,
      endsAt: Date.now() + duration,
      hostId: interaction.user.id,
      requiredRoleId: interaction.options.getRole("required-role")?.id,
      entrants: [],
      ended: false,
      winnerIds: [],
    };
    const message = await channel.send({ ...giveawayMessage(g), flags: MessageFlags.IsComponentsV2 });
    g.messageId = message.id;
    giveaways.push(g);
    await save();

    const pingRole = interaction.guild.roles.cache.find((r) => r.name === PING_ROLES.find((p) => p.id === "giveaways")?.name);
    if (pingRole && interaction.options.getBoolean("ping") !== false) {
      await channel.send({ content: `<@&${pingRole.id}> a new giveaway just started! 🎉`, allowedMentions: { roles: [pingRole.id] } });
    }
    await interaction.reply({ content: `Giveaway started. It ends ${ts(g.endsAt)}.`, ephemeral: true });
    return;
  }

  const g = findGiveaway(interaction.guildId, interaction.options.getString("giveaway", true));
  if (!g) {
    await interaction.reply({ content: "I couldn’t find that giveaway. Pick one from the list, or paste its message link.", ephemeral: true });
    return;
  }

  if (sub === "end" || sub === "cancel") {
    if (g.ended) {
      await interaction.reply({ content: "That giveaway already ended.", ephemeral: true });
      return;
    }
    await interaction.deferReply({ ephemeral: true });
    if (sub === "cancel") {
      g.ended = true;
      g.cancelled = true;
      await save();
      const message = await fetchMessage(g);
      await message?.edit(giveawayMessage(g)).catch(() => undefined);
      await interaction.editReply(`Cancelled the giveaway for **${g.prize}**. No winners were picked.`);
    } else {
      g.endsAt = Date.now();
      await endGiveaway(g);
      await interaction.editReply(`Ended. ${g.winnerIds.length ? `Winners: ${g.winnerIds.map((id) => `<@${id}>`).join(", ")}` : "There were no valid entries."}`);
    }
    return;
  }

  if (sub === "reroll") {
    if (!g.ended || g.cancelled) {
      await interaction.reply({ content: "You can only reroll a giveaway that has ended normally.", ephemeral: true });
      return;
    }
    const count = interaction.options.getInteger("winners") ?? g.winners;
    const fresh = pickWinners(g, count, g.winnerIds);
    if (!fresh.length) {
      await interaction.reply({ content: "Everyone who entered has already won. There’s nobody left to pick.", ephemeral: true });
      return;
    }
    g.winnerIds = fresh;
    await save();
    const message = await fetchMessage(g);
    await message?.edit(giveawayMessage(g)).catch(() => undefined);
    await message?.reply({
      content: `🔁 Rerolled! Congratulations ${fresh.map((id) => `<@${id}>`).join(", ")}, you won **${g.prize}**!`,
      allowedMentions: { users: fresh },
    });
    await interaction.reply({ content: `New winner${fresh.length === 1 ? "" : "s"}: ${fresh.map((id) => `<@${id}>`).join(", ")}`, ephemeral: true });
  }
}

export async function handleGiveawayButton(interaction: ButtonInteraction): Promise<void> {
  if (!interaction.inCachedGuild()) return;
  const g = giveaways.find((x) => x.messageId === interaction.message.id);
  if (!g || g.ended) {
    await interaction.reply({ content: "This giveaway has ended.", ephemeral: true });
    return;
  }
  if (g.requiredRoleId && !interaction.member.roles.cache.has(g.requiredRoleId)) {
    await interaction.reply({ content: `You need the <@&${g.requiredRoleId}> role to enter this giveaway.`, ephemeral: true, allowedMentions: { parse: [] } });
    return;
  }
  const index = g.entrants.indexOf(interaction.user.id);
  if (index === -1) g.entrants.push(interaction.user.id);
  else g.entrants.splice(index, 1);
  await save();
  scheduleEdit(g);
  await interaction.reply({
    content: index === -1 ? `🎉 You’re in! Good luck. Winners are picked ${ts(g.endsAt)}.` : "You left the giveaway.",
    ephemeral: true,
  });
}

export async function handleGiveawayAutocomplete(interaction: AutocompleteInteraction): Promise<void> {
  const sub = interaction.options.getSubcommand();
  const typed = interaction.options.getFocused().toLowerCase();
  const choices = giveaways
    .filter((g) => g.guildId === interaction.guildId && (sub === "reroll" ? g.ended && !g.cancelled : !g.ended))
    .filter((g) => g.prize.toLowerCase().includes(typed) || g.messageId.includes(typed))
    .slice(-25)
    .reverse()
    .map((g) => ({
      name: clip(`${g.prize} · ${g.ended ? "ended" : "running"} · ${g.entrants.length} entries`, 95),
      value: g.messageId,
    }));
  await interaction.respond(choices);
}

