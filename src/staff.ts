import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  SlashCommandBuilder,
  TextDisplayBuilder,
  TextInputBuilder,
  TextInputStyle,
  ThumbnailBuilder,
  type APIContainerComponent,
  type APIMessageTopLevelComponent,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type ModalSubmitInteraction,
} from "discord.js";
import { clip, who } from "./logs.js";
import { findChannel } from "./setup.js";

/**
 * /staff apply: a form message with the questions, an Answer button that opens a modal,
 * the answers shown on the message, then Submit sends it to #staff-applications and pings the owners.
 */

export const staffCommand = new SlashCommandBuilder()
  .setName("staff")
  .setDescription("Staff applications")
  .addSubcommand((s) => s.setName("apply").setDescription("Apply to join the Vira staff team"))
  .addSubcommand((s) => s.setName("panel").setDescription("Post an ‘Apply for staff’ panel in this channel"));

export const APP_PREFIX = "vira-app-";
const ID = {
  start: `${APP_PREFIX}start`,
  answer: `${APP_PREFIX}answer`,
  submit: `${APP_PREFIX}submit`,
  modal: `${APP_PREFIX}modal`,
  accept: `${APP_PREFIX}accept-`,
  deny: `${APP_PREFIX}deny-`,
};
const BRAND_BLUE = 0x2a64e0;
/** Roles pinged when an application comes in, and who may accept or deny one. */
const PING_ROLE_NAMES = (process.env.APPLICATION_PING_ROLES ?? "Owner").split(",").map((s) => s.trim()).filter(Boolean);
const REVIEWER_ROLE_NAMES = ["Owner", "Team Management"];
const COOLDOWN_MS = 24 * 60 * 60 * 1000;

const QUESTIONS = [
  { label: "Which role are you applying for?", placeholder: "Moderation, Support, Community Manager or Contributor", style: TextInputStyle.Short, max: 100, required: true },
  { label: "How old are you, and what's your time zone?", placeholder: "e.g. 17, CET", style: TextInputStyle.Short, max: 100, required: true },
  { label: "How many hours a week can you help?", placeholder: "e.g. 5 to 10 hours, mostly evenings", style: TextInputStyle.Short, max: 200, required: true },
  { label: "Why do you want to join the team?", placeholder: "What would you bring to Vira?", style: TextInputStyle.Paragraph, max: 1000, required: true },
  { label: "Any experience? (optional)", placeholder: "Past staff roles, skills, links to your work…", style: TextInputStyle.Paragraph, max: 1000, required: false },
] as const;

/** Answers in progress, per user. Lost on restart, which only means starting the form again. */
const drafts = new Map<string, { answers: string[]; at: number }>();
const lastSubmitted = new Map<string, number>();

function answersComplete(answers: string[]): boolean {
  return QUESTIONS.every((q, i) => !q.required || answers[i]?.trim());
}

function formMessage(answers: string[]) {
  const done = answersComplete(answers);
  const container = new ContainerBuilder()
    .setAccentColor(BRAND_BLUE)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent([
      "## 🛡️ Vira staff application",
      done ? "Check your answers, then press **Submit**. You can still change them." : "Press **Answer questions** to fill in the form. Your answers show up here before you send them.",
    ].join("\n")))
    .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small));
  QUESTIONS.forEach((q, i) => {
    const answer = answers[i]?.trim();
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(
      `**${i + 1}. ${q.label}**\n${answer ? `> ${clip(answer, 700).replace(/\n/g, "\n> ")}` : q.required ? "-# ✏️ Not answered yet" : "-# Optional"}`,
    ));
  });
  container
    .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small))
    .addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(ID.answer).setLabel(answers.some(Boolean) ? "Edit answers" : "Answer questions").setEmoji("✏️").setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(ID.submit).setLabel("Submit").setEmoji("📨").setStyle(ButtonStyle.Success).setDisabled(!done),
    ));
  return { components: [container] };
}

