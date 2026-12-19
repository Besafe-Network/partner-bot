import { ActivityType, Client, Events, GatewayIntentBits, MessageFlags, REST, Routes } from 'discord.js';
import { BeSafeClient, BeSafeApiError, BeSafeNetworkError } from 'besafe.js';
import { config } from './config.js';
import { commandDefinitions } from './commands.js';
import { isStaff, denyInteraction, extractUserId } from './gate.js';
import { profileEmbed, ageEmbed, actionResultEmbed, scanEmbed } from './embeds.js';
import { actionButtons, banModal, unbanModal, scoreModal, linkModal, scamCheckModal, scamSubmitModal, scanSubmitButton, parseActionId } from './interactions.js';
import { probeApiKey } from './keyprobe.js';

const besafe = new BeSafeClient({
  apiKey: config.besafeApiKey,
  baseUrl: config.besafeBaseUrl,
});

const client = new Client({
  // Slash commands and role data arrive in the interaction payload —
  // no privileged intents needed, nothing else required.
  intents: [GatewayIntentBits.Guilds],
});

// ---------------------------------------------------------------------------
// Error formatting — surface the API's own message when there is one.
// ---------------------------------------------------------------------------
function describeError(err) {
  if (err instanceof BeSafeApiError) {
    const serverMessage = err.responseBody?.error;
    if (err.statusCode === 401 || err.statusCode === 403) {
      return 'API key rejected — check that BESAFE_API_KEY is a valid admin-tier key.';
    }
    if (err.statusCode === 404) return 'User not found in the BeSafe Network.';
    return serverMessage || `BeSafe API error (HTTP ${err.statusCode})`;
  }
  if (err instanceof BeSafeNetworkError) return 'Could not reach the BeSafe API — network or timeout. Try again.';
  return err?.message || 'Unexpected error';
}

async function failEdit(interaction, err) {
  const payload = { content: `❌ ${describeError(err)}`, flags: MessageFlags.Ephemeral };
  if (interaction.deferred || interaction.replied) {
    await interaction.editReply({ content: payload.content }).catch(() => null);
  } else {
    await interaction.reply(payload).catch(() => null);
  }
}

// ---------------------------------------------------------------------------
// Shared API action implementations — used by both slash-opened modals and
// button-opened modals, since both converge on the same modal submit handler.
// ---------------------------------------------------------------------------
/** Extract a usr_ id out of free input — bare ids, full vrchat.com profile
 *  links, trailing slashes and query strings all resolve. Two-stage like the
 *  server: strict hex first, greedy word-char fallback so legacy ids with
 *  non-hex characters are captured whole rather than truncated. */
function extractVrcId(piece) {
  const strict = (piece || '').match(/usr_[a-fA-F0-9-]{8,64}/);
  if (strict) return strict[0];
  const broad = (piece || '').match(/usr_[a-zA-Z0-9_-]+/);
  return broad ? broad[0] : null;
}

/** Split a free-form multi-id input into a clean deduped list. When extractor
 *  is given, each piece is normalized through it first (profile links → ids). */
function parseIdList(input, pattern, extractor) {
  const out = [];
  for (const piece of (input || '').split(/[\s,;\n]+/)) {
    const raw = piece.trim();
    if (!raw) continue;
    const id = extractor ? extractor(raw) : raw;
    if (id && pattern.test(id) && !out.includes(id)) out.push(id);
  }
  return out;
}

