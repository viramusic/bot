import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  ContainerBuilder,
  MessageFlags,
  OverwriteType,
  PermissionFlagsBits,
  TextDisplayBuilder,
  type ButtonInteraction,
  type OverwriteResolvable,
} from "discord.js";
import { postLog, who } from "./logs.js";
import { ROLES } from "./roles.js";

export const TICKET_OPEN_PREFIX = "vira-ticket-open-";
export const TICKET_CLOSE_ID = "vira-ticket-close";
const BRAND_BLUE = 0x2a64e0;

export const TICKET_TYPES = [
  { id: "help", label: "App help", emoji: "🛟", title: "App help" },
  { id: "report", label: "Report a member", emoji: "🚩", title: "Member report" },
  { id: "other", label: "Something else", emoji: "✉️", title: "Other" },
] as const;

/** Roles that can see and close every ticket. */
export const STAFF_ROLE_NAMES = ROLES.slice(0, ROLES.findIndex((role) => role.name === "Support") + 1).map((role) => role.name);

function ticketTopic(userId: string, type: string): string {
  return `Vira ticket · owner:${userId} · type:${type}`;
}

function ownerOf(topic: string | null): string | null {
  return topic?.match(/owner:(\d+)/)?.[1] ?? null;
}

export async function openTicket(interaction: ButtonInteraction, typeId: string): Promise<void> {
  const guild = interaction.guild;
  const type = TICKET_TYPES.find((t) => t.id === typeId);
  if (!guild || !type) return;
  await interaction.deferReply({ ephemeral: true });

  const existing = guild.channels.cache.find(
    (channel) => channel.type === ChannelType.GuildText && ownerOf(channel.topic) === interaction.user.id,
  );
  if (existing) {
    await interaction.editReply(`You already have an open ticket: <#${existing.id}>`);
    return;
  }

  const me = await guild.members.fetchMe();
  const parent = interaction.channel && "parentId" in interaction.channel ? interaction.channel.parentId : null;
  const staffRoles = guild.roles.cache.filter((role) => STAFF_ROLE_NAMES.includes(role.name));
  const access = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AttachFiles];
  const overwrites: OverwriteResolvable[] = [
    { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel], type: OverwriteType.Role },
    { id: interaction.user.id, allow: access, type: OverwriteType.Member },
    { id: me.id, allow: [...access, PermissionFlagsBits.ManageChannels], type: OverwriteType.Member },
    ...staffRoles.map((role) => ({ id: role.id, allow: access, type: OverwriteType.Role })),
  ];

  const safeName = interaction.user.username.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 20) || "member";
  const channel = await guild.channels.create({
    name: `🎫・${type.id}-${safeName}`,
    type: ChannelType.GuildText,
    parent: parent ?? undefined,
    topic: ticketTopic(interaction.user.id, type.id),
    permissionOverwrites: overwrites,
    reason: `Ticket opened by ${interaction.user.tag}`,
  });

  const container = new ContainerBuilder()
    .setAccentColor(BRAND_BLUE)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent([
      `## ${type.emoji} ${type.title}`,
      `Hi <@${interaction.user.id}>, thanks for reaching out. Tell us what’s going on and a staff member will reply here.`,
      type.id === "report" ? "Please include who it’s about, what happened, and screenshots or message links if you have them." : "Screenshots and your Vira version (Settings → About) help us a lot.",
      "-# Only you and staff can see this channel.",
    ].join("\n")))
    .addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(TICKET_CLOSE_ID).setLabel("Close ticket").setEmoji("🔒").setStyle(ButtonStyle.Danger),
    ));
  const staffPing = staffRoles.find((role) => role.name === "Support");
  await channel.send({
    components: [container],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { users: [interaction.user.id], roles: staffPing ? [staffPing.id] : [] },
  });
  if (staffPing) await channel.send({ content: `<@&${staffPing.id}>`, allowedMentions: { roles: [staffPing.id] } });

  await interaction.editReply(`Your ticket is open: <#${channel.id}>`);
  await postLog(guild, "ticket-logs", {
    title: "Ticket opened", color: "good", user: interaction.user, footer: `ID ${interaction.user.id}`,
    lines: [`**By:** ${who(interaction.user)} (${interaction.user.tag})`, `**Type:** ${type.emoji} ${type.title}`, `**Channel:** <#${channel.id}>`],
  });
}

export async function closeTicket(interaction: ButtonInteraction): Promise<void> {
  const channel = interaction.channel;
  if (!interaction.inCachedGuild() || !channel || channel.type !== ChannelType.GuildText) return;
  const owner = ownerOf(channel.topic);
  if (!owner) {
    await interaction.reply({ content: "This isn’t a ticket channel.", ephemeral: true });
    return;
  }
  const isStaff = interaction.member.permissions.has(PermissionFlagsBits.ManageChannels)
    || interaction.member.roles.cache.some((role) => STAFF_ROLE_NAMES.includes(role.name));
  if (!isStaff && interaction.user.id !== owner) {
    await interaction.reply({ content: "Only the person who opened this ticket or staff can close it.", ephemeral: true });
    return;
  }
  await interaction.reply(`🔒 Ticket closed by <@${interaction.user.id}>. This channel will be deleted in 5 seconds.`);

  // Save a transcript before the channel goes.
  const lines: string[] = [];
  let before: string | undefined;
  for (let page = 0; page < 10; page++) {
    const batch = await channel.messages.fetch({ limit: 100, before }).catch(() => null);
    if (!batch?.size) break;
    for (const m of batch.values()) {
      const text = m.content || (m.components.length ? "[panel]" : "");
      const files = m.attachments.map((a) => a.url).join(" ");
      lines.push(`[${m.createdAt.toISOString()}] ${m.author.tag}: ${text}${files ? ` ${files}` : ""}`);
    }
    before = batch.last()?.id;
  }
  const type = channel.topic?.match(/type:(\w+)/)?.[1] ?? "ticket";
  await postLog(interaction.guild, "ticket-logs", {
    title: "Ticket closed", color: "neutral", footer: `Ticket ${channel.id}`,
    lines: [`**Opened by:** <@${owner}>`, `**Closed by:** ${who(interaction.user)}`, `**Type:** ${type}`, `**Messages:** ${lines.length}`],
    file: { name: `transcript-${channel.name.replace(/[^a-z0-9-]/gi, "")}.txt`, content: lines.reverse().join("\n") || "(no messages)" },
  });
  setTimeout(() => {
    channel.delete(`Ticket closed by ${interaction.user.tag}`).catch((error) => console.error("Could not delete ticket:", error));
  }, 5_000);
}