async function startForm(interaction: ChatInputCommandInteraction | ButtonInteraction): Promise<void> {
  const last = lastSubmitted.get(interaction.user.id);
  if (last && Date.now() - last < COOLDOWN_MS) {
    await interaction.reply({ content: `You already sent an application. You can send another <t:${Math.floor((last + COOLDOWN_MS) / 1000)}:R>.`, ephemeral: true });
    return;
  }
  const draft = drafts.get(interaction.user.id)?.answers ?? [];
  await interaction.reply({ ...formMessage(draft), flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
}

export async function handleStaffCommand(interaction: ChatInputCommandInteraction): Promise<void> {
  if (!interaction.inCachedGuild()) return;
  if (interaction.options.getSubcommand() === "apply") {
    await startForm(interaction);
    return;
  }
  // panel
  if (!interaction.memberPermissions.has(PermissionFlagsBits.ManageGuild)) {
    await interaction.reply({ content: "You need Manage Server to post the panel.", ephemeral: true });
    return;
  }
  const channel = interaction.channel;
  if (!channel || !("send" in channel)) return;
  const container = new ContainerBuilder()
    .setAccentColor(BRAND_BLUE)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent([
      "## 🛡️ Join the Vira team",
      "We’re looking for **Moderation**, **Support**, **Community Manager** and **Contributor** members.",
      "Press **Apply** to fill in a short form. Only you can see it until you send it, and the team will get back to you.",
    ].join("\n")))
    .addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(ID.start).setLabel("Apply").setEmoji("📝").setStyle(ButtonStyle.Primary),
    ));
  await channel.send({ components: [container], flags: MessageFlags.IsComponentsV2 });
  await interaction.reply({ content: "Posted the application panel.", ephemeral: true });
}

function isReviewer(interaction: ButtonInteraction<"cached">): boolean {
  return interaction.memberPermissions.has(PermissionFlagsBits.ManageGuild)
    || interaction.member.roles.cache.some((role) => REVIEWER_ROLE_NAMES.includes(role.name));
}

