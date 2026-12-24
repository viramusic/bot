import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
  ThumbnailBuilder,
  type ButtonInteraction,
  type Guild,
  type MessageCreateOptions,
  type Role,
} from "discord.js";
import { assetPath, ROLES } from "./roles.js";
import { findChannel } from "./setup.js";
import { STAFF_ROLE_NAMES, TICKET_OPEN_PREFIX, TICKET_TYPES } from "./tickets.js";
import { VERIFY_BUTTON_ID } from "./welcome.js";

const BRAND_BLUE = 0x2a64e0;
const SITE = "https://vira.wtf";
const DOWNLOAD_URL = "https://vira.wtf/download";
const WEB_APP_URL = "https://open.vira.wtf";
const FOOTER = "-# Vira · Official Discord";

export const PING_PREFIX = "vira-ping-";
/** Self-assign notification roles, toggled from the #roles panel. */
export const PING_ROLES = [
  { id: "news", name: "News Ping", emoji: "📢", label: "News" },
  { id: "updates", name: "Updates Ping", emoji: "🚀", label: "App updates" },
  { id: "giveaways", name: "Giveaway Ping", emoji: "🎁", label: "Giveaways" },
] as const;

function link(label: string, emoji: string, url: string): ButtonBuilder {
  return new ButtonBuilder().setLabel(label).setEmoji(emoji).setStyle(ButtonStyle.Link).setURL(url);
}

function mention(guild: Guild, name: string): string {
  const channel = findChannel(guild, name);
  return channel ? `<#${channel.id}>` : `#${name}`;
}

