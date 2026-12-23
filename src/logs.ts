import {
  AttachmentBuilder,
  AuditLogEvent,
  ChannelType,
  ContainerBuilder,
  Events,
  FileBuilder,
  MessageFlags,
  OverwriteType,
  PermissionFlagsBits,
  PermissionsBitField,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
  ThumbnailBuilder,
  type CategoryChannel,
  type Client,
  type Guild,
  type GuildAuditLogsEntry,
  type OverwriteResolvable,
  type User,
} from "discord.js";
import { ROLES } from "./roles.js";
import { findChannel } from "./setup.js";

/** One channel per kind of event, in a staff-only LOGS category. */
export const LOG_CHANNELS = {
  "join-leave": { emoji: "📥", topic: "Members joining and leaving" },
  "member-logs": { emoji: "👤", topic: "Nicknames, server avatars and boosts" },
  "message-logs": { emoji: "💬", topic: "Edited and deleted messages" },
  "mod-logs": { emoji: "🔨", topic: "Bans, kicks, timeouts and blocked links" },
  "role-logs": { emoji: "🎭", topic: "Roles given or taken, and role changes" },
  "channel-logs": { emoji: "📁", topic: "Channels created, changed or deleted" },
  "voice-logs": { emoji: "🔊", topic: "Voice joins, leaves and moves" },
  "ticket-logs": { emoji: "🎫", topic: "Tickets opened and closed, with transcripts" },
  "server-logs": { emoji: "⚙️", topic: "Server settings, invites, emojis, webhooks and bots" },
  "staff-applications": { emoji: "📝", topic: "Applications sent with /staff apply" },
} as const;
export type LogChannel = keyof typeof LOG_CHANNELS;

const LOG_CATEGORY = "LOGS";
const LOG_CATEGORY_EMOJI = "📋";
/** Roles that can read the logs: Owner down to Moderation. */
const LOG_VIEWER_ROLES = ROLES.slice(0, ROLES.findIndex((role) => role.name === "Moderation") + 1).map((role) => role.name);

const COLORS = {
  good: 0x12cfa0,
  bad: 0xef4560,
  warn: 0xf2a93b,
  info: 0x3f72ec,
  neutral: 0x7f8c9d,
};
export type LogColor = keyof typeof COLORS;

// ---------------------------------------------------------------- channels

/** Creates the LOGS category and its channels if missing. Never deletes anything. */
export async function ensureLogChannels(guild: Guild): Promise<{ created: string[] }> {
  const me = await guild.members.fetchMe();
  const viewers = guild.roles.cache.filter((role) => LOG_VIEWER_ROLES.includes(role.name));
  const overwrites: OverwriteResolvable[] = [
    { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel], type: OverwriteType.Role },
    { id: me.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.AttachFiles, PermissionFlagsBits.ReadMessageHistory], type: OverwriteType.Member },
    ...viewers.map((role) => ({ id: role.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory], deny: [PermissionFlagsBits.SendMessages], type: OverwriteType.Role })),
  ];

  const created: string[] = [];
  let category = guild.channels.cache.find(
    (c): c is CategoryChannel => c.type === ChannelType.GuildCategory && c.name.replace(/^[^A-Za-z0-9]+/, "").trim().toUpperCase() === LOG_CATEGORY,
  );
  if (!category) {
    category = await guild.channels.create({
      name: `${LOG_CATEGORY_EMOJI} ${LOG_CATEGORY}`, type: ChannelType.GuildCategory, permissionOverwrites: overwrites, reason: "Vira staff logs",
    });
    created.push(LOG_CATEGORY);
  } else {
    await category.permissionOverwrites.set(overwrites, "Keep Vira logs staff-only");
  }

  for (const [name, spec] of Object.entries(LOG_CHANNELS)) {
    const existing = findChannel(guild, name);
    if (existing) {
      if (existing.parentId !== category.id && "setParent" in existing) await existing.setParent(category.id, { lockPermissions: true });
      else if ("lockPermissions" in existing) await existing.lockPermissions();
      continue;
    }
    await guild.channels.create({
      name: `${spec.emoji}・${name}`,
      type: ChannelType.GuildText,
      parent: category.id,
      topic: spec.topic,
      permissionOverwrites: overwrites,
      reason: "Vira staff logs",
    });
    created.push(name);
  }
  return { created };
}

// ---------------------------------------------------------------- posting