async function executeBan(targetId, fields, actorTag) {
  const evidence = (fields.evidence || '')
    .split(/[\s\n]+/)
    .filter((u) => /^https?:\/\//i.test(u))
    .slice(0, 5);
  const vrchatIds = parseIdList(fields.vrchat, /^usr_[\w-]+$/i, extractVrcId).slice(0, 10);
  const discordIds = parseIdList(fields.discord, /^\d{15,25}$/).filter((id) => id !== targetId).slice(0, 10);

  // besafe.js passes the options body through transparently — the array fields
  // reach the API even on versions whose types predate them.
  const result = await besafe.bans.create({
    userId: targetId,
    reason: fields.reason.trim(),
    ...(vrchatIds.length ? { vrchatUserIds: vrchatIds } : {}),
    ...(discordIds.length ? { discordIds } : {}),
    ...(evidence.length ? { evidence } : {}),
  });

  return actionResultEmbed({
    title: '🔨 Global Ban Issued',
    color: 0xef4444,
    actor: actorTag,
    lines: [
      `**Target:** \`${targetId}\``,
      `**Reason:** ${fields.reason.trim().slice(0, 400)}`,
      vrchatIds.length ? `**VRChat linked (${vrchatIds.length}):** ${vrchatIds.map((v) => `\`${v}\``).join(' ')}` : null,
      discordIds.length ? `**Discord alts linked (${discordIds.length}):** ${discordIds.map((d) => `\`${d}\``).join(' ')}` : null,
      result.caseNumber ? `**Case:** \`${result.caseNumber}\`` : null,
      evidence.length ? `**Evidence:** ${evidence.length} link(s) attached` : null,
      result.enforcementQueued
        ? '**Enforcement:** queued — every linked account is banned cross-platform in the background.'
        : '**Enforcement:** recorded.',
      result.message ? `**API:** ${result.message}` : null,
    ],
  });
}

/** Link accounts to an existing ban case. */
async function executeLink(targetId, fields, actorTag) {
  const vrchatIds = parseIdList(fields.vrchat, /^usr_[\w-]+$/i, extractVrcId).slice(0, 15);
  const discordIds = parseIdList(fields.discord, /^\d{15,25}$/).slice(0, 15);
  if (!vrchatIds.length && !discordIds.length) {
    throw new Error('No valid IDs entered — provide at least one Discord snowflake or usr_ VRChat ID.');
  }

  const result = await besafe.bans.linkAccounts(targetId, {
    ...(discordIds.length ? { discordIds } : {}),
    ...(vrchatIds.length ? { vrchatUserIds: vrchatIds } : {}),
  });

  return actionResultEmbed({
    title: '🔗 Accounts Linked to Ban Case',
    color: 0x8b5cf6,
    actor: actorTag,
    lines: [
      `**Target:** \`${targetId}\``,
      result.caseNumber ? `**Case:** \`${result.caseNumber}\`` : null,
      discordIds.length ? `**Discord linked (${discordIds.length}):** ${discordIds.map((d) => `\`${d}\``).join(' ')}` : null,
      vrchatIds.length ? `**VRChat linked (${vrchatIds.length}):** ${vrchatIds.map((v) => `\`${v}\``).join(' ')}` : null,
      '**Enforcement:** newly-linked accounts are banned cross-platform in the background — existing case members are not re-notified.',
      result.message ? `**API:** ${result.message}` : null,
    ],
  });
}

async function executeUnban(targetId, fields, actorTag) {
  const reason = (fields.reason || '').trim();
  const result = await besafe.bans.lift(targetId, reason || undefined);

  return actionResultEmbed({
    title: '🔓 Global Ban Lifted',
    color: 0x10b981,
    actor: actorTag,
    lines: [
      `**Target:** \`${targetId}\``,
      reason ? `**Reason:** ${reason.slice(0, 400)}` : null,
      result.message ? `**API:** ${result.message}` : null,
    ],
  });
}

async function executeScore(targetId, fields, actorTag) {
  const deltaRaw = (fields.delta || '').trim();
  const delta = parseInt(deltaRaw, 10);
  if (!Number.isFinite(delta) || delta === 0 || Math.abs(delta) > 50) {
    throw new Error('Delta must be a non-zero whole number between -50 and 50.');
  }
  const reason = (fields.reason || '').trim();

  const result = await besafe.users.adjustReputation(targetId, {
    delta,
    ...(reason ? { reason } : {}),
  });

  return actionResultEmbed({
    title: '📊 Reputation Adjusted',
    color: 0x3b82f6,
    actor: actorTag,
    lines: [
      `**Target:** \`${targetId}\``,
      `**Change:** ${delta > 0 ? '+' : ''}${delta}`,
      result?.newScore != null
        ? `**Score:** \`${result.previousScore}\` → \`${result.newScore}\` — trust index \`${result.trustIndex}\``
        : null,
      reason ? `**Reason:** ${reason.slice(0, 300)}` : null,
    ],
  });
}

