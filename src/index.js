import { ActivityType, Client, Events, GatewayIntentBits, MessageFlags, REST, Routes } from 'discord.js';
import { BeSafeClient, BeSafeApiError, BeSafeNetworkError } from 'besafe.js';
import { config } from './config.js';
import { commandDefinitions } from './commands.js';
import { isStaff, denyInteraction, extractUserId } from './gate.js';
import { profileEmbed, ageEmbed, actionResultEmbed } from './embeds.js';
import { actionButtons, banModal, unbanModal, scoreModal, linkModal, parseActionId } from './interactions.js';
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

/**
 * Link accounts to an existing ban case. Uses raw fetch because the published
 * SDK on npm predates the endpoint — same auth/header conventions as keyprobe.
 */
async function executeLink(targetId, fields, actorTag) {
  const vrchatIds = parseIdList(fields.vrchat, /^usr_[\w-]+$/i, extractVrcId).slice(0, 15);
  const discordIds = parseIdList(fields.discord, /^\d{15,25}$/).slice(0, 15);
  if (!vrchatIds.length && !discordIds.length) {
    throw new Error('No valid IDs entered — provide at least one Discord snowflake or usr_ VRChat ID.');
  }

  const baseUrl = config.besafeBaseUrl || 'https://besafe-network.com';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  let res;
  try {
    res = await fetch(`${baseUrl}/api/v2/bans/${encodeURIComponent(targetId)}/accounts`, {
      method: 'POST',
      headers: { 'x-api-key': config.besafeApiKey, 'content-type': 'application/json' },
      body: JSON.stringify({
        ...(discordIds.length ? { discordIds } : {}),
        ...(vrchatIds.length ? { vrchatUserIds: vrchatIds } : {}),
      }),
      signal: controller.signal,
    });
  } catch {
    throw new Error('Could not reach the BeSafe API — network or timeout. Try again.');
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    if (res.status === 404) throw new Error('User not found in the BeSafe Network.');
    throw new Error(body.error || `BeSafe API error (HTTP ${res.status})`);
  }
  const result = await res.json().catch(() => ({}));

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
// Interaction routing — the staff gate applies to every type before dispatch.
// ---------------------------------------------------------------------------
client.on(Events.InteractionCreate, async (interaction) => {
  try {
    if (!isStaff(interaction)) {
      if (interaction.isChatInputCommand() || interaction.isButton() || interaction.isModalSubmit()) {
        await denyInteraction(interaction);
      }
      return;
    }

    // --- Slash commands ---
    if (interaction.isChatInputCommand()) {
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

    // --- Buttons on lookup embeds ---
    if (interaction.isButton()) {
      const parsed = parseActionId(interaction.customId);
      if (!parsed || parsed.kind !== 'act') return;

      if (parsed.action === 'age') {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const status = await besafe.users.getVerification(parsed.userId);
        await interaction.editReply({ embeds: [ageEmbed(status, parsed.userId)] });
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

      await interaction.deferReply();
      const fields = {};
      for (const key of ['reason', 'vrchat', 'discord', 'evidence', 'delta']) {
        try {
          fields[key] = interaction.fields.getTextInputValue(key);
        } catch {
          fields[key] = '';
        }
      }

      const actorTag = interaction.user?.tag || interaction.user?.id;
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