export interface LogEntry {
  title: string;
  lines: (string | false | null | undefined)[];
  color?: LogColor;
  /** Shown as a thumbnail, usually the member involved. */
  user?: User | null;
  /** Text attached as a downloadable file. */
  file?: { name: string; content: string };
  footer?: string;
}

const time = (date: Date | number = Date.now()) => `<t:${Math.floor(new Date(date).getTime() / 1000)}:f>`;
export const who = (user: User | { id: string } | null | undefined) => (user ? `<@${user.id}>` : "someone");
export const clip = (text: string, max = 900) => (text.length > max ? `${text.slice(0, max)}…` : text);
export const quote = (text: string) => clip(text).split("\n").map((line) => `> ${line}`).join("\n");

/** Messages the bot replaced itself (suggestions), so their deletion isn’t logged. */
export const skipDeleteLog = new Set<string>();

export async function postLog(guild: Guild, channelName: LogChannel, entry: LogEntry): Promise<void> {
  const channel = findChannel(guild, channelName);
  if (!channel || !("send" in channel)) return;

  const body = [`### ${LOG_CHANNELS[channelName].emoji} ${entry.title}`, ...entry.lines.filter(Boolean)].join("\n");
  const container = new ContainerBuilder().setAccentColor(COLORS[entry.color ?? "info"]);
  if (entry.user) {
    container.addSectionComponents(new SectionBuilder()
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(clip(body, 3500)))
      .setThumbnailAccessory(new ThumbnailBuilder().setURL(entry.user.displayAvatarURL({ size: 128, extension: "png" }))));
  } else {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(clip(body, 3500)));
  }

  const files = [];
  if (entry.file) {
    files.push(new AttachmentBuilder(Buffer.from(entry.file.content, "utf8"), { name: entry.file.name }));
    container.addFileComponents(new FileBuilder().setURL(`attachment://${entry.file.name}`));
  }
  container
    .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${entry.footer ? `${entry.footer} · ` : ""}${time()}`));

  await channel.send({ components: [container], files, flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } })
    .catch((error) => console.error(`Log to #${channelName} failed:`, error.message ?? error));
}

// ---------------------------------------------------------------- audit log helpers

function permissionNames(value: unknown): string[] {
  try {
    return new PermissionsBitField(BigInt(String(value ?? 0))).toArray();
  } catch {
    return [];
  }
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "*none*";
  if (typeof value === "boolean") return value ? "on" : "off";
  if (Array.isArray(value)) return value.map((v) => (typeof v === "object" && v && "name" in v ? (v as { name: string }).name : String(v))).join(", ") || "*none*";
  if (typeof value === "object") return "*changed*";
  return `\`${clip(String(value), 120).replace(/`/g, "ˋ")}\``;
}

/** "name: old → new" lines for an audit log entry; permissions shown as added and removed names. */
function changeLines(entry: GuildAuditLogsEntry): string[] {
  const lines: string[] = [];
  for (const change of entry.changes) {
    const key = String(change.key);
    if (["permissions", "allow", "deny"].includes(key)) {
      const before = new Set(permissionNames(change.old));
      const after = new Set(permissionNames(change.new));
      const added = [...after].filter((p) => !before.has(p));
      const removed = [...before].filter((p) => !after.has(p));
      if (added.length) lines.push(`**${key}** ➕ ${added.join(", ")}`);
      if (removed.length) lines.push(`**${key}** ➖ ${removed.join(", ")}`);
      continue;
    }
    if (key === "$add" || key === "$remove") continue;
    if (key === "color" || key === "colors") {
      lines.push(`**colour** changed`);
      continue;
    }
    lines.push(`**${key.replace(/_/g, " ")}**: ${formatValue(change.old)} → ${formatValue(change.new)}`);
  }
  return lines.slice(0, 12);
}

const reasonLine = (entry: GuildAuditLogsEntry) => (entry.reason ? `**Reason:** ${clip(entry.reason, 300)}` : null);
const byLine = (entry: GuildAuditLogsEntry) => `**By:** ${who(entry.executor ?? (entry.executorId ? { id: entry.executorId } : null))}`;

function targetName(entry: GuildAuditLogsEntry): string {
  const target = entry.target as { name?: string; id?: string; tag?: string; code?: string } | null;
  if (!target) return entry.targetId ? `\`${entry.targetId}\`` : "unknown";
  if ("code" in target && target.code) return `\`discord.gg/${target.code}\``;
  return target.name ? `**${target.name}**` : target.id ? `<#${target.id}>` : "unknown";
}

