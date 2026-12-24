# Vira Systems

Standalone Discord bot for the Vira Music community. It provides an exact-host link allowlist, moderation logging, and slash commands.

## Setup

1. Create a bot application in the Discord Developer Portal and copy its bot token, application ID, and server ID into a local `.env` file based on `.env.example`.
2. Enable the **Message Content Intent** for the bot in the Developer Portal. The bot also needs **Manage Channels** and **Manage Roles** for `/vira setup`, plus **View Channels**, **Send Messages**, **Read Message History**, **Manage Messages**, **Moderate Members**, and **Ban Members** for its other features.
3. Install dependencies with `npm install`, then build with `npm run build`.
4. Register slash commands with `npm run deploy:commands` and start the bot with `npm start`.

On Windows, after configuring `.env`, you can run `deploy.cmd` to install the locked dependencies, build the bot, register slash commands, and start it in the current window. Keep that window open while the bot is online.

The bot role must be above roles it needs to moderate. Keep `.env` private and never commit the bot token.

## Link policy

Only these exact hostnames are accepted: `open.vira.wtf`, `link.vira.wtf`, and `vira.wtf`. HTTP and HTTPS URLs are accepted. The server's own invite (`discord.gg/viramusic`, set in `ALLOWED_INVITE_CODES`) is also allowed. GIF links from Klipy, Tenor and Giphy are allowed, and so are `.gif` files on Discord’s own file hosts (other file types there are not). Other subdomains, lookalikes, IP addresses, other invite links, and other domains are removed. If a message contains both allowed and blocked links, the whole message is removed. Members with Administrator or Manage Server are not filtered, so owners and admins can post announcements. Everyone else, other staff included, is.

## Commands

- `/vira status` — show bot status and the allowed hostnames.
- `/vira links` — show the exact link allowlist.
- `/vira setup` — after an explicit confirmation, delete every current server channel and its message history, then recreate the public five-section channel layout and the nine requested roles. Existing server members and roles are kept. New roles have no special permissions until you configure them.
- `/vira panels` — post or refresh the info panels (rules, roles, downloads, tickets, FAQ, staff list).
- `/vira give-community` — give every member the Community role.
- `/vira welcome` — post a preview of the welcome message.
- `/vira permissions` — hide everything but #rules, #welcome and #honeypot until Verify, and make info channels read-only for non-staff. Deletes nothing.
- `/vira logs` — create the staff-only LOGS category (join-leave, member, message, mod, role, channel, voice, ticket and server logs). Deletes nothing. The bot needs **View Audit Log** to log bans, kicks, role and channel changes.
- `/mod warn | warnings | clear-warnings` — warnings are DMed to the member, saved in `data/warnings.json` and logged in #mod-logs.
- `/mod timeout | untimeout | kick | ban | unban` — ban works on people who already left and can delete up to 7 days of messages. Members are DMed before kicks and bans.
- `/mod purge` (optionally one member's messages), `/mod slowmode`, `/mod lock | unlock`, `/mod nick`, `/mod user`.
- `/role add | remove | info | members | all | remove-all` — role changes check that both you and the bot are above the role.
- `/giveaway start | end | reroll | cancel | list` — giveaways with an Enter button (press again to leave), optional required role, and a Giveaway Ping. Winners are picked at random when time is up, even across restarts (`data/giveaways.json`). Owner, Team Management, Community Manager, Admin or Manage Server can host.
- `/staff apply` — opens the staff application form; `/staff panel` posts an Apply button. Submitted applications go to #staff-applications, ping Owner (change with `APPLICATION_PING_ROLES`), and Owner or Team Management can accept or deny them.

Moderation commands need the matching Discord permission and check the role hierarchy before acting.

## Suggestions

A normal message in #app-suggestions or #server-suggestions is replaced by a card with 👍/👎 buttons, a status and a discussion thread. Everyone gets one vote; pressing the same button again removes it. **Manage** lets staff (Support and up, or Manage Server) set the status with an optional reason, which is DMed to the author. Staff and the author can also delete the suggestion there. Saved in `data/suggestions.json`.

Bug reports work the same way in #report-bugs, with a single **Me too** button, their own numbering and these statuses: Open, Confirmed, Being fixed, Needs more info, Fixed, Not a bug.

The bot needs **Manage Messages**, **Attach Files** and **Create Public Threads** in all three channels.

## Git log

GitHub push webhooks are handled by vira-api (`POST https://api.vira.wtf/hooks/github`, in `api/src/routes/githubWebhook.ts`), which posts in #git-logs as this bot. The bot itself does nothing for it.
