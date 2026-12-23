import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ContainerBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  TextDisplayBuilder,
  type ChatInputCommandInteraction,
  type GuildMember,
  type Role,
  type User,
} from "discord.js";
import { clip, postLog, who } from "./logs.js";
import { ROLES } from "./roles.js";
import { resetChannelPermissions } from "./setup.js";

const BRAND_BLUE = 0x2a64e0;
const STAFF_ROLE_NAMES = ROLES.slice(0, ROLES.findIndex((role) => role.name === "Support") + 1).map((role) => role.name);

// ---------------------------------------------------------------- command definitions

const memberOption = (o: import("discord.js").SlashCommandUserOption) => o.setName("member").setDescription("The member").setRequired(true);
const reasonOption = (o: import("discord.js").SlashCommandStringOption) => o.setName("reason").setDescription("Why (shown in logs and sent to them)").setMaxLength(500);

export const modCommand = new SlashCommandBuilder()
  .setName("mod")
  .setDescription("Moderation tools for Vira staff")
  .addSubcommand((s) => s.setName("warn").setDescription("Warn a member (DMs them and saves it)")
    .addUserOption(memberOption).addStringOption((o) => reasonOption(o).setRequired(true)))
  .addSubcommand((s) => s.setName("warnings").setDescription("Show a member's warnings").addUserOption(memberOption))
  .addSubcommand((s) => s.setName("clear-warnings").setDescription("Remove all of a member's warnings").addUserOption(memberOption))
  .addSubcommand((s) => s.setName("timeout").setDescription("Timeout a member")
    .addUserOption(memberOption)
    .addIntegerOption((o) => o.setName("minutes").setDescription("1 to 40,320 minutes (28 days)").setMinValue(1).setMaxValue(40_320).setRequired(true))
    .addStringOption(reasonOption))
  .addSubcommand((s) => s.setName("untimeout").setDescription("Remove a member's timeout").addUserOption(memberOption).addStringOption(reasonOption))
  .addSubcommand((s) => s.setName("kick").setDescription("Kick a member").addUserOption(memberOption).addStringOption(reasonOption))
  .addSubcommand((s) => s.setName("ban").setDescription("Ban a member, even one who already left")
    .addUserOption(memberOption)
    .addStringOption(reasonOption)
    .addIntegerOption((o) => o.setName("delete-days").setDescription("Delete their messages from the last 0 to 7 days").setMinValue(0).setMaxValue(7)))
  .addSubcommand((s) => s.setName("unban").setDescription("Unban someone")
    .addStringOption((o) => o.setName("user-id").setDescription("Their user ID").setRequired(true))
    .addStringOption(reasonOption))
  .addSubcommand((s) => s.setName("purge").setDescription("Delete up to 100 recent messages")
    .addIntegerOption((o) => o.setName("count").setDescription("Number of messages").setMinValue(1).setMaxValue(100).setRequired(true))
    .addUserOption((o) => o.setName("member").setDescription("Only delete this member's messages")))
  .addSubcommand((s) => s.setName("slowmode").setDescription("Set slowmode in this channel")
    .addIntegerOption((o) => o.setName("seconds").setDescription("0 turns it off, up to 21,600 (6 hours)").setMinValue(0).setMaxValue(21_600).setRequired(true)))
  .addSubcommand((s) => s.setName("lock").setDescription("Stop members posting in this channel").addStringOption(reasonOption))
  .addSubcommand((s) => s.setName("unlock").setDescription("Let members post in this channel again"))
  .addSubcommand((s) => s.setName("nick").setDescription("Change or reset a member's nickname")
    .addUserOption(memberOption)
    .addStringOption((o) => o.setName("nickname").setDescription("Leave empty to reset").setMaxLength(32)))
  .addSubcommand((s) => s.setName("user").setDescription("Show info about a member").addUserOption(memberOption));