async function handleAuditEntry(entry: GuildAuditLogsEntry, guild: Guild): Promise<void> {
  const A = AuditLogEvent;
  const target = entry.target as User | null;
  const footer = `ID ${entry.targetId ?? entry.id}`;
  switch (entry.action) {
    case A.MemberBanAdd:
      return postLog(guild, "mod-logs", { title: "Member banned", color: "bad", user: target, footer, lines: [`**Member:** ${who(target)}${target?.tag ? ` (${target.tag})` : ""}`, byLine(entry), reasonLine(entry)] });
    case A.MemberBanRemove:
      return postLog(guild, "mod-logs", { title: "Member unbanned", color: "good", user: target, footer, lines: [`**Member:** ${who(target)}${target?.tag ? ` (${target.tag})` : ""}`, byLine(entry), reasonLine(entry)] });
    case A.MemberKick:
      return postLog(guild, "mod-logs", { title: "Member kicked", color: "bad", user: target, footer, lines: [`**Member:** ${who(target)}${target?.tag ? ` (${target.tag})` : ""}`, byLine(entry), reasonLine(entry)] });
    case A.MemberPrune:
      return postLog(guild, "mod-logs", { title: "Members pruned", color: "bad", lines: [`**Removed:** ${(entry.extra as { removed?: number } | null)?.removed ?? "?"} members`, byLine(entry)] });
    case A.MemberUpdate: {
      const timeout = entry.changes.find((c) => c.key === "communication_disabled_until");
      if (!timeout) return; // nicknames are logged from the member event
      const until = timeout.new ? new Date(String(timeout.new)) : null;
      return postLog(guild, "mod-logs", {
        title: until ? "Member timed out" : "Timeout removed", color: until ? "warn" : "good", user: target, footer,
        lines: [`**Member:** ${who(target)}`, until ? `**Until:** <t:${Math.floor(until.getTime() / 1000)}:f> (<t:${Math.floor(until.getTime() / 1000)}:R>)` : null, byLine(entry), reasonLine(entry)],
      });
    }
    case A.MemberRoleUpdate: {
      const added = entry.changes.find((c) => c.key === "$add")?.new as { id: string }[] | undefined;
      const removed = entry.changes.find((c) => c.key === "$remove")?.new as { id: string }[] | undefined;
      return postLog(guild, "role-logs", {
        title: "Member roles changed", color: "info", user: target, footer,
        lines: [
          `**Member:** ${who(target)}`,
          added?.length ? `**Added:** ${added.map((r) => `<@&${r.id}>`).join(" ")}` : null,
          removed?.length ? `**Removed:** ${removed.map((r) => `<@&${r.id}>`).join(" ")}` : null,
          byLine(entry), reasonLine(entry),
        ],
      });
    }
    case A.RoleCreate:
      return postLog(guild, "role-logs", { title: "Role created", color: "good", footer, lines: [`**Role:** <@&${entry.targetId}>`, byLine(entry), ...changeLines(entry).filter((l) => !l.startsWith("**permissions**"))] });
    case A.RoleDelete:
      return postLog(guild, "role-logs", { title: "Role deleted", color: "bad", footer, lines: [`**Role:** ${formatValue(entry.changes.find((c) => c.key === "name")?.old)}`, byLine(entry)] });
    case A.RoleUpdate:
      return postLog(guild, "role-logs", { title: "Role changed", color: "warn", footer, lines: [`**Role:** <@&${entry.targetId}>`, byLine(entry), ...changeLines(entry)] });
    case A.ChannelCreate:
      return postLog(guild, "channel-logs", { title: "Channel created", color: "good", footer, lines: [`**Channel:** <#${entry.targetId}>`, byLine(entry)] });
    case A.ChannelDelete:
      return postLog(guild, "channel-logs", { title: "Channel deleted", color: "bad", footer, lines: [`**Channel:** ${formatValue(entry.changes.find((c) => c.key === "name")?.old)}`, byLine(entry)] });
    case A.ChannelUpdate:
      return postLog(guild, "channel-logs", { title: "Channel changed", color: "warn", footer, lines: [`**Channel:** <#${entry.targetId}>`, byLine(entry), ...changeLines(entry)] });
    case A.ChannelOverwriteCreate:
    case A.ChannelOverwriteUpdate:
    case A.ChannelOverwriteDelete: {
      const extra = entry.extra as { id?: string; type?: number; name?: string } | null;
      const subject = extra?.id ? (extra.type === 0 ? `<@&${extra.id}>` : `<@${extra.id}>`) : "someone";
      const verb = entry.action === A.ChannelOverwriteCreate ? "added" : entry.action === A.ChannelOverwriteDelete ? "removed" : "changed";
      return postLog(guild, "channel-logs", { title: `Channel permissions ${verb}`, color: "warn", footer, lines: [`**Channel:** <#${entry.targetId}>`, `**For:** ${subject}`, byLine(entry), ...changeLines(entry)] });
    }
    case A.GuildUpdate:
      return postLog(guild, "server-logs", { title: "Server settings changed", color: "warn", lines: [byLine(entry), ...changeLines(entry)] });
    case A.InviteCreate:
      return postLog(guild, "server-logs", { title: "Invite created", color: "info", lines: [`**Invite:** ${targetName(entry)}`, byLine(entry), ...changeLines(entry).filter((l) => /max uses|max age|temporary|channel id/.test(l))] });
    case A.InviteDelete:
      return postLog(guild, "server-logs", { title: "Invite deleted", color: "neutral", lines: [`**Invite:** ${formatValue(entry.changes.find((c) => c.key === "code")?.old)}`, byLine(entry)] });
    case A.EmojiCreate:
    case A.EmojiDelete:
    case A.EmojiUpdate:
    case A.StickerCreate:
    case A.StickerDelete:
    case A.StickerUpdate: {
      const kind = entry.action >= A.StickerCreate ? "Sticker" : "Emoji";
      const verb = [A.EmojiCreate, A.StickerCreate].includes(entry.action) ? "added" : [A.EmojiDelete, A.StickerDelete].includes(entry.action) ? "deleted" : "changed";
      return postLog(guild, "server-logs", { title: `${kind} ${verb}`, color: verb === "deleted" ? "bad" : verb === "added" ? "good" : "warn", lines: [byLine(entry), ...changeLines(entry)] });
    }
    case A.WebhookCreate:
    case A.WebhookDelete:
    case A.WebhookUpdate: {
      const verb = entry.action === A.WebhookCreate ? "created" : entry.action === A.WebhookDelete ? "deleted" : "changed";
      return postLog(guild, "server-logs", { title: `Webhook ${verb}`, color: verb === "created" ? "warn" : "neutral", lines: [byLine(entry), ...changeLines(entry)] });
    }
    case A.BotAdd:
      return postLog(guild, "server-logs", { title: "Bot added", color: "warn", user: target, lines: [`**Bot:** ${who(target)}${target?.tag ? ` (${target.tag})` : ""}`, byLine(entry)] });
    case A.IntegrationCreate:
    case A.IntegrationDelete:
      return postLog(guild, "server-logs", { title: entry.action === A.IntegrationCreate ? "Integration added" : "Integration removed", color: "warn", lines: [`**Integration:** ${targetName(entry)}`, byLine(entry)] });
    default:
  }
}

