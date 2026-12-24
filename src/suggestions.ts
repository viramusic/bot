import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, extname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  FileBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  StringSelectMenuBuilder,
  TextDisplayBuilder,
  TextInputBuilder,
  TextInputStyle,
  ThumbnailBuilder,
  type ButtonInteraction,
  type GuildMember,
  type Message,
  type ModalSubmitInteraction,
  type StringSelectMenuInteraction,
} from "discord.js";
import { clip, skipDeleteLog } from "./logs.js";
import { findChannel } from "./setup.js";
import { STAFF_ROLE_NAMES } from "./tickets.js";

/**
 * A normal message in a suggestion or bug channel is replaced by a card with vote buttons, a status
 * and a discussion thread. Bugs work the same, with their own statuses and one "Me too" button. Saved in data/suggestions.json, so votes survive restarts.
 */

export const SUGGESTION_PREFIX = "vira-sug-";
const ID = {
  up: `${SUGGESTION_PREFIX}up`,
  down: `${SUGGESTION_PREFIX}down`,
  manage: `${SUGGESTION_PREFIX}manage`,
  // These three are followed by the card's message ID.
  remove: `${SUGGESTION_PREFIX}remove-`,
  status: `${SUGGESTION_PREFIX}status-`,
  reason: `${SUGGESTION_PREFIX}reason-`, // reason-<status>-<message ID>
};

const FILE = fileURLToPath(new URL("../data/suggestions.json", import.meta.url));
/** Discord allows 4000 characters on one card; this leaves room for the title, status and reason. */
const MAX_TEXT = 3000;

const STATUSES = {
  open: { label: "Open", emoji: "🟡", color: 0xf5c542, closed: false },
  // Suggestions
  planned: { label: "Planned", emoji: "🔵", color: 0x3f72ec, closed: false },
  progress: { label: "In progress", emoji: "🟠", color: 0xff8a3d, closed: false },
  done: { label: "Done", emoji: "🟢", color: 0x12cfa0, closed: true },
  declined: { label: "Declined", emoji: "🔴", color: 0xef4560, closed: true },
  // Bugs
  confirmed: { label: "Confirmed", emoji: "🔵", color: 0x3f72ec, closed: false },
  fixing: { label: "Being fixed", emoji: "🟠", color: 0xff8a3d, closed: false },
  info: { label: "Needs more info", emoji: "🟣", color: 0xc45bd0, closed: false },
  fixed: { label: "Fixed", emoji: "🟢", color: 0x12cfa0, closed: true },
  notbug: { label: "Not a bug", emoji: "⚪", color: 0x7f8c9d, closed: true },
} as const;
type Status = keyof typeof STATUSES;

interface Kind {
  channels: string[];
  emoji: string;
  title: string;
  noun: string;
  statuses: Status[];
}
const KINDS = {
  suggestion: {
    channels: ["app-suggestions", "server-suggestions"], emoji: "💡", title: "Suggestion", noun: "suggestion",
    statuses: ["open", "planned", "progress", "done", "declined"],
  },
  bug: {
    channels: ["report-bugs"], emoji: "🐞", title: "Bug", noun: "bug report",
    statuses: ["open", "confirmed", "fixing", "info", "fixed", "notbug"],
  },
} satisfies Record<string, Kind>;
type KindId = keyof typeof KINDS;

interface SuggestionFile {
  name: string;
  media: boolean;
  spoiler: boolean;
}

interface Suggestion {
  /** Missing on cards made before bug reports existed: those are suggestions. */
  kind?: KindId;
  number: number;
  messageId: string;
  channelId: string;
  guildId: string;
  authorId: string;
  avatarUrl: string;
  text: string;
  files: SuggestionFile[];
  status: Status;
  reason?: string;
  up: string[];
  down: string[];
}

/** Suggestions and bugs are numbered separately. */
let store: { next: number; nextBug: number; items: Suggestion[] } = { next: 1, nextBug: 1, items: [] };