export const roleCommand = new SlashCommandBuilder()
  .setName("role")
  .setDescription("Manage member roles")
  .addSubcommand((s) => s.setName("add").setDescription("Give a member a role")
    .addUserOption(memberOption).addRoleOption((o) => o.setName("role").setDescription("Role to give").setRequired(true)))
  .addSubcommand((s) => s.setName("remove").setDescription("Take a role from a member")
    .addUserOption(memberOption).addRoleOption((o) => o.setName("role").setDescription("Role to take").setRequired(true)))
  .addSubcommand((s) => s.setName("info").setDescription("Show info about a role")
    .addRoleOption((o) => o.setName("role").setDescription("The role").setRequired(true)))
  .addSubcommand((s) => s.setName("members").setDescription("List who has a role")
    .addRoleOption((o) => o.setName("role").setDescription("The role").setRequired(true)))
  .addSubcommand((s) => s.setName("all").setDescription("Give a role to every member who doesn't have it")
    .addRoleOption((o) => o.setName("role").setDescription("Role to give").setRequired(true)))
  .addSubcommand((s) => s.setName("remove-all").setDescription("Take a role from everyone who has it")
    .addRoleOption((o) => o.setName("role").setDescription("Role to take").setRequired(true)));

// ---------------------------------------------------------------- warnings store

interface Warning { id: number; reason: string; by: string; at: number }
const WARN_FILE = fileURLToPath(new URL("../data/warnings.json", import.meta.url));

async function loadWarnings(): Promise<Record<string, Record<string, Warning[]>>> {
  try {
    return JSON.parse(await readFile(WARN_FILE, "utf8"));
  } catch {
    return {};
  }
}

async function saveWarnings(data: Record<string, Record<string, Warning[]>>): Promise<void> {
  await mkdir(dirname(WARN_FILE), { recursive: true });
  await writeFile(WARN_FILE, JSON.stringify(data, null, 2));
}

// ---------------------------------------------------------------- helpers

const ts = (date: Date | number | null | undefined, style = "R") => (date ? `<t:${Math.floor(new Date(date).getTime() / 1000)}:${style}>` : "unknown");

function card(title: string, lines: (string | null | false | undefined)[]) {
  const container = new ContainerBuilder().setAccentColor(BRAND_BLUE)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(clip([`### ${title}`, ...lines.filter(Boolean)].join("\n"), 3900)));
  return { components: [container], flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral, allowedMentions: { parse: [] as [] } } as const;
}

/** Whether the actor and the bot are both above the target in the role list. */
function canActOn(interaction: ChatInputCommandInteraction<"cached">, target: GuildMember): string | null {
  const me = interaction.guild.members.me!;
  if (target.id === interaction.user.id) return "You can’t do that to yourself.";
  if (target.id === me.id) return "I can’t do that to myself.";
  if (target.id === interaction.guild.ownerId) return "That’s the server owner.";
  const isOwner = interaction.user.id === interaction.guild.ownerId;
  if (!isOwner && target.roles.highest.position >= interaction.member.roles.highest.position) return "They’re at or above your highest role.";
  if (target.roles.highest.position >= me.roles.highest.position) return "They’re at or above my role. Move Vira Systems higher in the role list.";
  return null;
}

/** Whether the actor may hand out or take this role. */
function canManageRole(interaction: ChatInputCommandInteraction<"cached">, role: Role): string | null {
  if (role.managed) return "That role is managed by an integration or bot.";
  if (role.id === interaction.guild.id) return "That’s @everyone.";
  const isOwner = interaction.user.id === interaction.guild.ownerId;
  if (!isOwner && role.position >= interaction.member.roles.highest.position) return "That role is at or above your highest role.";
  if (!role.editable) return "That role is above mine. Move Vira Systems higher in the role list.";
  if (!isOwner && role.permissions.has(PermissionFlagsBits.Administrator) && !interaction.memberPermissions.has(PermissionFlagsBits.Administrator)) {
    return "Only admins can hand out roles with Administrator.";
  }
  return null;
}

