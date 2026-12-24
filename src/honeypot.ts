import { PermissionFlagsBits, type Message } from "discord.js";
import { clip, postLog, quote, who } from "./logs.js";
import { findChannel } from "./setup.js";

/** How far back a caught account's messages are removed, in every channel. */
const DELETE_SECONDS = 24 * 60 * 60;
const STAFF_PERMISSIONS = [
  PermissionFlagsBits.Administrator,
  PermissionFlagsBits.ManageGuild,
  PermissionFlagsBits.ManageMessages,
  PermissionFlagsBits.ModerateMembers,
];

/** Accounts being removed right now. Spam bots post several messages at once. */
const catching = new Set<string>();

/**
 * Handles anything posted in #honeypot. Returns false if the message was somewhere else.
 * The account is kicked and its last day of messages deleted. It isn't left banned: these are often
 * real members whose account was hacked, and they can rejoin once they have it back.
 */
export async function handleHoneypot(message: Message): Promise<boolean> {
  const { guild, author } = message;
  if (!guild || findChannel(guild, "honeypot")?.id !== message.channelId) return false;

  await message.delete().catch(() => undefined);
  if (catching.has(author.id)) return true;
  const member = message.member ?? await guild.members.fetch(author.id).catch(() => null);
  if (!member) return true; // already gone
  if (STAFF_PERMISSIONS.some((permission) => member.permissions.has(permission))) return true;

  catching.add(author.id);
  try {
    let result = "Kicked, and their messages from the last day were deleted.";
    if (member.bannable) {
      // Only a ban can clear messages from every channel, so ban and lift it straight away.
      await guild.members.ban(author, { reason: "Posted in #honeypot", deleteMessageSeconds: DELETE_SECONDS });
      await guild.members.unban(author, "Honeypot: may rejoin").catch((error) => {
        console.error(`Honeypot unban for ${author.id} failed:`, error);
        result = "Banned, and their messages from the last day were deleted. Lifting the ban failed, so use `/mod unban`.";
      });
    } else {
      result = "I couldn’t remove them. Move Vira Systems above their highest role.";
    }
    await postLog(guild, "mod-logs", {
      title: "Caught in the honeypot", color: "warn", user: author, footer: `ID ${author.id}`,
      lines: [
        `**Who:** ${who(author)} (${clip(author.tag, 100)})`,
        `**Result:** ${result}`,
        message.content ? `**Message:**\n${quote(message.content)}` : "**Message:** no text (a file, sticker or embed)",
      ],
    });
  } finally {
    catching.delete(author.id);
  }
  return true;
}