async function load(): Promise<void> {
  try {
    store = { ...store, ...JSON.parse(await readFile(FILE, "utf8")) };
  } catch (error) {
    // Only a missing file means "no suggestions yet". A damaged one must not be overwritten.
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}
const loaded = load();
loaded.catch((error) => console.error("Could not read data/suggestions.json, so suggestions are off:", error));

let saving: Promise<void> = Promise.resolve();
function save(): Promise<void> {
  // One write at a time, always of the latest state. A failed write doesn't block the next one.
  saving = saving.catch(() => undefined).then(async () => {
    await mkdir(dirname(FILE), { recursive: true });
    await writeFile(`${FILE}.tmp`, JSON.stringify(store, null, 2));
    await rename(`${FILE}.tmp`, FILE);
  });
  return saving;
}

const kindOf = (s: Suggestion): Kind => KINDS[s.kind ?? "suggestion"];
/** "Suggestion #4" or "Bug #2". */
const nameOf = (s: Suggestion) => `${kindOf(s).title} #${s.number}`;

// ---------------------------------------------------------------- card

function card(s: Suggestion) {
  const status = STATUSES[s.status];
  const container = new ContainerBuilder()
    .setAccentColor(status.color)
    .addSectionComponents(new SectionBuilder()
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(
        [`### ${kindOf(s).emoji} ${nameOf(s)}`, `**By:** <@${s.authorId}>`, s.text ? `\n${s.text}` : null].filter(Boolean).join("\n"),
      ))
      .setThumbnailAccessory(new ThumbnailBuilder().setURL(s.avatarUrl)));

  const media = s.files.filter((file) => file.media);
  if (media.length) {
    container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
      media.map((file) => new MediaGalleryItemBuilder().setURL(`attachment://${file.name}`).setSpoiler(file.spoiler)),
    ));
  }
  for (const file of s.files.filter((f) => !f.media)) {
    container.addFileComponents(new FileBuilder().setURL(`attachment://${file.name}`).setSpoiler(file.spoiler));
  }

  container
    .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(
      `**Status:** ${status.emoji} ${status.label}${s.reason ? `\n**Reason:** ${s.reason}` : ""}`,
    ));

  const votes = s.kind === "bug"
    ? [new ButtonBuilder().setCustomId(ID.up).setLabel(`Me too (${s.up.length})`).setEmoji("🙋").setStyle(ButtonStyle.Primary)]
    : [
      new ButtonBuilder().setCustomId(ID.up).setLabel(String(s.up.length)).setEmoji("👍").setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(ID.down).setLabel(String(s.down.length)).setEmoji("👎").setStyle(ButtonStyle.Danger),
    ];
  container.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(
    ...votes.map((button) => button.setDisabled(status.closed)),
    new ButtonBuilder().setCustomId(ID.manage).setLabel("Manage").setEmoji("⚙️").setStyle(ButtonStyle.Secondary),
  ));
  return { components: [container], allowedMentions: { parse: [] as [] } };
}

// ---------------------------------------------------------------- new suggestions

async function hint(message: Message, text: string): Promise<void> {
  const reply = await message.reply(text).catch(() => null);
  if (reply) setTimeout(() => void reply.delete().catch(() => undefined), 15_000);
}

/** Turns a message in a suggestion or bug channel into a card. Messages elsewhere are left alone. */
export async function handleSuggestionMessage(message: Message): Promise<void> {
  const { guild, channel } = message;
  if (!guild || message.system || !("send" in channel)) return;
  const kind = (Object.keys(KINDS) as KindId[])
    .find((id) => KINDS[id].channels.some((name) => findChannel(guild, name)?.id === message.channelId));
  if (!kind) return;

  const text = message.content.trim();
  if (!text && !message.attachments.size) return; // stickers, polls and forwards
  if (text.length > MAX_TEXT) {
    await hint(message, `That’s too long for one card. Please keep it under ${MAX_TEXT} characters.`);
    return;
  }

  await loaded;
  const attachments = [...message.attachments.values()];
  const files = attachments.map((a, i): SuggestionFile => ({
    // A plain name, so the attachment:// link always matches.
    name: `file-${i + 1}${extname(a.name).replace(/[^.A-Za-z0-9]/g, "")}`,
    media: /^(image|video)\//.test(a.contentType ?? ""),
    spoiler: a.spoiler,
  }));
  const s: Suggestion = {
    kind,
    number: kind === "bug" ? store.nextBug++ : store.next++,
    messageId: "",
    channelId: channel.id,
    guildId: guild.id,
    authorId: message.author.id,
    avatarUrl: message.author.displayAvatarURL({ size: 128, extension: "png" }),
    text,
    files,
    status: "open",
    up: [],
    down: [],
  };

  // Post and save first, delete last: if anything fails, the original message is still there.
  let posted: Message;
  try {
    posted = await channel.send({
      ...card(s),
      files: attachments.map((a, i) => new AttachmentBuilder(a.url, { name: files[i].name })),
      flags: MessageFlags.IsComponentsV2,
    });
  } catch (error) {
    console.error("Posting a suggestion failed:", error);
    await hint(message, `I couldn’t turn this into a ${KINDS[kind].noun}. If you attached a big file, try without it.`);
    return;
  }
  s.messageId = posted.id;
  store.items.push(s);
  try {
    await save();
  } catch (error) {
    store.items = store.items.filter((item) => item !== s);
    await posted.delete().catch(() => undefined);
    throw error;
  }

  skipDeleteLog.add(message.id);
  await message.delete().catch((error) => {
    skipDeleteLog.delete(message.id);
    console.error("Could not delete the original suggestion message:", error.message);
  });
  await posted.startThread({ name: clip(`#${s.number} ${text.replace(/\s+/g, " ") || KINDS[kind].title}`, 90) })
    .catch((error) => console.error("Could not open a suggestion thread:", error.message));
}

// ---------------------------------------------------------------- buttons, menu and form

