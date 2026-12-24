import {
  ChannelType,
  OverwriteType,
  PermissionFlagsBits,
  type CategoryChannel,
  type Guild,
  type GuildBasedChannel,
  type OverwriteResolvable,
  type NewsChannel,
  type TextChannel,
  type VoiceChannel,
} from "discord.js";
import { assetPath, ROLES } from "./roles.js";

export const ROLE_NAMES = ROLES.map((role) => role.name);

const SEPARATOR = "・";

interface ChannelSpec {
  name: string;
  emoji: string;
  voice?: boolean;
  /** "public": seen before Verify. Default "member": needs a Vira role (Community after Verify). */
  access?: "public" | "member";
  /** Members can read but not post; staff can still post. */
  readOnly?: boolean;
  /** Anyone may post, verified or not (the honeypot, which must catch unverified spam bots). */
  open?: boolean;
}

const CHANNEL_LAYOUT: { category: string; emoji: string; channels: ChannelSpec[] }[] = [
  {
    category: "START", emoji: "🏠", channels: [
      { name: "honeypot", emoji: "🍯", access: "public", open: true },
      { name: "rules", emoji: "📜", access: "public", readOnly: true },
      { name: "welcome", emoji: "👋", access: "public", readOnly: true },
      { name: "language", emoji: "🌐", readOnly: true },
      { name: "roles", emoji: "🎭", readOnly: true },
    ],
  },
  {
    category: "NEWS", emoji: "📰", channels: [
      { name: "announcements", emoji: "📢", readOnly: true },
      { name: "devlog", emoji: "📓", readOnly: true },
      { name: "content", emoji: "🎬", readOnly: true },
      { name: "updates", emoji: "🚀", readOnly: true },
      { name: "changelog", emoji: "📝", readOnly: true },
      { name: "git-logs", emoji: "💻", readOnly: true },
      { name: "working", emoji: "🟢", readOnly: true },
    ],
  },
  {
    category: "DOWNLOADS", emoji: "📦", channels: [
      { name: "download", emoji: "📥", readOnly: true },
      { name: "mobile-version", emoji: "📱", readOnly: true },
      { name: "donate", emoji: "💸", readOnly: true },
    ],
  },
  {
    category: "COMMUNITY", emoji: "💬", channels: [
      { name: "general", emoji: "💬" },
      { name: "music-share", emoji: "🎧" },
      { name: "track-combo", emoji: "🎶" },
      { name: "app-suggestions", emoji: "💡" },
      { name: "server-suggestions", emoji: "🗳️" },
      { name: "media", emoji: "📸" },
      { name: "talk-1", emoji: "🔊", voice: true },
      { name: "talk-2", emoji: "🔊", voice: true },
      { name: "talk-3", emoji: "🔊", voice: true },
    ],
  },
  {
    category: "SUPPORT", emoji: "🛠️", channels: [
      { name: "tickets", emoji: "🎫", readOnly: true },
      { name: "help", emoji: "❓" },
      { name: "report-bugs", emoji: "🐞" },
      { name: "faq", emoji: "📚", readOnly: true },
      { name: "staff-list", emoji: "🛡️", readOnly: true },
    ],
  },
];

/** "📜・rules" and "rules" both give "rules", so kept channels are recognised with or without an emoji. */
function baseName(name: string): string {
  const index = name.lastIndexOf(SEPARATOR);
  return (index === -1 ? name : name.slice(index + SEPARATOR.length)).trim().toLowerCase();
}

/** Finds a layout channel by its plain name, such as "rules" for "📜・rules". */
export function findChannel(guild: Guild, name: string): TextChannel | NewsChannel | VoiceChannel | undefined {
  return guild.channels.cache.filter(isLayoutChannel).find((channel) => baseName(channel.name) === name);
}

function categoryBaseName(name: string): string {
  return name.replace(/^[^A-Za-z0-9]+/, "").trim().toUpperCase();
}

/** Staff roles, who can post in read-only channels. */
const STAFF_ROLES = ROLES.slice(0, ROLES.findIndex((role) => role.name === "Support") + 1).map((role) => role.name);

function viraRoles(guild: Guild) {
  return guild.roles.cache.filter((role) => ROLE_NAMES.includes(role.name));
}

/**
 * Who can see and post in a layout channel. Unverified members only have @everyone,
 * so they see public channels only; every Vira role (Community after Verify) unlocks the rest.
 */