async function dm(user: User, text: string): Promise<boolean> {
  return user.send({ content: text, allowedMentions: { parse: [] } }).then(() => true).catch(() => false);
}

function need(interaction: ChatInputCommandInteraction<"cached">, permission: bigint, name: string): boolean {
  if (interaction.memberPermissions.has(permission)) return true;
  void interaction.reply({ content: `You need ${name} to use this.`, ephemeral: true });
  return false;
}

// ---------------------------------------------------------------- /mod

export async function handleMod(interaction: ChatInputCommandInteraction): Promise<void> {
  if (!interaction.inCachedGuild()) return;
  const sub = interaction.options.getSubcommand();
  const guild = interaction.guild;
  const reason = interaction.options.getString("reason")?.trim() || undefined;
  const auditReason = `${reason ?? "No reason given"} (by ${interaction.user.tag})`;
  const serverName = guild.name;

  // Commands that act on a member who must be in the server.
  const loadTarget = async (): Promise<GuildMember | null> => {
    const user = interaction.options.getUser("member", true);
    const member = await guild.members.fetch(user.id).catch(() => null);
    if (!member) {
      await interaction.reply({ content: `${user.tag} isn’t in the server.`, ephemeral: true });
      return null;
    }
    const problem = canActOn(interaction, member);
    if (problem) {
      await interaction.reply({ content: problem, ephemeral: true });
      return null;
    }
    return member;
  };

  switch (sub) {
    case "warn": {
      if (!need(interaction, PermissionFlagsBits.ModerateMembers, "Moderate Members")) return;
      const target = await loadTarget();
      if (!target) return;
      const data = await loadWarnings();
      const list = (data[guild.id] ??= {})[target.id] ??= [];
      const warning = { id: (list.at(-1)?.id ?? 0) + 1, reason: reason!, by: interaction.user.id, at: Date.now() };
      list.push(warning);
      await saveWarnings(data);
      const dmed = await dm(target.user, `⚠️ You were warned in **${serverName}**: ${reason}`);
      await postLog(guild, "mod-logs", {
        title: "Member warned", color: "warn", user: target.user, footer: `ID ${target.id}`,
        lines: [`**Member:** ${who(target)}`, `**By:** ${who(interaction.user)}`, `**Reason:** ${reason}`, `**Warnings now:** ${list.length}`],
      });
      await interaction.reply(card("⚠️ Warning given", [`${who(target)} now has **${list.length}** warning${list.length === 1 ? "" : "s"}.`, `**Reason:** ${reason}`, dmed ? null : "-# Their DMs are closed, so they weren’t told."]));
      return;
    }
    case "warnings": {
      if (!need(interaction, PermissionFlagsBits.ModerateMembers, "Moderate Members")) return;
      const user = interaction.options.getUser("member", true);
      const list = (await loadWarnings())[guild.id]?.[user.id] ?? [];
      await interaction.reply(card(`⚠️ Warnings for ${user.username}`, list.length
        ? list.slice(-15).map((w) => `**#${w.id}** · ${ts(w.at)} by <@${w.by}>\n> ${clip(w.reason, 200)}`)
        : ["No warnings. 🎉"]));
      return;
    }
    case "clear-warnings": {
      if (!need(interaction, PermissionFlagsBits.ModerateMembers, "Moderate Members")) return;
      const user = interaction.options.getUser("member", true);
      const data = await loadWarnings();
      const count = data[guild.id]?.[user.id]?.length ?? 0;
      if (data[guild.id]) delete data[guild.id][user.id];
      await saveWarnings(data);
      await postLog(guild, "mod-logs", { title: "Warnings cleared", color: "good", user, lines: [`**Member:** ${who(user)}`, `**By:** ${who(interaction.user)}`, `**Removed:** ${count}`] });
      await interaction.reply({ content: `Cleared ${count} warning${count === 1 ? "" : "s"} for ${user.tag}.`, ephemeral: true });
      return;
    }
    case "timeout": {
      if (!need(interaction, PermissionFlagsBits.ModerateMembers, "Moderate Members")) return;
      const target = await loadTarget();
      if (!target) return;
      const minutes = interaction.options.getInteger("minutes", true);
      await target.timeout(minutes * 60_000, auditReason);
      const dmed = await dm(target.user, `⏳ You were timed out in **${serverName}** for ${minutes} minute${minutes === 1 ? "" : "s"}.${reason ? ` Reason: ${reason}` : ""}`);
      await interaction.reply({ content: `Timed out ${target.user.tag} for ${minutes} minute${minutes === 1 ? "" : "s"}.${dmed ? "" : " (Their DMs are closed.)"}`, ephemeral: true });
      return;
    }
    case "untimeout": {
      if (!need(interaction, PermissionFlagsBits.ModerateMembers, "Moderate Members")) return;
      const target = await loadTarget();
      if (!target) return;
      await target.timeout(null, auditReason);
      await interaction.reply({ content: `Removed the timeout for ${target.user.tag}.`, ephemeral: true });
      return;
    }
    case "kick": {
      if (!need(interaction, PermissionFlagsBits.KickMembers, "Kick Members")) return;
      const target = await loadTarget();
      if (!target) return;
      const dmed = await dm(target.user, `👢 You were kicked from **${serverName}**.${reason ? ` Reason: ${reason}` : ""}`);
      await target.kick(auditReason);
      await interaction.reply({ content: `Kicked ${target.user.tag}.${dmed ? "" : " (Their DMs are closed.)"}`, ephemeral: true });
      return;
    }
    case "ban": {
      if (!need(interaction, PermissionFlagsBits.BanMembers, "Ban Members")) return;
      const user = interaction.options.getUser("member", true);
      const member = await guild.members.fetch(user.id).catch(() => null);
      if (member) {
        const problem = canActOn(interaction, member);
        if (problem) {
          await interaction.reply({ content: problem, ephemeral: true });
          return;
        }
      }
      const dmed = member ? await dm(user, `🔨 You were banned from **${serverName}**.${reason ? ` Reason: ${reason}` : ""}`) : false;
      const days = interaction.options.getInteger("delete-days") ?? 0;
      await guild.members.ban(user, { reason: auditReason, deleteMessageSeconds: days * 86_400 });
      await interaction.reply({ content: `Banned ${user.tag}.${days ? ` Deleted their messages from the last ${days} day${days === 1 ? "" : "s"}.` : ""}${member && !dmed ? " (Their DMs are closed.)" : ""}`, ephemeral: true });
      return;
    }
    case "unban": {
      if (!need(interaction, PermissionFlagsBits.BanMembers, "Ban Members")) return;
      const id = interaction.options.getString("user-id", true).replace(/\D/g, "");
      const ban = id ? await guild.bans.fetch(id).catch(() => null) : null;
      if (!ban) {
        await interaction.reply({ content: "That user isn’t banned. Check the ID.", ephemeral: true });
        return;
      }
      await guild.members.unban(id, auditReason);
      await interaction.reply({ content: `Unbanned ${ban.user.tag}.`, ephemeral: true });
      return;
    }
    case "purge": {
      if (!need(interaction, PermissionFlagsBits.ManageMessages, "Manage Messages")) return;
      const channel = interaction.channel;
      if (!channel || !("bulkDelete" in channel)) {
        await interaction.reply({ content: "This only works in a text channel.", ephemeral: true });
        return;
      }
      const count = interaction.options.getInteger("count", true);
      const only = interaction.options.getUser("member");
      await interaction.deferReply({ ephemeral: true });
      let toDelete;
      if (only) {
        const recent = await channel.messages.fetch({ limit: 100 });
        toDelete = [...recent.filter((m) => m.author.id === only.id).values()].slice(0, count);
      }
      const deleted = await channel.bulkDelete(toDelete ?? count, true);
      await interaction.editReply(`Removed ${deleted.size} message${deleted.size === 1 ? "" : "s"}${only ? ` from ${only.tag}` : ""}. Messages older than 14 days can’t be bulk deleted.`);
      return;
    }
    case "slowmode": {
      if (!need(interaction, PermissionFlagsBits.ManageChannels, "Manage Channels")) return;
      const channel = interaction.channel;
      if (!channel || !("setRateLimitPerUser" in channel)) {
        await interaction.reply({ content: "Slowmode doesn’t work in this channel.", ephemeral: true });
        return;
      }
      const seconds = interaction.options.getInteger("seconds", true);
      await channel.setRateLimitPerUser(seconds, auditReason);
      await interaction.reply({ content: seconds ? `🐢 Slowmode is now ${seconds} second${seconds === 1 ? "" : "s"}.` : "Slowmode is off." });
      return;
    }
    case "lock":
    case "unlock": {
      if (!need(interaction, PermissionFlagsBits.ManageChannels, "Manage Channels")) return;
      const channel = interaction.channel;
      if (!channel || channel.isThread() || !("permissionOverwrites" in channel)) {
        await interaction.reply({ content: "This only works in a server channel.", ephemeral: true });
        return;
      }
      // Members are @everyone plus the non-staff Vira roles; staff keep posting.
      const memberRoles = [guild.roles.everyone, ...guild.roles.cache.filter((r) => ROLES.some((v) => v.name === r.name) && !STAFF_ROLE_NAMES.includes(r.name)).values()];
      if (sub === "lock") {
        for (const role of memberRoles) {
          await channel.permissionOverwrites.edit(role, { SendMessages: false, SendMessagesInThreads: false, CreatePublicThreads: false, AddReactions: false }, { reason: auditReason });
        }
        await interaction.reply(`🔒 Channel locked by ${who(interaction.user)}.${reason ? ` Reason: ${reason}` : ""}`);
      } else {
        const restored = await resetChannelPermissions(guild, channel);
        if (!restored) {
          for (const role of memberRoles) {
            await channel.permissionOverwrites.edit(role, { SendMessages: null, SendMessagesInThreads: null, CreatePublicThreads: null, AddReactions: null }, { reason: auditReason });
          }
        }
        await interaction.reply(`🔓 Channel unlocked by ${who(interaction.user)}.`);
      }
      return;
    }
    case "nick": {
      if (!need(interaction, PermissionFlagsBits.ManageNicknames, "Manage Nicknames")) return;
      const target = await loadTarget();
      if (!target) return;
      const nickname = interaction.options.getString("nickname")?.trim() || null;
      await target.setNickname(nickname, auditReason);
      await interaction.reply({ content: nickname ? `Nickname for ${target.user.tag} set to **${nickname}**.` : `Nickname for ${target.user.tag} reset.`, ephemeral: true });
      return;
    }
    case "user": {
      if (!need(interaction, PermissionFlagsBits.ModerateMembers, "Moderate Members")) return;
      const user = interaction.options.getUser("member", true);
      const member = await guild.members.fetch(user.id).catch(() => null);
      const warnings = (await loadWarnings())[guild.id]?.[user.id]?.length ?? 0;
      const roles = member?.roles.cache.filter((r) => r.id !== guild.id).sort((a, b) => b.position - a.position).map((r) => `<@&${r.id}>`) ?? [];
      await interaction.reply(card(`👤 ${user.tag}`, [
        `**User:** ${who(user)} · \`${user.id}\``,
        `**Account created:** ${ts(user.createdAt)}`,
        member ? `**Joined:** ${ts(member.joinedAt)}` : "**Not in the server**",
        member?.communicationDisabledUntil && member.communicationDisabledUntil > new Date() ? `**Timed out until:** ${ts(member.communicationDisabledUntil, "f")}` : null,
        `**Warnings:** ${warnings}`,
        roles.length ? `**Roles:** ${clip(roles.join(" "), 1500)}` : null,
      ]));
      return;
    }
  }
}