/** A standard panel: blue bar, heading, body, footer, optional buttons. */
function panel(heading: string, body: string[], buttons: ButtonBuilder[] = []): MessageCreateOptions {
  const container = new ContainerBuilder()
    .setAccentColor(BRAND_BLUE)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent([`## ${heading}`, ...body].join("\n")))
    .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(FOOTER));
  if (buttons.length) container.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(buttons));
  return { components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

async function ensurePingRoles(guild: Guild): Promise<Map<string, Role>> {
  const found = new Map<string, Role>();
  for (const ping of PING_ROLES) {
    const role = guild.roles.cache.find((r) => r.name === ping.name)
      ?? await guild.roles.create({ name: ping.name, permissions: [], mentionable: false, reason: "Vira ping role" });
    found.set(ping.id, role);
  }
  return found;
}

function rolesPanel(guild: Guild, pings: Map<string, Role>): MessageCreateOptions {
  const container = new ContainerBuilder()
    .setAccentColor(BRAND_BLUE)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent([
      "## 🔔 Pings",
      "Pick what you want to be pinged for. Press again to turn it off.",
      PING_ROLES.map((ping) => `${ping.emoji} <@&${pings.get(ping.id)!.id}>`).join("  ·  "),
    ].join("\n")))
    .addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(
      PING_ROLES.map((ping) => new ButtonBuilder()
        .setCustomId(`${PING_PREFIX}${ping.id}`).setLabel(ping.label).setEmoji(ping.emoji).setStyle(ButtonStyle.Secondary)),
    ))
    .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Large))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent("## 🎭 Vira roles\nWhat each role on this server means."));

  const files = ROLES.map((role) => new AttachmentBuilder(assetPath(`roles/${role.slug}.gif`), { name: `${role.slug}.gif` }));
  for (const role of ROLES) {
    const discordRole = guild.roles.cache.find((r) => r.name === role.name);
    const tag = discordRole ? `<@&${discordRole.id}>` : `**${role.name}**`;
    container.addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(`### ${role.emoji} ${role.name}\n${tag} · ${role.description}`))
        .setThumbnailAccessory(new ThumbnailBuilder().setURL(`attachment://${role.slug}.gif`)),
    );
  }
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(FOOTER));
  return { components: [container], files, flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

async function staffListPanel(guild: Guild): Promise<MessageCreateOptions> {
  await guild.members.fetch();
  const lines: string[] = [];
  for (const name of STAFF_ROLE_NAMES) {
    const role = guild.roles.cache.find((r) => r.name === name);
    if (!role) continue;
    const spec = ROLES.find((r) => r.name === name)!;
    const members = role.members.filter((m) => !m.user.bot).map((m) => `<@${m.id}>`);
    lines.push(`### ${spec.emoji} ${name}`, members.length ? members.join(", ") : "-# Nobody yet");
  }
  return panel("🛡️ Staff team", [
    "These are the people who run and look after Vira. Staff will never ask for your password or payment details in DMs.",
    ...lines,
    `-# Updated <t:${Math.floor(Date.now() / 1000)}:R>. Run /vira panels to refresh.`,
  ]);
}

/** Builds every panel, keyed by the plain channel name it goes in. */
async function buildPanels(guild: Guild): Promise<Record<string, MessageCreateOptions>> {
  const pings = await ensurePingRoles(guild);
  const donateUrl = process.env.DONATE_URL?.trim();

  return {
    honeypot: panel("🍯 Don’t post here", [
      "This channel is a trap for spam bots and hacked accounts. Real members never need to type here.",
      `Looking for the chat? Head to ${mention(guild, "general")}.`,
    ]),
    rules: panel("📜 Server rules", [
      "**1. Be respectful.** No harassment, hate speech, slurs or personal attacks.",
      "**2. No spam.** No flooding, mass pings or unsolicited ads, in chat or in DMs.",
      "**3. Links.** Only Vira links (vira.wtf, open.vira.wtf, link.vira.wtf) and GIFs are allowed. Others are removed automatically.",
      "**4. Keep it safe for work.** No NSFW, gore or shocking content.",
      "**5. Use the right channel.** Bugs go in " + `${mention(guild, "report-bugs")}, questions in ${mention(guild, "help")} or a ticket, ideas in ${mention(guild, "app-suggestions")}.`,
      "**6. No piracy or cheating tools.** Don’t share cracked software or ways to abuse Vira or other services.",
      "**7. Follow Discord’s rules.** [Terms](https://discord.com/terms) and [Community Guidelines](https://discord.com/guidelines) apply here.",
      "**8. Staff have the final say.** Disagree with a decision? Open a ticket instead of arguing in chat.",
      "",
      "Press **Verify** to accept the rules and unlock the server.",
    ], [
      new ButtonBuilder().setCustomId(VERIFY_BUTTON_ID).setLabel("Verify").setEmoji("✅").setStyle(ButtonStyle.Success),
    ]),
    roles: rolesPanel(guild, pings),
    download: panel("📥 Download Vira", [
      "Vira is a free music app with synced lyrics, playlists and no ads.",
      "**Windows 10 and 11** are supported now. macOS and Linux are coming soon.",
      "The download is always the newest version, and the app updates itself after that.",
      `-# New versions are posted in ${mention(guild, "updates")} and ${mention(guild, "changelog")}.`,
    ], [link("Download for Windows", "⬇️", DOWNLOAD_URL), link("Open in browser", "🌐", WEB_APP_URL)]),
    "mobile-version": panel("📱 Vira on your phone", [
      "There’s no app store version yet, but Vira works in your phone’s browser.",
      `**1.** Open **open.vira.wtf** on your phone.`,
      "**2.** Sign in with the same account as on your computer.",
      "**3.** Add it to your home screen: *Share → Add to Home Screen* on iPhone, *⋮ → Add to Home screen* on Android.",
    ], [link("Open Vira", "📱", WEB_APP_URL)]),
    donate: panel("💸 Support Vira", [
      "Vira is free and has no ads. Donations pay for servers and keep it that way.",
      "Everyone who donates gets the 💎 **Supporter** role. Open a ticket after donating if you don’t get it.",
      donateUrl ? "" : "-# Donations open soon.",
    ].filter(Boolean), donateUrl ? [link("Donate", "💸", donateUrl)] : []),
    tickets: panel("🎫 Support tickets", [
      "Need help from staff in private? Open a ticket and a private channel is made for you and the team.",
      "🛟 **App help:** bugs, sign-in problems, playback issues",
      "🚩 **Report a member:** rule breaks, scams, harassment",
      "✉️ **Something else:** partnerships, Supporter role, anything else",
      `-# For quick public questions, try ${mention(guild, "help")} first.`,
    ], TICKET_TYPES.map((type) => new ButtonBuilder()
      .setCustomId(`${TICKET_OPEN_PREFIX}${type.id}`).setLabel(type.label).setEmoji(type.emoji)
      .setStyle(type.id === "help" ? ButtonStyle.Primary : ButtonStyle.Secondary))),
    help: panel("❓ Help", [
      "Ask anything about Vira here and the community or staff will help.",
      "To get an answer faster, include your Windows version, your Vira version (Settings → About) and what you tried.",
      `Check ${mention(guild, "faq")} first, and open a ticket in ${mention(guild, "tickets")} for anything private, like account issues.`,
    ]),
    faq: panel("📚 FAQ", [
      "**Is Vira really free?**\nYes. Vira is 100% free to download and use, and there are no ads in it.",
      "**Do I need an account?**\nYes, a free one. Sign up with your email, Google or Discord, and your playlists and history stay with your account.",
      "**Which systems does it run on?**\nWindows 10 and 11 for now. macOS and Linux are coming soon. On a phone, use open.vira.wtf.",
      "**What are synced lyrics?**\nLyrics that follow the song. The line being sung lights up and the page scrolls along. Click any line to jump to that moment.",
      "**Can I change how it looks?**\nYes. Pick a light or dark theme and one of nine accent colors, and the whole app follows.",
      `Still stuck? Ask in ${mention(guild, "help")}.`,
    ], [link("Website", "🌐", SITE)]),
    "staff-list": await staffListPanel(guild),
  };
}

export interface PanelResult {
  posted: string[];
  missing: string[];
}

/** Posts every panel, replacing the bot's earlier messages in those channels. */
export async function postPanels(guild: Guild): Promise<PanelResult> {
  const result: PanelResult = { posted: [], missing: [] };
  const panels = await buildPanels(guild);
  const botId = guild.client.user.id;

  for (const [name, message] of Object.entries(panels)) {
    const channel = findChannel(guild, name);
    if (!channel || !("send" in channel) || !channel.isTextBased()) {
      result.missing.push(name);
      continue;
    }
    const recent = await channel.messages.fetch({ limit: 50 }).catch(() => null);
    for (const old of recent?.filter((m) => m.author.id === botId).values() ?? []) {
      await old.delete().catch(() => undefined);
    }
    await channel.send(message);
    result.posted.push(name);
  }
  return result;
}

export async function togglePing(interaction: ButtonInteraction, pingId: string): Promise<void> {
  const ping = PING_ROLES.find((p) => p.id === pingId);
  if (!ping || !interaction.inCachedGuild()) return;
  const role = interaction.guild.roles.cache.find((r) => r.name === ping.name);
  if (!role?.editable) {
    await interaction.reply({ content: "That ping role isn’t set up yet. Ask staff to run /vira panels.", ephemeral: true });
    return;
  }
  if (interaction.member.roles.cache.has(role.id)) {
    await interaction.member.roles.remove(role, "Ping toggled off");
    await interaction.reply({ content: `${ping.emoji} ${ping.label} pings are off.`, ephemeral: true });
  } else {
    await interaction.member.roles.add(role, "Ping toggled on");
    await interaction.reply({ content: `${ping.emoji} You’ll now be pinged for ${ping.label.toLowerCase()}.`, ephemeral: true });
  }
}

/** Gives the verified role to every member who doesn't have it yet. */
export async function giveRoleToEveryone(guild: Guild, roleName: string): Promise<{ given: number; failed: number; role: Role | undefined }> {
  const role = guild.roles.cache.find((r) => r.name === roleName);
  if (!role) return { given: 0, failed: 0, role };
  const members = await guild.members.fetch();
  let given = 0;
  let failed = 0;
  for (const member of members.values()) {
    if (member.user.bot || member.roles.cache.has(role.id)) continue;
    try {
      await member.roles.add(role, "Give every member the Community role");
      given += 1;
    } catch (error) {
      failed += 1;
      console.error(`Could not give ${roleName} to ${member.user.tag}:`, error);
    }
  }
  return { given, failed, role };
}
