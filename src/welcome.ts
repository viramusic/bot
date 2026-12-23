import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
  ThumbnailBuilder,
  type ButtonInteraction,
  type Guild,
  type GuildMember,
  type MessageCreateOptions,
} from "discord.js";
import { assetPath, VERIFIED_ROLE_NAME } from "./roles.js";
import { findChannel } from "./setup.js";

export const VERIFY_BUTTON_ID = "vira-verify";
const BRAND_BLUE = 0x2a64e0;
const WEBSITE = "https://vira.wtf";

function channelMention(guild: Guild, name: string): string {
  const channel = findChannel(guild, name);
  return channel ? `<#${channel.id}>` : `#${name}`;
}

function channelUrl(guild: Guild, name: string): string | null {
  const channel = findChannel(guild, name);
  return channel ? `https://discord.com/channels/${guild.id}/${channel.id}` : null;
}

function unix(date: Date | null): string {
  return date ? `<t:${Math.floor(date.getTime() / 1000)}:R>` : "unknown";
}

export function buildWelcomeMessage(member: GuildMember): MessageCreateOptions {
  const { guild, user } = member;
  const banner = new AttachmentBuilder(assetPath("welcome-banner.gif"), { name: "welcome-banner.gif" });

  const container = new ContainerBuilder()
    .setAccentColor(BRAND_BLUE)
    .addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL("attachment://welcome-banner.gif")),
    )
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent([
        `## 👋 Welcome to Vira, ${member.displayName}!`,
        `<@${user.id}>`,
        "This is the official community of **Vira**. Share music, meet other listeners and stay up to date with the app.",
      ].join("\n")),
    )
    .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small))
    .addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(
          new TextDisplayBuilder().setContent([
            "### ✨ Your profile",
            `👤 **Name** · \`${user.username}\``,
            `#️⃣ **Member** · \`#${guild.memberCount}\``,
            `📅 **Account created** · ${unix(user.createdAt)}`,
            `➡️ **Joined** · ${unix(member.joinedAt)}`,
          ].join("\n")),
        )
        .setThumbnailAccessory(new ThumbnailBuilder().setURL(member.displayAvatarURL({ size: 256, extension: "png" }))),
    )
    .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent([
        "### 🚀 Get started",
        `📜 Read the rules in ${channelMention(guild, "rules")} and press **Verify**`,
        `💬 Say hi in ${channelMention(guild, "general")}`,
        `🎭 Grab your pings in ${channelMention(guild, "roles")} for news, updates and giveaways`,
        `🎫 Need help? Open a ticket in ${channelMention(guild, "tickets")}`,
      ].join("\n")),
    )
    .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent("-# Vira · Official Discord"));

  const buttons = [
    new ButtonBuilder().setCustomId(VERIFY_BUTTON_ID).setLabel("Verify").setEmoji("✅").setStyle(ButtonStyle.Success),
    new ButtonBuilder().setLabel("Website").setEmoji("🌐").setStyle(ButtonStyle.Link).setURL(WEBSITE),
  ];
  const rules = channelUrl(guild, "rules");
  if (rules) buttons.push(new ButtonBuilder().setLabel("Rules").setEmoji("📜").setStyle(ButtonStyle.Link).setURL(rules));
  const tickets = channelUrl(guild, "tickets");
  if (tickets) buttons.push(new ButtonBuilder().setLabel("Open ticket").setEmoji("🎫").setStyle(ButtonStyle.Link).setURL(tickets));
  container.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(buttons));

  return {
    components: [container],
    files: [banner],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { users: [user.id] },
  };
}

export async function sendWelcome(member: GuildMember): Promise<void> {
  const channelId = process.env.WELCOME_CHANNEL_ID;
  const channel = channelId
    ? await member.guild.channels.fetch(channelId).catch(() => null)
    : findChannel(member.guild, "welcome");
  if (!channel?.isTextBased() || !("send" in channel)) return;
  await channel.send(buildWelcomeMessage(member));
}

export async function handleVerify(interaction: ButtonInteraction): Promise<void> {
  const guild = interaction.guild;
  const member = guild ? await guild.members.fetch(interaction.user.id).catch(() => null) : null;
  const role = guild?.roles.cache.find((r) => r.name === VERIFIED_ROLE_NAME);
  if (!member || !role) {
    await interaction.reply({ content: `Verification isn’t set up yet: the ${VERIFIED_ROLE_NAME} role is missing. Ask staff to run /vira setup.`, ephemeral: true });
    return;
  }
  if (member.roles.cache.has(role.id)) {
    await interaction.reply({ content: "You’re already verified.", ephemeral: true });
    return;
  }
  if (!role.editable) {
    await interaction.reply({ content: "I can’t give that role yet. Ask staff to move Vira Systems’ role above it.", ephemeral: true });
    return;
  }
  await member.roles.add(role, "Verified from the welcome message");
  await interaction.reply({ content: `You’re verified and now have the ${VERIFIED_ROLE_NAME} role. Have fun!`, ephemeral: true });
}