function modalForAction(action, userId) {
  if (action === 'ban') return banModal(userId);
  if (action === 'unban') return unbanModal(userId);
  if (action === 'score') return scoreModal(userId);
  if (action === 'link') return linkModal(userId);
  return null;
}

// ---------------------------------------------------------------------------
// Scam-link defense — host extraction mirrors the server-side scanner exactly
// (zero-width-obfuscation resistant), so scan verdicts line up with what
// enforcement would block. Extraction is client-side because links-mode
// verdicts are per-host — which the submit-unblocked workflow needs.
// ---------------------------------------------------------------------------
const ZERO_WIDTH = /[\u200B\u200C\u200D\uFEFF]/g;
const URLISH = /(?:https?:\/\/)?((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,})(?:\/[^\s]*)?/gi;

function extractHosts(text) {
  const hosts = [];
  URLISH.lastIndex = 0;
  let m;
  while ((m = URLISH.exec(String(text || '').replace(ZERO_WIDTH, ''))) !== null) {
    const host = m[1].toLowerCase();
    if (!hosts.includes(host)) hosts.push(host);
    if (hosts.length >= 100) break; // API links-mode cap
  }
  return hosts;
}

/** Pull every scannable text fragment out of a message — content plus embed
 *  text, since phishing is frequently delivered through webhook embeds. */
function messageScanText(message) {
  const parts = [message.content || ''];
  for (const embed of message.embeds || []) {
    if (embed.title) parts.push(embed.title);
    if (embed.description) parts.push(embed.description);
    if (embed.url) parts.push(embed.url);
    for (const field of embed.fields || []) {
      if (field.name) parts.push(field.name);
      if (field.value) parts.push(field.value);
    }
  }
  return parts.join('\n');
}

// Scan-result store — the submit button needs the unblocked hosts, but they
// don't fit in a 100-char customId. Entries are ephemeral like the scan
// results themselves; pruned lazily. Lost on restart — the button then
// reports the scan as expired, which is honest.
const scanStore = new Map();
const SCAN_STORE_TTL_MS = 60 * 60 * 1000;
let scanCounter = 0;

function storeScan(unblockedHosts) {
  const now = Date.now();
  for (const [key, entry] of scanStore) {
    if (now - entry.at > SCAN_STORE_TTL_MS) scanStore.delete(key);
  }
  const key = `${now.toString(36)}${(scanCounter++).toString(36)}`;
  scanStore.set(key, { hosts: unblockedHosts, at: now });
  return key;
}

/** Shared scan execution for the context menu, the /scamcheck form, and any
 *  future entry point. Returns { embed, components } ready to send. */
async function executeScan(scanText, { source, actorTag }) {
  const hosts = extractHosts(scanText);
  if (!hosts.length) {
    throw new Error('No links or domains found in that input.');
  }
  const response = await besafe.scamDomains.check({ links: hosts });
  const results = response.results || [];
  const embed = scanEmbed(results, { source, actor: actorTag });

  const unblocked = results.filter((r) => !r.isBlocked && !r.error).map((r) => r.domain);
  if (!unblocked.length) return { embed, components: [] };
  const key = storeScan(unblocked);
  return { embed, components: [scanSubmitButton(key, unblocked.length)] };
}