function channelOverwrites(guild: Guild, spec: ChannelSpec): OverwriteResolvable[] {
  const P = PermissionFlagsBits;
  const everyone = guild.roles.everyone.id;
  const noPosting = [P.SendMessages, P.CreatePublicThreads, P.CreatePrivateThreads];
  const isPublicChannel = spec.access === "public";
  const overwrites: OverwriteResolvable[] = [{
    id: everyone,
    type: OverwriteType.Role,
    allow: isPublicChannel ? [P.ViewChannel, ...(spec.open ? [P.SendMessages] : [])] : [],
    deny: [...(isPublicChannel ? [] : [P.ViewChannel]), ...(spec.readOnly ? noPosting : [])],
  }];
  for (const role of viraRoles(guild).values()) {
    const staff = STAFF_ROLES.includes(role.name);
    const allow = [
      ...(isPublicChannel ? [] : [P.ViewChannel]),
      ...(spec.voice && !isPublicChannel ? [P.Connect] : []),
      ...(spec.readOnly && staff ? [P.SendMessages] : []),
    ];
    if (allow.length) overwrites.push({ id: role.id, type: OverwriteType.Role, allow });
  }
  return overwrites;
}

/** Categories stay hidden from unverified members; their public channels override that. */
function categoryOverwrites(guild: Guild): OverwriteResolvable[] {
  return [
    { id: guild.roles.everyone.id, type: OverwriteType.Role, deny: [PermissionFlagsBits.ViewChannel] },
    ...viraRoles(guild).map((role) => ({ id: role.id, type: OverwriteType.Role, allow: [PermissionFlagsBits.ViewChannel] })),
  ];
}

/** Puts one layout channel back to its normal permissions. False if it isn't part of the layout. */
export async function resetChannelPermissions(guild: Guild, channel: GuildBasedChannel): Promise<boolean> {
  const spec = CHANNEL_LAYOUT.flatMap((section) => section.channels).find((c) => c.name === baseName(channel.name));
  if (!spec || !("permissionOverwrites" in channel)) return false;
  await channel.permissionOverwrites.set(channelOverwrites(guild, spec), "Vira channel permissions restored");
  return true;
}

/** Applies the layout's permissions to the channels that exist now. Changes nothing else. */
export async function applyLayoutPermissions(guild: Guild): Promise<{ updated: number; missing: string[] }> {
  await guild.channels.fetch();
  await guild.roles.fetch();
  let updated = 0;
  const missing: string[] = [];
  for (const section of CHANNEL_LAYOUT) {
    const category = guild.channels.cache
      .filter(isCategory)
      .find((channel) => categoryBaseName(channel.name) === section.category);
    if (category) {
      await category.permissionOverwrites.set(categoryOverwrites(guild), "Vira channel permissions");
      updated += 1;
    }
    for (const spec of section.channels) {
      const channel = findChannel(guild, spec.name);
      if (!channel) {
        missing.push(spec.name);
        continue;
      }
      await channel.permissionOverwrites.set(channelOverwrites(guild, spec), "Vira channel permissions");
      updated += 1;
    }
  }
  return { updated, missing };
}


function isLayoutChannel(channel: GuildBasedChannel): channel is TextChannel | NewsChannel | VoiceChannel {
  return channel.type === ChannelType.GuildText
    || channel.type === ChannelType.GuildAnnouncement
    || channel.type === ChannelType.GuildVoice;
}

function isCategory(channel: GuildBasedChannel): channel is CategoryChannel {
  return channel.type === ChannelType.GuildCategory;
}

export interface SetupSummary {
  createdRoles: string[];
  /** Old roles that could not be removed, with why. */
  keptRoles: { name: string; reason: string }[];
  createdCategories: string[];
  existingCategories: string[];
  createdChannels: string[];
  existingChannels: string[];
  nonPublicChannels: string[];
  /** Whether the server's boost level allowed role icons and gradient colours. */
  roleIcons: boolean;
  roleGradients: boolean;
}

async function rebuildRoles(guild: Guild, summary: SetupSummary): Promise<void> {
  await guild.roles.fetch();
  const me = await guild.members.fetchMe();
  const wanted = new Set<string>(ROLE_NAMES.map((name) => name.toLowerCase()));

  // Delete the old Vira roles so they come back clean and in order.
  for (const role of [...guild.roles.cache.values()]) {
    if (!wanted.has(role.name.toLowerCase())) continue;
    if (role.managed || !role.editable) {
      summary.keptRoles.push({ name: role.name, reason: "it is above Vira Systems’ own role" });
      continue;
    }
    try {
      await role.delete("Rebuild the Vira Systems role layout");
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      summary.keptRoles.push({ name: role.name, reason: detail.slice(0, 120) });
    }
  }

  const keptNames = new Set(summary.keptRoles.map((role) => role.name.toLowerCase()));
  const created = [];
  for (const spec of ROLES) {
    if (keptNames.has(spec.name.toLowerCase())) continue;
    const base = {
      name: spec.name,
      permissions: [],
      mentionable: false,
      hoist: spec.name !== "Community",
      colors: summary.roleGradients
        ? { primaryColor: spec.color, secondaryColor: spec.secondaryColor }
        : { primaryColor: spec.color },
      reason: "Create the Vira Systems role layout",
    };
    let role;
    try {
      role = await guild.roles.create(summary.roleIcons ? { ...base, icon: assetPath(`roles/${spec.slug}.png`) } : base);
    } catch (error) {
      // Icons or gradients refused (for example after losing boosts): fall back to a plain coloured role.
      console.error(`Role ${spec.name} with icon/gradient failed, retrying plain:`, error);
      role = await guild.roles.create({ ...base, colors: { primaryColor: spec.color } });
    }
    created.push(role);
    summary.createdRoles.push(spec.name);
  }

  // Stack them right under the bot's own role, Owner first. The bot cannot place roles above itself.
  const top = me.roles.highest.position - 1;
  if (created.length && top >= created.length) {
    await guild.roles.setPositions(created.map((role, index) => ({ role: role.id, position: top - index })))
      .catch((error) => console.error("Could not order the Vira roles:", error));
  }
}

