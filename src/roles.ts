import { fileURLToPath } from "node:url";

export interface ViraRole {
  name: string;
  /** File name in assets/roles, without extension. */
  slug: string;
  emoji: string;
  color: number;
  /** Second gradient colour, used where the server has enhanced role colours. */
  secondaryColor: number;
  description: string;
}

/**
 * Highest first: Owner ends up at the top of the role list.
 * Keep colours and emoji in step with ROLES in scripts/make-assets.py.
 */
export const ROLES: ViraRole[] = [
  { name: "Owner", slug: "owner", emoji: "👑", color: 0xf5c542, secondaryColor: 0xffe9a8, description: "Runs Vira." },
  { name: "Team Management", slug: "team-management", emoji: "👥", color: 0xff8a3d, secondaryColor: 0xffc59a, description: "Leads the staff team." },
  { name: "Community Manager", slug: "community-manager", emoji: "📣", color: 0xc45bd0, secondaryColor: 0xecb6f2, description: "Events, announcements and the community." },
  { name: "Admin", slug: "admin", emoji: "⚡", color: 0xef4560, secondaryColor: 0xffa3b1, description: "Looks after the server and its settings." },
  { name: "Moderation", slug: "moderation", emoji: "🔨", color: 0x3f72ec, secondaryColor: 0xa9c4ff, description: "Keeps chats safe and friendly." },
  { name: "Support", slug: "support", emoji: "🛟", color: 0x12cfa0, secondaryColor: 0x9ef0db, description: "Helps with tickets and app questions." },
  { name: "Contributor", slug: "contributor", emoji: "🛠️", color: 0x6ccf00, secondaryColor: 0xc4f08f, description: "Helped build Vira: code, design or translations." },
  { name: "Supporter", slug: "supporter", emoji: "💎", color: 0xff6fb5, secondaryColor: 0xffc2e0, description: "Supports Vira with a donation." },
  { name: "Community", slug: "community", emoji: "🎧", color: 0x7fb4ff, secondaryColor: 0xd6e8ff, description: "Verified member. Press Verify in #welcome to get it." },
];

/** The role the Verify button gives. */
export const VERIFIED_ROLE_NAME = "Community";

export function assetPath(relative: string): string {
  return fileURLToPath(new URL(`../assets/${relative}`, import.meta.url));
}