function isStaff(member: GuildMember): boolean {
  return member.permissions.has(PermissionFlagsBits.ManageGuild)
    || member.roles.cache.some((role) => STAFF_ROLE_NAMES.includes(role.name));
}

const find = (messageId: string) => store.items.find((s) => s.messageId === messageId);
const GONE = "I couldn’t find that card. It may have been deleted.";

export async function handleSuggestionButton(interaction: ButtonInteraction): Promise<void> {
  if (!interaction.inCachedGuild()) return;
  await loaded;
  const id = interaction.customId;
  const userId = interaction.user.id;

  if (id.startsWith(ID.remove)) {
    const s = find(id.slice(ID.remove.length));
    if (!s) {
      await interaction.update({ content: GONE, components: [] });
      return;
    }
    if (s.authorId !== userId && !isStaff(interaction.member)) return;
    await interaction.deferUpdate();
    const channel = await interaction.guild.channels.fetch(s.channelId);
    if (channel?.isTextBased()) await channel.messages.delete(s.messageId);
    store.items = store.items.filter((item) => item !== s);
    await save();
    await interaction.editReply({ content: `Deleted ${nameOf(s)}.`, components: [] });
    return;
  }

  const s = find(interaction.message.id);
  if (!s) {
    await interaction.reply({ content: GONE, ephemeral: true });
    return;
  }

  if (id === ID.up || id === ID.down) {
    if (STATUSES[s.status].closed) {
      await interaction.reply({ content: `This ${kindOf(s).noun} is closed.`, ephemeral: true });
      return;
    }
    // One vote each: pressing the same button again removes it, the other one switches it.
    const side = id === ID.up ? "up" : "down";
    const had = s[side].includes(userId);
    s.up = s.up.filter((voter) => voter !== userId);
    s.down = s.down.filter((voter) => voter !== userId);
    if (!had) s[side].push(userId);
    await interaction.update(card(s));
    await save();
    return;
  }

  if (id === ID.manage) {
    const staff = isStaff(interaction.member);
    if (!staff && s.authorId !== userId) {
      await interaction.reply({ content: "Only staff or the person who posted this can manage it.", ephemeral: true });
      return;
    }
    const remove = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`${ID.remove}${s.messageId}`).setLabel(`Delete ${kindOf(s).noun}`).setEmoji("🗑️").setStyle(ButtonStyle.Danger),
    );
    const menu = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder().setCustomId(`${ID.status}${s.messageId}`).setPlaceholder("Change the status").addOptions(
        kindOf(s).statuses.map((value) => ({ value, label: STATUSES[value].label, emoji: STATUSES[value].emoji })),
      ),
    );
    await interaction.reply({ content: nameOf(s), components: staff ? [menu, remove] : [remove], ephemeral: true });
  }
}

export async function handleSuggestionSelect(interaction: StringSelectMenuInteraction): Promise<void> {
  if (!interaction.inCachedGuild() || !isStaff(interaction.member)) return;
  const messageId = interaction.customId.slice(ID.status.length);
  const status = interaction.values[0] as Status;
  await interaction.showModal(new ModalBuilder()
    .setCustomId(`${ID.reason}${status}-${messageId}`)
    .setTitle(`Set status: ${STATUSES[status].label}`)
    .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder().setCustomId("reason").setLabel("Reason (optional)").setPlaceholder("Shown on the card and sent to the author")
        .setStyle(TextInputStyle.Paragraph).setMaxLength(500).setRequired(false),
    )));
}

export async function handleSuggestionModal(interaction: ModalSubmitInteraction): Promise<void> {
  if (!interaction.inCachedGuild() || !isStaff(interaction.member)) return;
  await interaction.deferReply({ ephemeral: true });
  await loaded;
  const [status, messageId] = interaction.customId.slice(ID.reason.length).split("-") as [Status, string];
  const s = find(messageId);
  const channel = s ? await interaction.guild.channels.fetch(s.channelId).catch(() => null) : null;
  const message = channel?.isTextBased() ? await channel.messages.fetch(messageId).catch(() => null) : null;
  if (!s || !message) {
    await interaction.editReply(GONE);
    return;
  }

  const changed = s.status !== status;
  s.status = status;
  s.reason = interaction.fields.getTextInputValue("reason").trim() || undefined;
  await save();
  await message.edit(card(s));

  const { label, emoji } = STATUSES[status];
  let note = "";
  if (changed) {
    const dmed = await interaction.client.users.send(s.authorId, {
      content: `${emoji} Your ${kindOf(s).noun} **#${s.number}** in **${interaction.guild.name}** is now **${label}**.${s.reason ? `\n**Reason:** ${s.reason}` : ""}\n${message.url}`,
      allowedMentions: { parse: [] },
    }).then(() => true).catch(() => false);
    note = dmed ? " The author was told by DM." : " I couldn’t DM the author.";
  }
  await interaction.editReply(`${nameOf(s)} is now ${emoji} ${label}.${note}`);
}
