# BeSafe Partner Staff Bot

A staff-only Discord bot for BeSafe Network partners. Manage global bans,
reputation scores, user lookups, and age-verification checks through the
official [`besafe.js`](https://www.npmjs.com/package/besafe.js) SDK — with a
fully interactive UI: slash commands as entry points, buttons for actions, and
modals for data entry. No typing long command lines.

This bot is **status-only for age verification** — staff can check verification
state, but users cannot submit verification through it. Verification happens on
the BeSafe dashboard.

## Commands

| Command | What happens |
|---|---|
| `/lookup <user>` | Full safety profile embed — evidence links, **all** Discord/VRChat alts — with action buttons: **Ban**, **Unban**, **Adjust Score**, **Age Check**, **Link Alts** |
| `/ban <user>` | Opens the ban form (modal): reason, multiple VRChat IDs, extra Discord alt IDs, evidence links |
| `/unban <user>` | Opens the unban form (modal): optional lift reason |
| `/score <user>` | Opens the score form (modal): delta (±50), optional audit reason |
| `/agecheck <user>` | Age verification status — always ephemeral |
| `/link <user>` | Link additional Discord/VRChat alt accounts to an existing ban case |
| `/scamcheck` | Opens the scan form: paste links or a whole suspicious message — per-host verdicts against the network scam blocklist |
| `/submitscam` | Opens the submit form: push scam/phishing domains to the network blocklist (max 50, live in ~60s) |
| `/analyze` | Opens the AI evidence form: drop a whole evidence dump — Gemini extracts every Discord/VRChat id, catalogs the evidence, and writes a ban reason. **Requires a premium API key** |
| *right-click message* → Apps → **Analyze Evidence (AI)** | Same analysis, but reads the entire message — content, embed text, **and text file attachments** — so large dumps fit that never would in a modal |
| *right-click message* → Apps → **Check Links for Scams** | Scans the message content **and embed text** for links — ephemeral verdicts with a one-click submit flow |

### AI evidence analysis workflow (premium)

The bot can turn a messy evidence dump into a decided ban case in under a minute:

1. Paste the dump into `/analyze` — or post it as a message (file attachments included) and right-click → **Analyze Evidence (AI)**.
2. The network's Gemini pipeline extracts every Discord snowflake and VRChat `usr_` id, classifies each account (primary offender, alt, associate, victim, witness), catalogs every evidence link, and writes a plain-language ban reason. Hallucinated identifiers are impossible: every AI-extracted id/URL is cross-checked against the raw input server-side.
3. The result posts as a **staff review embed**: the proposed reason, the completeness verdict with exactly what information is missing, and every account with its role.
4. Staff confirm with buttons:
   - **🔨 Confirm & Ban** — two-click armed; bans the primary subject plus every account the AI classified as primary/alt/associate, with the evidence attached. Victims, witnesses, and unclassified mentions are never banned automatically.
   - **✏️ Edit & Ban** — opens the ban form pre-filled with the AI's extraction, so staff correct the selection or the reason before enforcing.
   - **❌ Dismiss** — drops the case.

Ban enforcement itself runs over the existing `POST /api/v2/bans` endpoint — the AI never decides, it only prepares; the decision is always a staff member's. Analysis results are kept for 1 hour; after that the buttons report the case as expired.

The endpoint is **premium-gated**: the bot's API key needs the premium flag (staff toggle it in the dashboard's API key management), and the network needs a Gemini API key configured in dashboard System Settings. Otherwise the bot surfaces the server's honest error — no silent failures.

### Multi-account bans and linking

The ban form accepts **multiple accounts** in one submission — space/comma
separated VRChat IDs and extra Discord IDs. Every linked account is recorded
on the same ban case, enforced cross-platform together, and lifted together.

`/link` (or the **Link Alts** button on any lookup) attaches newly-discovered
alts to an existing case after the fact. Enforcement fires **only** for the
newly-linked accounts — already-banned case members are never re-notified. If
the ban predates the case system, the case is created retroactively without
re-pinging the banned user.

`<user>` accepts a Discord mention, a raw Discord snowflake, a VRChat
`usr_...` ID, or a full VRChat profile link
(`https://vrchat.com/home/user/usr_...`) — links resolve to the bare ID
automatically, both here and server-side on every API endpoint.

### Scam-link defense workflow

The scan → submit pipeline is built for phishing-response speed:

1. Right-click a suspicious message → **Apps → Check Links for Scams** (or use `/scamcheck` and paste manually).
2. The bot extracts every host — zero-width-obfuscation resistant, matching the server's enforcement scanner exactly — and returns per-host verdicts: 🚫 blocked (exact or subdomain match, with the parent domain) or ✅ clean.
3. If any hosts are **not yet blocked**, a **🚩 Submit unblocked hosts as scam** button appears on the result. One click opens the submit form **pre-filled with those hosts** — add a reason, submit, and every protected guild blocks them within ~60 seconds.

Scan results are always ephemeral. Submission confirmations post publicly —
pushing domains network-wide is an audit-significant action, same as bans.

### Interaction model

- `/ban`, `/unban`, `/score` open a **modal** immediately — no options to memorize.
- `/lookup` posts a profile embed **with buttons any staff member can click later** —
  one person posts the lookup, another can action it. Buttons open the same modals.
- **Age Check** is ephemeral in both paths — age data stays visible only to the person who asked.
- Ban/unban/score confirmations post publicly in the channel for staff audit transparency.

## Dynamic status

The bot's Discord presence reflects the health of the configured API key,
re-probed every 2 minutes:

- **🛡️ Official BeSafe Partner** — the key is valid and admin-scoped
- **⚠️ Incorrect key — need a valid admin key** — the key is fake, revoked, or
  only read/write-scoped (bans/unbans would fail)

Transient network failures never flap the status — only definitive answers
change it. Probing uses the read-only `GET /api/v2/keys/me` introspection
endpoint — until the API deployment includes it, the status simply stays
unset rather than guessing.

## Access control

Every interaction — slash commands, button clicks, modal submissions — passes
through the staff gate. Users without a whitelisted role get a denial notice.
**Anyone can click a button on a public embed, but the bot re-checks roles on
every click**, so posting a lookup in a mixed channel does not leak write access.

Configured via `STAFF_ROLE_IDS` (comma-separated Discord role IDs). The bot
**fails closed**: with no valid roles configured, everyone is denied.

> Deploy this bot in staff-only channels. Lookup embeds themselves are public
> in the channel they're posted in — the gate controls actions, not visibility.

## Setup

```bash
cp .env.example .env   # fill in values
npm install
npm start
```

### Environment

| Variable | Required | Purpose |
|---|---|---|
| `DISCORD_TOKEN` | yes | Bot token from the Discord developer portal |
| `BESAFE_API_KEY` | yes | BeSafe **admin** API key (`bs_...`) — bans/unbans need the admin tier |
| `STAFF_ROLE_IDS` | yes | Comma-separated role IDs allowed to use the bot |
| `GUILD_ID` | no | Register commands to one guild instantly (recommended for testing); omit for global registration (up to 1h propagation) |
| `BESAFE_BASE_URL` | no | API origin override, defaults to `https://besafe-network.com` |

### Discord developer portal

The bot needs **no privileged intents** — slash commands and role data arrive
in the interaction payload. Only the default `Guilds` intent is used.

Invite the bot with the `applications.commands` scope (no special permissions
required — it never moderates the Discord server itself, it only talks to the
BeSafe API):

```
https://discord.com/oauth2/authorize?client_id=YOUR_CLIENT_ID&scope=bot%20applications.commands
```

## Docker

```bash
docker build -t besafe-partner-bot .
docker run --env-file .env besafe-partner-bot
```

## How it talks to BeSafe

All operations go through the public v2 API via the `besafe.js` npm package —
the same endpoints available to any partner integration:

| Bot action | API call |
|---|---|
| `/lookup` | `users.get()` — full safety profile |
| `/agecheck` | `users.getVerification()` — verified status, age, 18+ |
| Ban modal submit | `bans.create()` — enforcement queues in the background |
| Unban modal submit | `bans.lift()` |
| Score modal submit | `users.adjustReputation()` — clamped to ±50 |
| Link modal submit | `bans.linkAccounts()` — links alts to the existing case |
| Scan (context menu / form) | `scamDomains.check()` — per-host verdicts |
| Scam submit form | `scamDomains.submit()` — network-wide propagation in ~60s |

Ban enforcement across Discord/VRChat is asynchronous — the confirmation embed
notes when enforcement is queued. API errors surface their server message in
the reply (e.g. scope problems if the key isn't admin-tier).
