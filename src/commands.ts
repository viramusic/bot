import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from "discord.js";
import { ALLOWED_LINK_HOSTS } from "./links.js";
import { applyLayoutPermissions, findChannel, resetViraChannels, setupViraServer } from "./setup.js";
import { ensureLogChannels, LOG_CHANNELS } from "./logs.js";
import { giveRoleToEveryone, postPanels } from "./panels.js";
import { VERIFIED_ROLE_NAME } from "./roles.js";
import { buildWelcomeMessage } from "./welcome.js";
import { handleMod, handleRole, modCommand, roleCommand } from "./moderation.js";
import { handleStaffCommand, staffCommand } from "./staff.js";
import { giveawayCommand, handleGiveawayCommand } from "./giveaway.js";

export const commands = [
  new SlashCommandBuilder()
    .setName("vira")
    .setDescription("Vira Systems utilities")
    .addSubcommand((subcommand) =>
      subcommand.setName("status").setDescription("Show Vira Systems status and server link rules"),
    )
    .addSubcommand((subcommand) =>
      subcommand.setName("links").setDescription("Show which link hosts are allowed in this server"),
    )
    .addSubcommand((subcommand) =>
      subcommand.setName("setup").setDescription("Rebuild the Vira channels and roles"),
    )
    .addSubcommand((subcommand) =>
      subcommand.setName("welcome").setDescription("Post a preview of the welcome message for yourself"),
    )
    .addSubcommand((subcommand) =>
      subcommand.setName("panels").setDescription("Post or refresh the info panels (rules, roles, downloads, tickets…)"),
    )
    .addSubcommand((subcommand) =>
      subcommand.setName("give-community").setDescription("Give every member the Community role"),
    )
    .addSubcommand((subcommand) =>
      subcommand.setName("logs").setDescription("Create the staff-only LOGS channels (deletes nothing)"),
    )
    .addSubcommand((subcommand) =>
      subcommand.setName("permissions").setDescription("Lock channels until Verify and make info channels read-only (deletes nothing)"),
    ),
  modCommand,
  roleCommand,
  staffCommand,
  giveawayCommand,
].map((command) => command.toJSON());