// ---------------------------------------------------------------- events

export function registerLogs(client: Client): void {
  client.on(Events.GuildAuditLogEntryCreate, (entry, guild) => {
    handleAuditEntry(entry, guild).catch((error) => console.error("Audit log entry failed:", error));
  });

  client.on(Events.GuildMemberAdd, (member) => {
    const ageDays = Math.floor((Date.now() - member.user.createdTimestamp) / 86_400_000);
    postLog(member.guild, "join-leave", {
      title: member.user.bot ? "Bot joined" : "Member joined", color: "good", user: member.user, footer: `ID ${member.id}`,
      lines: [
        `**Member:** ${who(member)} (${member.user.tag})`,
        `**Account created:** <t:${Math.floor(member.user.createdTimestamp / 1000)}:R>${ageDays < 7 ? " ⚠️ new account" : ""}`,
        `**Member count:** ${member.guild.memberCount}`,
      ],
    });
  });

  client.on(Events.GuildMemberRemove, (member) => {
    const roles = member.roles?.cache?.filter((r) => r.id !== member.guild.id).map((r) => `<@&${r.id}>`) ?? [];
    postLog(member.guild, "join-leave", {
      title: "Member left", color: "bad", user: member.user, footer: `ID ${member.id}`,
      lines: [
        `**Member:** ${who(member)} (${member.user?.tag ?? "unknown"})`,
        member.joinedAt ? `**Joined:** <t:${Math.floor(member.joinedAt.getTime() / 1000)}:R>` : null,
        roles.length ? `**Roles:** ${roles.join(" ")}` : null,
        `**Member count:** ${member.guild.memberCount}`,
      ],
    });
  });

  client.on(Events.GuildMemberUpdate, (before, after) => {
    if (before.partial) return;
    const lines: string[] = [];
    if (before.nickname !== after.nickname) lines.push(`**Nickname:** ${formatValue(before.nickname)} → ${formatValue(after.nickname)}`);
    if (before.avatar !== after.avatar) lines.push("**Server avatar** changed");
    if (!before.premiumSince && after.premiumSince) lines.push("🚀 **Started boosting the server!**");
    if (before.premiumSince && !after.premiumSince) lines.push("**Stopped boosting**");
    if (!lines.length) return;
    postLog(after.guild, "member-logs", { title: "Member updated", color: "info", user: after.user, footer: `ID ${after.id}`, lines: [`**Member:** ${who(after)}`, ...lines] });
  });

  client.on(Events.MessageUpdate, async (before, updated) => {
    // Edits of messages from before the bot started arrive half-filled; fetch the rest.
    const after = updated.partial ? await updated.fetch().catch(() => null) : updated;
    if (!after?.guild || after.author?.bot || before.content === after.content) return;
    if (before.partial || before.content == null) {
      // Sent before the bot started: Discord gives no old content.
      postLog(after.guild, "message-logs", {
        title: "Message edited", color: "warn", user: after.author, footer: `Message ${after.id}`,
        lines: [`**By:** ${who(after.author)} in <#${after.channelId}> · [jump](${after.url})`, "**Before:** *not cached*", `**After:**\n${quote(after.content ?? "")}`],
      });
      return;
    }
    postLog(after.guild, "message-logs", {
      title: "Message edited", color: "warn", user: after.author, footer: `Message ${after.id}`,
      lines: [`**By:** ${who(after.author)} in <#${after.channelId}> · [jump](${after.url})`, `**Before:**\n${quote(before.content || "*empty*")}`, `**After:**\n${quote(after.content || "*empty*")}`],
    });
  });

  client.on(Events.MessageDelete, (message) => {
    if (skipDeleteLog.delete(message.id)) return;
    if (!message.guild || message.author?.bot) return;
    const attachments = message.attachments?.map((a) => `\`${a.name}\``) ?? [];
    postLog(message.guild, "message-logs", {
      title: "Message deleted", color: "bad", user: message.author, footer: `Message ${message.id}`,
      lines: [
        `**By:** ${message.author ? who(message.author) : "*unknown (not cached)*"} in <#${message.channelId}>`,
        message.partial ? "*Content not cached: sent before the bot started.*" : message.content ? `**Content:**\n${quote(message.content)}` : null,
        attachments.length ? `**Attachments:** ${attachments.join(", ")}` : null,
      ],
    });
  });

  client.on(Events.MessageBulkDelete, (messages, channel) => {
    if (!("guild" in channel)) return;
    const lines = [...messages.values()].reverse()
      .map((m) => `[${m.createdAt?.toISOString() ?? "?"}] ${m.author?.tag ?? "unknown"}: ${m.content ?? "(not cached)"}`);
    postLog(channel.guild, "message-logs", {
      title: "Messages bulk deleted", color: "bad",
      lines: [`**Channel:** <#${channel.id}>`, `**Count:** ${messages.size}`],
      file: { name: `deleted-${channel.id}.txt`, content: lines.join("\n") },
    });
  });

  client.on(Events.VoiceStateUpdate, (before, after) => {
    const member = after.member ?? before.member;
    if (!member || member.user.bot || before.channelId === after.channelId) return;
    if (!before.channelId) {
      postLog(after.guild, "voice-logs", { title: "Joined voice", color: "good", user: member.user, lines: [`${who(member)} joined <#${after.channelId}>`] });
    } else if (!after.channelId) {
      postLog(after.guild, "voice-logs", { title: "Left voice", color: "neutral", user: member.user, lines: [`${who(member)} left <#${before.channelId}>`] });
    } else {
      postLog(after.guild, "voice-logs", { title: "Moved voice", color: "info", user: member.user, lines: [`${who(member)} moved <#${before.channelId}> → <#${after.channelId}>`] });
    }
  });
}
