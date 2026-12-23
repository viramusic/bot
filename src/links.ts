export const ALLOWED_LINK_HOSTS = [
  "open.vira.wtf",
  "link.vira.wtf",
  "vira.wtf",
] as const;

const allowed = new Set<string>(ALLOWED_LINK_HOSTS);

/** The server's own invite codes. Only these exact invites are allowed, not other servers'. */
export const ALLOWED_INVITE_CODES = ["viramusic"] as const;
const allowedInvites = new Set<string>(ALLOWED_INVITE_CODES.map((code) => code.toLowerCase()));
const INVITE_HOSTS = new Set(["discord.gg", "discord.com", "discordapp.com", "www.discord.com", "www.discordapp.com"]);

/** True for discord.gg/viramusic and discord.com/invite/viramusic. */
function isOwnInvite(candidate: string, host: string): boolean {
  if (!INVITE_HOSTS.has(host)) return false;
  // Also drop markdown around the link, as in **discord.gg/viramusic**.
  const cleaned = candidate.replace(/[.,!?;:)}\]>*_~|]+$/, "");
  const path = cleaned.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/^[^/]+/, "");
  const match = host === "discord.gg" ? path.match(/^\/([^/?#]+)\/?$/) : path.match(/^\/invite\/([^/?#]+)\/?$/);
  return Boolean(match && allowedInvites.has(match[1].toLowerCase()));
}

// Match explicit schemes and bare domains, including markdown destinations and
// Discord's <https://...> form. Punctuation is trimmed before URL parsing.
const LINK_CANDIDATE = /(?:[a-z][a-z0-9+.-]*:\/\/|www\.)[^\s<>"'`]+|(?<![@\w])(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?(?:\/[^\s<>"'`]*)?|(?<![@\w])(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?(?:\/[^\s<>"'`]*)?/gi;
const TRAILING_PUNCTUATION = /[.,!?;:)}\]>]+$/;

function hostnameOf(candidate: string): string | null {
  const cleaned = candidate.replace(TRAILING_PUNCTUATION, "");
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(cleaned)
    ? cleaned
    : `https://${cleaned}`;
  try {
    return new URL(withScheme).hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    return null;
  }
}

export interface LinkCheck {
  hasLinks: boolean;
  blockedHosts: string[];
}

export function checkLinks(text: string): LinkCheck {
  const candidates = text.match(LINK_CANDIDATE) ?? [];
  const links = candidates
    .map((candidate) => ({ candidate, host: hostnameOf(candidate) }))
    .filter((link): link is { candidate: string; host: string } => link.host !== null);
  return {
    hasLinks: links.length > 0,
    blockedHosts: [...new Set(links
      .filter(({ candidate, host }) => !allowed.has(host) && !isOwnInvite(candidate, host))
      .map(({ host }) => host))],
  };
}
