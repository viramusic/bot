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

/** GIF sites, subdomains included. Discord's GIF picker posts these links (Klipy now, Tenor and Giphy before). */
const GIF_SITES = ["klipy.com", "tenor.com", "giphy.com"];
/** Discord's own file hosts. Anyone can upload any file there, so only .gif links are allowed. */
const DISCORD_FILE_HOSTS = new Set(["cdn.discordapp.com", "media.discordapp.net", "images-ext-1.discordapp.net", "images-ext-2.discordapp.net"]);

function isGif(url: URL, host: string): boolean {
  if (GIF_SITES.some((site) => host === site || host.endsWith(`.${site}`))) return true;
  return DISCORD_FILE_HOSTS.has(host) && /\.gif$/i.test(url.pathname);
}

// Match explicit schemes and bare domains, including markdown destinations and
// Discord's <https://...> form. Punctuation is trimmed before URL parsing.
const LINK_CANDIDATE = /(?:[a-z][a-z0-9+.-]*:\/\/|www\.)[^\s<>"'`]+|(?<![@\w])(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?(?:\/[^\s<>"'`]*)?|(?<![@\w])(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?(?:\/[^\s<>"'`]*)?/gi;
const TRAILING_PUNCTUATION = /[.,!?;:)}\]>]+$/;

function parseLink(candidate: string): { url: URL; host: string } | null {
  const cleaned = candidate.replace(TRAILING_PUNCTUATION, "");
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(cleaned)
    ? cleaned
    : `https://${cleaned}`;
  try {
    const url = new URL(withScheme);
    return { url, host: url.hostname.toLowerCase().replace(/\.$/, "") };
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
    .flatMap((candidate) => {
      const link = parseLink(candidate);
      return link ? [{ candidate, ...link }] : [];
    });
  return {
    hasLinks: links.length > 0,
    blockedHosts: [...new Set(links
      .filter(({ candidate, url, host }) => !allowed.has(host) && !isOwnInvite(candidate, host) && !isGif(url, host))
      .map(({ host }) => host))],
  };
}