export async function setupViraServer(guild: Guild): Promise<SetupSummary> {
  const summary: SetupSummary = {
    createdRoles: [], keptRoles: [], createdCategories: [], existingCategories: [],
    createdChannels: [], existingChannels: [], nonPublicChannels: [],
    roleIcons: guild.features.includes("ROLE_ICONS"),
    roleGradients: guild.features.includes("ENHANCED_ROLE_COLORS"),
  };

  await rebuildRoles(guild, summary);

  const canAnnounce = guild.features.includes("COMMUNITY") || guild.features.includes("NEWS");

  for (const section of CHANNEL_LAYOUT) {
    const categoryName = `${section.emoji} ${section.category}`;
    let category: CategoryChannel | undefined = guild.channels.cache
      .filter(isCategory)
      .find((channel) => categoryBaseName(channel.name) === section.category);
    if (!category) {
      category = await guild.channels.create({
        name: categoryName,
        type: ChannelType.GuildCategory,
        permissionOverwrites: categoryOverwrites(guild),
        reason: "Create the Vira server channel layout",
      });
      summary.createdCategories.push(section.category);
    } else {
      summary.existingCategories.push(section.category);
      if (category.name !== categoryName) await category.setName(categoryName, "Vira channel layout");
      await category.permissionOverwrites.set(categoryOverwrites(guild), "Vira channel permissions");
    }

    for (const spec of section.channels) {
      const fullName = `${spec.emoji}${SEPARATOR}${spec.name}`;
      const label = `${section.category}/${spec.name}`;

      // A channel kept by the reset (such as the Community rules channel) is reused, renamed and moved into place.
      const existing = guild.channels.cache
        .filter(isLayoutChannel)
        .find((channel) => baseName(channel.name) === spec.name);
      if (existing) {
        if (existing.name !== fullName) await existing.setName(fullName, "Vira channel layout");
        if (existing.parentId !== category.id) {
          await existing.setParent(category.id, { lockPermissions: false, reason: "Move into the Vira channel layout" });
        }
        await existing.permissionOverwrites.set(channelOverwrites(guild, spec), "Vira channel permissions");
        summary.existingChannels.push(label);
        continue;
      }

      // Announcement channels only exist in Community servers.
      const type = spec.voice
        ? ChannelType.GuildVoice
        : canAnnounce && (spec.name === "announcements" || spec.name === "updates")
          ? ChannelType.GuildAnnouncement
          : ChannelType.GuildText;
      const created = await guild.channels.create({
        name: fullName,
        type,
        parent: category.id,
        permissionOverwrites: channelOverwrites(guild, spec),
        reason: "Create the Vira server channel layout",
      });
      summary.createdChannels.push(label);
    }
  }

  return summary;
}

export interface ResetSummary {
  deleted: number;
  /** Channels left in place, with why. */
  kept: { name: string; reason: string }[];
}

/** Channels Discord refuses to delete while the server has Community enabled. */
function protectedChannelIds(guild: Guild): Set<string> {
  const ids = [guild.rulesChannelId, guild.publicUpdatesChannelId, guild.safetyAlertsChannelId];
  return new Set(ids.filter((id): id is string => Boolean(id)));
}

export async function resetViraChannels(guild: Guild): Promise<ResetSummary> {
  await guild.channels.fetch();
  const protectedIds = protectedChannelIds(guild);
  const summary: ResetSummary = { deleted: 0, kept: [] };

  // Remove child channels first, then categories. Roles and server membership stay intact.
  const channels = [...guild.channels.cache.values()]
    .filter((channel) => !channel.isThread())
    .sort((a, b) => Number(isCategory(a)) - Number(isCategory(b)));

  for (const channel of channels) {
    if (protectedIds.has(channel.id)) {
      summary.kept.push({ name: channel.name, reason: "required by Community settings" });
      continue;
    }
    if (!channel.deletable) {
      summary.kept.push({ name: channel.name, reason: "Vira Systems can’t manage it" });
      continue;
    }
    try {
      await channel.delete("Confirmed Vira Systems channel reset");
      summary.deleted += 1;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      console.error(`Could not delete #${channel.name}:`, error);
      summary.kept.push({ name: channel.name, reason: detail.slice(0, 120) });
    }
  }
  return summary;
}