export async function handleStaffButton(interaction: ButtonInteraction): Promise<void> {
  if (!interaction.inCachedGuild()) return;
  const id = interaction.customId;

  if (id === ID.start) return startForm(interaction);

  if (id === ID.answer) {
    const answers = drafts.get(interaction.user.id)?.answers ?? [];
    const modal = new ModalBuilder().setCustomId(ID.modal).setTitle("Vira staff application");
    QUESTIONS.forEach((q, i) => {
      const input = new TextInputBuilder()
        .setCustomId(`q${i}`).setLabel(q.label).setPlaceholder(q.placeholder)
        .setStyle(q.style).setMaxLength(q.max).setRequired(q.required);
      if (answers[i]) input.setValue(answers[i]);
      modal.addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(input));
    });
    await interaction.showModal(modal);
    return;
  }

  if (id === ID.submit) {
    const answers = drafts.get(interaction.user.id)?.answers;
    if (!answers || !answersComplete(answers)) {
      await interaction.reply({ content: "Your answers expired (the bot restarted). Press Answer questions again.", ephemeral: true });
      return;
    }
    const channel = findChannel(interaction.guild, "staff-applications");
    if (!channel || !("send" in channel)) {
      await interaction.reply({ content: "Applications aren’t set up yet. Please tell a staff member.", ephemeral: true });
      return;
    }
    const pingRoles = interaction.guild.roles.cache.filter((role) => PING_ROLE_NAMES.includes(role.name));
    const user = interaction.user;
    const container = new ContainerBuilder()
      .setAccentColor(BRAND_BLUE)
      .addSectionComponents(new SectionBuilder()
        .addTextDisplayComponents(new TextDisplayBuilder().setContent([
          "## 📝 New staff application",
          `**From:** ${who(user)} (${user.tag})`,
          `**Account created:** <t:${Math.floor(user.createdTimestamp / 1000)}:R> · **Joined:** ${interaction.member.joinedAt ? `<t:${Math.floor(interaction.member.joinedAt.getTime() / 1000)}:R>` : "unknown"}`,
          pingRoles.size ? pingRoles.map((role) => `<@&${role.id}>`).join(" ") : null,
        ].filter(Boolean).join("\n")))
        .setThumbnailAccessory(new ThumbnailBuilder().setURL(user.displayAvatarURL({ size: 128, extension: "png" }))))
      .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small));
    QUESTIONS.forEach((q, i) => {
      container.addTextDisplayComponents(new TextDisplayBuilder().setContent(
        `**${i + 1}. ${q.label}**\n${answers[i]?.trim() ? `> ${clip(answers[i].trim(), 700).replace(/\n/g, "\n> ")}` : "-# No answer"}`,
      ));
    });
    container
      .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small))
      .addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(`${ID.accept}${user.id}`).setLabel("Accept").setEmoji("✅").setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(`${ID.deny}${user.id}`).setLabel("Deny").setEmoji("✖️").setStyle(ButtonStyle.Danger),
      ));
    await channel.send({
      components: [container],
      flags: MessageFlags.IsComponentsV2,
      allowedMentions: { roles: pingRoles.map((role) => role.id) },
    });
    drafts.delete(user.id);
    lastSubmitted.set(user.id, Date.now());

    const thanks = new ContainerBuilder().setAccentColor(0x12cfa0).addTextDisplayComponents(new TextDisplayBuilder().setContent(
      "## ✅ Application sent\nThanks for applying! The team will read it and get back to you, usually by DM. Please don’t ask about it in chat.",
    ));
    await interaction.update({ components: [thanks] });
    return;
  }

  if (id.startsWith(ID.accept) || id.startsWith(ID.deny)) {
    if (!isReviewer(interaction)) {
      await interaction.reply({ content: `Only ${REVIEWER_ROLE_NAMES.join(" or ")} can decide on applications.`, ephemeral: true });
      return;
    }
    const accepted = id.startsWith(ID.accept);
    const applicantId = id.slice((accepted ? ID.accept : ID.deny).length);

    // Keep the application as it is; swap the buttons for the decision.
    const [first] = interaction.message.components.map((c) => c.toJSON()) as APIMessageTopLevelComponent[];
    const container = first as APIContainerComponent;
    container.components = container.components.filter((c) => c.type !== 1);
    container.accent_color = accepted ? 0x12cfa0 : 0xef4560;
    container.components.push({
      type: 10,
      content: `### ${accepted ? "✅ Accepted" : "✖️ Denied"} by ${who(interaction.user)} <t:${Math.floor(Date.now() / 1000)}:R>`,
    });
    await interaction.update({ components: [container], allowedMentions: { parse: [] } });

    const applicant = await interaction.client.users.fetch(applicantId).catch(() => null);
    const dmed = applicant
      ? await applicant.send(accepted
        ? `🎉 Good news! Your staff application for **${interaction.guild.name}** was accepted. A team member will reach out to you soon.`
        : `Thanks for applying to the **${interaction.guild.name}** team. We’re not moving forward with your application this time, but you’re welcome to apply again later.`)
        .then(() => true).catch(() => false)
      : false;
    await interaction.followUp({
      content: `${accepted ? "Accepted" : "Denied"}. ${dmed ? "They were told by DM." : "Their DMs are closed, so tell them yourself."}${accepted ? " Give them their role with `/role add`." : ""}`,
      ephemeral: true,
    });
  }
}

export async function handleStaffModal(interaction: ModalSubmitInteraction): Promise<void> {
  const answers = QUESTIONS.map((_, i) => interaction.fields.getTextInputValue(`q${i}`).trim());
  drafts.set(interaction.user.id, { answers, at: Date.now() });
  if (interaction.isFromMessage()) {
    await interaction.update(formMessage(answers));
  } else {
    await interaction.reply({ ...formMessage(answers), flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
  }
}