export async function handleCommand(interaction: ChatInputCommandInteraction): Promise<void> {
  const command = interaction.commandName;
  if (command === "mod") return handleMod(interaction);
  if (command === "role") return handleRole(interaction);
  if (command === "staff") return handleStaffCommand(interaction);
  if (command === "giveaway") return handleGiveawayCommand(interaction);
  const subcommand = interaction.options.getSubcommand();

  if (command === "vira" && subcommand === "status") {
    await interaction.reply({
      content: `Vira Systems is online. Allowed link hosts: ${ALLOWED_LINK_HOSTS.map((host) => `\`${host}\``).join(", ")}.`,
      ephemeral: true,
    });
    return;
  }

  if (command === "vira" && subcommand === "links") {
    await interaction.reply({
      content: `Allowed link hosts (exact matches only): ${ALLOWED_LINK_HOSTS.map((host) => `\`${host}\``).join(", ")}. GIFs from Klipy, Tenor, Giphy and Discord are allowed too. Other links are removed.`,
      ephemeral: true,
    });
    return;
  }

  if (command === "vira" && subcommand === "welcome") {
    if (!interaction.inCachedGuild() || !interaction.memberPermissions.has(PermissionFlagsBits.ManageGuild)) {
      await interaction.reply({ content: "You need Manage Server to preview the welcome message.", ephemeral: true });
      return;
    }
    await interaction.deferReply({ ephemeral: true });
    const welcome = findChannel(interaction.guild, "welcome");
    if (!welcome || !("send" in welcome)) {
      await interaction.editReply("I couldn’t find a #welcome channel. Run /vira setup first.");
      return;
    }
    await welcome.send(buildWelcomeMessage(interaction.member));
    await interaction.editReply(`Posted a preview in <#${welcome.id}>.`);
    return;
  }

  if (command === "vira" && subcommand === "panels") {
    if (!interaction.inCachedGuild() || !interaction.memberPermissions.has(PermissionFlagsBits.ManageGuild)) {
      await interaction.reply({ content: "You need Manage Server to post the panels.", ephemeral: true });
      return;
    }
    await interaction.deferReply({ ephemeral: true });
    const result = await postPanels(interaction.guild);
    await interaction.editReply([
      `Posted ${result.posted.length} panels: ${result.posted.map((name) => `#${name}`).join(", ")}.`,
      result.missing.length ? `No channel found for: ${result.missing.map((name) => `#${name}`).join(", ")}. Run /vira setup to create them.` : "",
    ].filter(Boolean).join("\n"));
    return;
  }

  if (command === "vira" && subcommand === "permissions") {
    if (!interaction.inCachedGuild() || !interaction.memberPermissions.has(PermissionFlagsBits.ManageGuild)) {
      await interaction.reply({ content: "You need Manage Server to change channel permissions.", ephemeral: true });
      return;
    }
    await interaction.deferReply({ ephemeral: true });
    const { updated, missing } = await applyLayoutPermissions(interaction.guild);
    await interaction.editReply([
      `Updated permissions on ${updated} channels and categories.`,
      "Before Verify, people only see #rules, #welcome and #honeypot. The Community role (and every staff role) unlocks the rest. Info channels are read-only except for staff.",
      missing.length ? `Not found: ${missing.map((name) => `#${name}`).join(", ")}.` : "",
    ].filter(Boolean).join("\n"));
    return;
  }

  if (command === "vira" && subcommand === "logs") {
    if (!interaction.inCachedGuild() || !interaction.memberPermissions.has(PermissionFlagsBits.ManageGuild)) {
      await interaction.reply({ content: "You need Manage Server to set up the logs.", ephemeral: true });
      return;
    }
    await interaction.deferReply({ ephemeral: true });
    const { created } = await ensureLogChannels(interaction.guild);
    const me = await interaction.guild.members.fetchMe();
    await interaction.editReply([
      created.length ? `Created: ${created.join(", ")}.` : "All log channels were already there; permissions refreshed.",
      `Logging into ${Object.keys(LOG_CHANNELS).length} channels. Only Owner down to Moderation can read them.`,
      me.permissions.has(PermissionFlagsBits.ViewAuditLog) ? "" : "⚠️ Give Vira Systems the **View Audit Log** permission, or bans, kicks, role and channel changes won’t be logged.",
    ].filter(Boolean).join("\n"));
    return;
  }

  if (command === "vira" && subcommand === "give-community") {
    if (!interaction.inCachedGuild() || !interaction.memberPermissions.has(PermissionFlagsBits.ManageRoles)) {
      await interaction.reply({ content: "You need Manage Roles to do this.", ephemeral: true });
      return;
    }
    await interaction.deferReply({ ephemeral: true });
    const { given, failed, role } = await giveRoleToEveryone(interaction.guild, VERIFIED_ROLE_NAME);
    if (!role) {
      await interaction.editReply(`There’s no ${VERIFIED_ROLE_NAME} role yet. Run /vira setup first.`);
      return;
    }
    await interaction.editReply(
      `Gave <@&${role.id}> to ${given} member${given === 1 ? "" : "s"}.` + (failed ? ` ${failed} failed; check that Vira Systems’ role is above ${VERIFIED_ROLE_NAME}.` : ""),
    );
    return;
  }

  if (command === "vira" && subcommand === "setup") {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
      await interaction.reply({ content: "You need Manage Server to set up the Vira channel layout.", ephemeral: true });
      return;
    }
    const guild = interaction.guild;
    if (!guild) {
      await interaction.reply({ content: "This command only works in the Vira server.", ephemeral: true });
      return;
    }
    const botMember = await guild.members.fetchMe().catch(() => null);
    if (!botMember) {
      await interaction.reply({ content: "I couldn’t check my server permissions. Make sure Vira Systems is still in this server, then try again.", ephemeral: true });
      return;
    }
    const missingBotPermissions = [
      [PermissionFlagsBits.ManageChannels, "Manage Channels"],
      [PermissionFlagsBits.ManageRoles, "Manage Roles"],
    ] as const;
    const missing = missingBotPermissions
      .filter(([permission]) => !botMember.permissions.has(permission))
      .map(([, name]) => name);
    if (missing.length) {
      await interaction.reply({
        content: `I can’t start the reset because my bot role is missing: ${missing.join(" and ")}. Grant these server permissions to Vira Systems, then try again. No channels were changed.`,
        ephemeral: true,
      });
      return;
    }
    const confirmButton = new ButtonBuilder()
      .setCustomId(`vira-setup-confirm-${interaction.id}`)
      .setLabel("Delete channels and rebuild")
      .setStyle(ButtonStyle.Danger);
    const cancelButton = new ButtonBuilder()
      .setCustomId(`vira-setup-cancel-${interaction.id}`)
      .setLabel("Cancel")
      .setStyle(ButtonStyle.Secondary);
    const confirmationMessage = await interaction.reply({
      content: "This will permanently delete every current server channel, category, and its message history. The Vira roles (Owner, Team Management, Community Manager, Admin, Moderation, Support, Contributor, Supporter, Community) will also be deleted and recreated, so members lose those roles. Other roles and members stay. Continue?",
      components: [new ActionRowBuilder<ButtonBuilder>().addComponents(confirmButton, cancelButton)],
      ephemeral: true,
      fetchReply: true,
    });
    const confirmation = await confirmationMessage.awaitMessageComponent({
      componentType: ComponentType.Button,
      time: 60_000,
      filter: (button) => button.user.id === interaction.user.id,
    }).catch(() => null);

    if (!confirmation || confirmation.customId === `vira-setup-cancel-${interaction.id}`) {
      await interaction.editReply({ content: "Setup cancelled. No channels were deleted.", components: [] });
      return;
    }

    if (!confirmation.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
      await interaction.editReply({ content: "Setup cancelled because Manage Server permission is no longer available.", components: [] });
      return;
    }

    await confirmation.deferUpdate();
    await interaction.editReply({ content: "Deleting current channels and rebuilding the Vira layout…", components: [] });
    let phase = "deleting current channels";
    try {
      const reset = await resetViraChannels(guild);
      phase = "creating roles and channels";
      const summary = await setupViraServer(guild);
      phase = "creating the log channels";
      await ensureLogChannels(guild);
      phase = "posting the info panels";
      const panels = await postPanels(guild);
      const kept = reset.kept.map((channel) => `#${channel.name} (${channel.reason})`);
      await interaction.editReply([
        "Vira setup complete.",
        `Deleted ${reset.deleted} old channels. Created ${summary.createdRoles.length} roles, ${summary.createdCategories.length} categories, and ${summary.createdChannels.length} channels.`,
        kept.length ? `Kept ${kept.length} channels: ${kept.join(", ")}`.slice(0, 700) : "",
        summary.keptRoles.length
          ? `Couldn’t replace these roles: ${summary.keptRoles.map((role) => `${role.name} (${role.reason})`).join(", ")}. Drag Vira Systems’ role above them and run setup again.`.slice(0, 500)
          : "",
        !summary.roleIcons ? "Role icons need server boost level 2, so the roles were made with colours only. Run setup again after boosting to add icons." : "",
        summary.roleIcons && !summary.roleGradients ? "Gradient role colours aren’t available on this server yet, so roles use one colour each." : "",
        `Posted ${panels.posted.length} info panels.`,
        `The new roles have no special permissions and were not assigned to anyone. Run /vira give-community to give everyone the ${VERIFIED_ROLE_NAME} role.`,
      ].filter(Boolean).join("\n"));
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      console.error(`Vira server setup failed while ${phase}:`, error);
      await interaction.editReply(`Setup stopped while ${phase}. Discord’s error: ${detail.slice(0, 350)}. Some channels may already have been deleted. Check Vira Systems’ Manage Channels and Manage Roles permissions, then run \`/vira setup\` again to rebuild from the current state.`);
    }
    return;
  }
}