// ---------------------------------------------------------------- /role

export async function handleRole(interaction: ChatInputCommandInteraction): Promise<void> {
  if (!interaction.inCachedGuild()) return;
  const sub = interaction.options.getSubcommand();
  const guild = interaction.guild;
  const role = interaction.options.getRole("role", true);

  if (sub === "info") {
    await guild.members.fetch();
    const perms = role.permissions.has(PermissionFlagsBits.Administrator) ? ["Administrator"] : role.permissions.toArray();
    await interaction.reply(card(`🎭 ${role.name}`, [
      `**Role:** <@&${role.id}> · \`${role.id}\``,
      `**Members:** ${role.members.size}`,
      `**Colour:** \`${role.hexColor}\` · **Position:** ${role.position}`,
      `**Shown separately:** ${role.hoist ? "yes" : "no"} · **Mentionable:** ${role.mentionable ? "yes" : "no"}`,
      `**Created:** ${ts(role.createdAt)}`,
      `**Permissions:** ${perms.length ? clip(perms.join(", "), 800) : "none"}`,
    ]));
    return;
  }

  if (sub === "members") {
    await guild.members.fetch();
    const members = [...role.members.values()];
    await interaction.reply(card(`🎭 ${role.name} · ${members.length} member${members.length === 1 ? "" : "s"}`, [
      members.length ? clip(members.slice(0, 80).map((m) => who(m)).join(", "), 3500) : "Nobody has this role.",
      members.length > 80 ? `-# …and ${members.length - 80} more` : null,
    ]));
    return;
  }

  if (!interaction.memberPermissions.has(PermissionFlagsBits.ManageRoles)) {
    await interaction.reply({ content: "You need Manage Roles to use this.", ephemeral: true });
    return;
  }
  const problem = canManageRole(interaction, role);
  if (problem) {
    await interaction.reply({ content: problem, ephemeral: true });
    return;
  }
  const reason = `By ${interaction.user.tag}`;

  if (sub === "add" || sub === "remove") {
    const user = interaction.options.getUser("member", true);
    const member = await guild.members.fetch(user.id).catch(() => null);
    if (!member) {
      await interaction.reply({ content: `${user.tag} isn’t in the server.`, ephemeral: true });
      return;
    }
    const has = member.roles.cache.has(role.id);
    if (sub === "add" && has) {
      await interaction.reply({ content: `${user.tag} already has ${role.name}.`, ephemeral: true });
      return;
    }
    if (sub === "remove" && !has) {
      await interaction.reply({ content: `${user.tag} doesn’t have ${role.name}.`, ephemeral: true });
      return;
    }
    if (sub === "add") await member.roles.add(role, reason);
    else await member.roles.remove(role, reason);
    await interaction.reply({ content: `${sub === "add" ? "Gave" : "Took"} <@&${role.id}> ${sub === "add" ? "to" : "from"} ${who(member)}.`, ephemeral: true, allowedMentions: { parse: [] } });
    return;
  }

  // all / remove-all: one member at a time, so this can take a while on a big server.
  await interaction.deferReply({ ephemeral: true });
  const members = await guild.members.fetch();
  let changed = 0;
  let failed = 0;
  for (const member of members.values()) {
    if (member.user.bot) continue;
    const has = member.roles.cache.has(role.id);
    if ((sub === "all" && has) || (sub === "remove-all" && !has)) continue;
    try {
      if (sub === "all") await member.roles.add(role, reason);
      else await member.roles.remove(role, reason);
      changed += 1;
    } catch {
      failed += 1;
    }
  }
  await interaction.editReply(`${sub === "all" ? "Gave" : "Took"} <@&${role.id}> ${sub === "all" ? "to" : "from"} ${changed} member${changed === 1 ? "" : "s"}.${failed ? ` ${failed} failed.` : ""}`);
}
