import "dotenv/config";
import {
  Client,
  Events,
  GatewayIntentBits,
  Partials,
  PermissionFlagsBits,
  type Message,
} from "discord.js";
import { handleCommand } from "./commands.js";
import { handleHoneypot } from "./honeypot.js";
import { ALLOWED_LINK_HOSTS, checkLinks } from "./links.js";
import { postLog, quote, registerLogs, who } from "./logs.js";
import { PING_PREFIX, togglePing } from "./panels.js";
import { GIVEAWAY_ENTER_ID, handleGiveawayAutocomplete, handleGiveawayButton, startGiveaways } from "./giveaway.js";
import { APP_PREFIX, handleStaffButton, handleStaffModal } from "./staff.js";
import { handleSuggestionButton, handleSuggestionMessage, handleSuggestionModal, handleSuggestionSelect, SUGGESTION_PREFIX } from "./suggestions.js";
import { closeTicket, openTicket, TICKET_CLOSE_ID, TICKET_OPEN_PREFIX } from "./tickets.js";
import { handleVerify, sendWelcome, VERIFY_BUTTON_ID } from "./welcome.js";

const token = process.env.DISCORD_TOKEN;
if (!token) throw new Error("DISCORD_TOKEN is required. Copy .env.example to .env and fill in your bot token.");

const client = new Client({
  // GuildMembers is privileged: turn on "Server Members Intent" in the Discord developer portal.
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildModeration, // audit log entries: bans, kicks, role and channel changes
    GatewayIntentBits.GuildVoiceStates,
  ],
  // Lets deletes and edits of messages sent before the bot started still be logged.
  partials: [Partials.Message, Partials.Channel, Partials.GuildMember, Partials.User],
});

function messageText(message: Message): string {
  const embeds = message.embeds.flatMap((embed) => [embed.url, embed.title, embed.description]).filter(Boolean);
  return [message.content, ...embeds].join("\n");
}

async function logBlockedLink(message: Message, blockedHosts: string[]): Promise<void> {
  if (!message.guild) return;
  await postLog(message.guild, "mod-logs", {
    title: "Blocked link removed", color: "warn", user: message.author, footer: `ID ${message.author.id}`,
    lines: [
      `**By:** ${who(message.author)} in <#${message.channelId}>`,
      `**Host:** ${blockedHosts.map((host) => `\`${host}\``).join(", ")}`,
      `**Message:**\n${quote(message.content)}`,
    ],
    // Long posts are cut off above; keep the whole text so nothing is lost.
    file: message.content.length > 900 ? { name: `removed-message-${message.id}.txt`, content: message.content } : undefined,
  });
}

client.once(Events.ClientReady, (readyClient) => {
  console.log(`Vira Systems online as ${readyClient.user.tag}. Allowing ${ALLOWED_LINK_HOSTS.join(", ")}.`);
  startGiveaways(readyClient).catch((error) => console.error("Giveaways failed to start:", error));
});

registerLogs(client);

client.on(Events.MessageCreate, async (message) => {
  if (!message.guild || message.author.bot) return;
  // Before the link filter, which would only delete a spam link and let the account stay.
  const caught = await handleHoneypot(message).catch((error) => {
    console.error("Honeypot failed:", error);
    return true;
  });
  if (caught) return;
  // Server admins post announcements with invites and links; only they skip the filter.
  const perms = message.member?.permissions;
  const skipFilter = perms?.has(PermissionFlagsBits.Administrator) || perms?.has(PermissionFlagsBits.ManageGuild);
  const blockedHosts = skipFilter ? [] : checkLinks(messageText(message)).blockedHosts;
  if (blockedHosts.length > 0) {
    // Remove first, then log. A log failure must never leave a blocked link live.
    await message.delete().catch(() => undefined);
    await logBlockedLink(message, blockedHosts);
    return;
  }
  await handleSuggestionMessage(message).catch((error) => console.error("Suggestion failed:", error));
});

client.on(Events.GuildMemberAdd, async (member) => {
  if (member.user.bot) return;
  await sendWelcome(member).catch((error) => console.error(`Welcome for ${member.user.tag} failed:`, error));
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (interaction.isButton()) {
    const id = interaction.customId;
    const run = id === VERIFY_BUTTON_ID ? () => handleVerify(interaction)
      : id === TICKET_CLOSE_ID ? () => closeTicket(interaction)
      : id.startsWith(TICKET_OPEN_PREFIX) ? () => openTicket(interaction, id.slice(TICKET_OPEN_PREFIX.length))
      : id.startsWith(PING_PREFIX) ? () => togglePing(interaction, id.slice(PING_PREFIX.length))
      : id.startsWith(APP_PREFIX) ? () => handleStaffButton(interaction)
      : id.startsWith(SUGGESTION_PREFIX) ? () => handleSuggestionButton(interaction)
      : id === GIVEAWAY_ENTER_ID ? () => handleGiveawayButton(interaction)
      : null;
    if (!run) return;
    await run().catch(async (error) => {
      console.error(`Button ${id} failed:`, error);
      const response = { content: "That didn’t work. Please try again, or open a ticket if it keeps happening.", ephemeral: true };
      if (interaction.replied || interaction.deferred) await interaction.followUp(response).catch(() => undefined);
      else await interaction.reply(response).catch(() => undefined);
    });
    return;
  }
  if (interaction.isAutocomplete()) {
    if (interaction.commandName === "giveaway") await handleGiveawayAutocomplete(interaction).catch(() => undefined);
    return;
  }
  if (interaction.isModalSubmit() && interaction.customId.startsWith(APP_PREFIX)) {
    await handleStaffModal(interaction).catch(async (error) => {
      console.error("Application form failed:", error);
      if (!interaction.replied) await interaction.reply({ content: "That didn’t save. Please try again.", ephemeral: true }).catch(() => undefined);
    });
    return;
  }
  if ((interaction.isStringSelectMenu() || interaction.isModalSubmit()) && interaction.customId.startsWith(SUGGESTION_PREFIX)) {
    const run = interaction.isModalSubmit() ? handleSuggestionModal(interaction) : handleSuggestionSelect(interaction);
    await run.catch(async (error) => {
      console.error("Changing a suggestion failed:", error);
      const response = { content: "That didn’t work. Please try again.", ephemeral: true };
      if (interaction.replied || interaction.deferred) await interaction.followUp(response).catch(() => undefined);
      else await interaction.reply(response).catch(() => undefined);
    });
    return;
  }
  if (!interaction.isChatInputCommand()) return;
  try {
    await handleCommand(interaction);
  } catch (error) {
    console.error("Command failed:", error);
    const response = { content: "That action failed. Check my channel permissions and role position, then try again.", ephemeral: true };
    if (interaction.replied || interaction.deferred) await interaction.followUp(response).catch(() => undefined);
    else await interaction.reply(response).catch(() => undefined);
  }
});

client.login(token);