async function executeScamSubmit(fields, actorTag) {
  // Split on whitespace/commas — the API normalizes and validates each entry
  // server-side, so raw tokens (full URLs included) go straight through.
  const domains = (fields.domains || '').split(/[\s,;\n]+/).map((d) => d.trim()).filter(Boolean).slice(0, 50);
  if (!domains.length) {
    throw new Error('No domains entered — provide at least one domain or URL.');
  }
  const reason = (fields.reason || '').trim();
  const result = await besafe.scamDomains.submit({
    domains,
    ...(reason ? { reason } : {}),
  });

  return actionResultEmbed({
    title: result.submitted ? '🚩 Scam Domains Submitted' : '🚩 Scam Submission — Nothing New',
    color: result.submitted ? 0xef4444 : 0xf59e0b,
    actor: actorTag,
    lines: [
      result.submitted ? `**Submitted (${result.submitted}):** ${result.domains.map((d) => `\`${d}\``).join(' ')}` : null,
      result.duplicates ? `**Already blocklisted:** \`${result.duplicates}\`` : null,
      result.rejected?.length
        ? `**Rejected (${result.rejected.length}):** ${result.rejected.slice(0, 5).map((r) => `\`${r.input}\` — ${r.error}`).join('; ')}`
        : null,
      result.submitted
        ? '**Propagation:** every protected guild blocks these within ~60 seconds.'
        : null,
      result.message ? `**API:** ${result.message}` : null,
    ],
  });
}

// ---------------------------------------------------------------------------
// Interaction routing — the staff gate applies to every type before dispatch.
// ---------------------------------------------------------------------------
client.on(Events.InteractionCreate, async (interaction) => {
  try {
    if (!isStaff(interaction)) {
      // Context-menu commands included — they are write-capable surfaces too.
      if (interaction.isChatInputCommand() || interaction.isContextMenuCommand() || interaction.isButton() || interaction.isModalSubmit()) {
        await denyInteraction(interaction);
      }
      return;
    }

    // --- Slash commands ---
    if (interaction.isChatInputCommand()) {
      // Scam forms take no target user — the user option only exists on the
      // six account-targeting commands, and getString(..., true) throws when absent.
      if (interaction.commandName === 'scamcheck') {
        await interaction.showModal(scamCheckModal());
        return;
      }
      if (interaction.commandName === 'submitscam') {
        await interaction.showModal(scamSubmitModal(null));
        return;
      }

      const targetId = extractUserId(interaction.options.getString('user', true));

      if (interaction.commandName === 'lookup') {
        await interaction.deferReply();
        const profile = await besafe.users.get(targetId);
        await interaction.editReply({
          embeds: [profileEmbed(profile, targetId)],
          components: [actionButtons(targetId)],
        });
        return;
      }

      if (interaction.commandName === 'agecheck') {
        // Age data is sensitive — ephemeral even in staff channels.
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const status = await besafe.users.getVerification(targetId);
        await interaction.editReply({ embeds: [ageEmbed(status, targetId)] });
        return;
      }

      if (['ban', 'unban', 'score', 'link'].includes(interaction.commandName)) {
        const modal = modalForAction(interaction.commandName, targetId);
        // showModal must be the first response — no defer beforehand.
        await interaction.showModal(modal);
        return;
      }
      return;
    }

    // --- Message context menu — right-click → Apps → Check Links for Scams ---
    if (interaction.isMessageContextMenuCommand()) {
      if (interaction.commandName !== 'Check Links for Scams') return;
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const message = interaction.targetMessage;
      const scanText = messageScanText(message);
      const actorTag = interaction.user?.tag || interaction.user?.id;
      const author = message.author?.tag ? `message by ${message.author.tag}` : 'scanned message';
      const { embed, components } = await executeScan(scanText, { source: author, actorTag });
      await interaction.editReply({ embeds: [embed], components });
      return;
    }

    // --- Buttons on lookup embeds and scan results ---
    if (interaction.isButton()) {
      const parsed = parseActionId(interaction.customId);
      if (!parsed || parsed.kind !== 'act') return;

      if (parsed.action === 'age') {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const status = await besafe.users.getVerification(parsed.userId);
        await interaction.editReply({ embeds: [ageEmbed(status, parsed.userId)] });
        return;
      }

      // Scan-result submit — opens the form pre-filled with the unblocked
      // hosts captured when the scan ran.
      if (parsed.action === 'scamsubmit') {
        const entry = scanStore.get(parsed.userId); // third segment is the scan key here
        if (!entry) {
          await interaction.reply({
            content: '⏳ That scan has expired (results are kept for 1 hour) — re-run the scan and submit from the fresh result.',
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        await interaction.showModal(scamSubmitModal(entry.hosts.join(' ')));
        return;
      }

      const modal = modalForAction(parsed.action, parsed.userId);
      if (modal) await interaction.showModal(modal);
      return;
    }

    // --- Modal submissions ---
    if (interaction.isModalSubmit()) {
      const parsed = parseActionId(interaction.customId);
      if (!parsed || parsed.kind !== 'modal') return;

      const fields = {};
      for (const key of ['reason', 'vrchat', 'discord', 'evidence', 'delta', 'links', 'domains']) {
        try {
          fields[key] = interaction.fields.getTextInputValue(key);
        } catch {
          fields[key] = '';
        }
      }

      const actorTag = interaction.user?.tag || interaction.user?.id;

      // Scam forms are ephemeral — scan verdicts and submission confirmations
      // are staff-working artifacts, not audit-trail posts like bans.
      if (parsed.action === 'scamcheck') {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const { embed, components } = await executeScan(fields.links, { source: 'manual input', actorTag });
        await interaction.editReply({ embeds: [embed], components });
        return;
      }
      if (parsed.action === 'scamsubmit') {
        await interaction.deferReply();
        const embed = await executeScamSubmit(fields, actorTag);
        await interaction.editReply({ embeds: [embed] });
        return;
      }

      await interaction.deferReply();
      let embed;
      if (parsed.action === 'ban') embed = await executeBan(parsed.userId, fields, actorTag);
      else if (parsed.action === 'unban') embed = await executeUnban(parsed.userId, fields, actorTag);
      else if (parsed.action === 'score') embed = await executeScore(parsed.userId, fields, actorTag);
      else if (parsed.action === 'link') embed = await executeLink(parsed.userId, fields, actorTag);
      else return;

      await interaction.editReply({ embeds: [embed] });
      return;
    }
  } catch (err) {
    console.error(`[Interaction] ${interaction.type} failed:`, err?.message || err);
    await failEdit(interaction, err);
  }
});

// ---------------------------------------------------------------------------
// Dynamic presence — reflects whether the configured API key is a valid admin
// key, re-probed every 2 minutes. Transient network failures never flap the
// status: only definitive answers change it.
// ---------------------------------------------------------------------------
const PRESENCE = {
  good: '🛡️ Official BeSafe Partner',
  bad: '⚠️ Incorrect key — need a valid admin key',
};
const KEY_PROBE_INTERVAL_MS = 2 * 60 * 1000;
let lastPresenceText = null;

function applyPresence(text) {
  if (text === lastPresenceText) return;
  client.user.setPresence({
    status: 'online',
    activities: [{ type: ActivityType.Custom, name: text, state: text }],
  });
  lastPresenceText = text;
}

async function refreshKeyPresence() {
  const result = await probeApiKey(config.besafeBaseUrl || 'https://besafe-network.com', config.besafeApiKey);
  if (result.state === 'unreachable') {
    console.warn(`[KeyProbe] API unreachable (${result.detail || 'unknown'}) — keeping current status`);
    return;
  }
  const healthy = result.state === 'admin';
  applyPresence(healthy ? PRESENCE.good : PRESENCE.bad);
  if (healthy) {
    console.log(`[KeyProbe] Admin key confirmed${result.botName ? ` (${result.botName})` : ''}`);
  } else {
    console.warn(`[KeyProbe] Key problem: ${result.state}${result.scope ? ` (scope: ${result.scope})` : ''} — commands needing admin will fail`);
  }
}

// ---------------------------------------------------------------------------
// Startup — register commands, then log in.
// ---------------------------------------------------------------------------
client.once(Events.ClientReady, async (readyClient) => {
  console.log(`[Bot] Logged in as ${readyClient.user.tag}`);

  await refreshKeyPresence();
  setInterval(() => {
    refreshKeyPresence().catch((err) => console.warn('[KeyProbe] probe failed:', err?.message || err));
  }, KEY_PROBE_INTERVAL_MS);

  try {
    const rest = new REST().setToken(config.discordToken);
    if (config.guildId) {
      await rest.put(Routes.applicationGuildCommands(readyClient.user.id, config.guildId), {
        body: commandDefinitions,
      });
      console.log(`[Bot] Registered ${commandDefinitions.length} commands to guild ${config.guildId} (instant)`);
    } else {
      await rest.put(Routes.applicationCommands(readyClient.user.id), { body: commandDefinitions });
      console.log(`[Bot] Registered ${commandDefinitions.length} commands globally (may take up to 1h to propagate)`);
    }
  } catch (err) {
    console.error('[Bot] Command registration failed:', err?.message || err);
  }

  console.log(`[Bot] Staff gate active — ${config.staffRoleIds.size} role(s) whitelisted`);
});

process.on('unhandledRejection', (err) => {
  console.error('[Unhandled Rejection]', err?.message || err);
});

client.login(config.discordToken);
