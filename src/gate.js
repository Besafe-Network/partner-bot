import { MessageFlags } from 'discord.js';
import { config } from './config.js';

/**
 * Staff gate — every interaction (slash command, button, modal submit) passes
 * through here. Buttons on public embeds are clickable by anyone in the
 * channel, so per-interaction enforcement is mandatory, not optional.
 *
 * Fails closed: no configured roles → nobody is staff.
 */
export function isStaff(interaction) {
  if (config.staffRoleIds.size === 0) return false;
  if (!interaction.inGuild()) return false;

  const raw = interaction.member?.roles;
  // interaction.member.roles is a string array on gateway interactions,
  // a GuildMemberRoleManager when resolved as a full member — handle both.
  const roleIds = Array.isArray(raw) ? raw : raw?.cache ? Array.from(raw.cache.keys()) : [];
  return roleIds.some((id) => config.staffRoleIds.has(id));
}

export async function denyInteraction(interaction) {
  const payload = {
    content: '⛔ **Staff only.** You need a designated staff role to use this bot.',
    flags: MessageFlags.Ephemeral,
  };
  if (interaction.replied || interaction.deferred) {
    await interaction.followUp(payload).catch(() => null);
  } else {
    await interaction.reply(payload).catch(() => null);
  }
}

/** Strip Discord mention wrappers and whitespace; return the bare ID.
 *  Full vrchat.com profile links resolve to the usr_ id they contain. */
export function extractUserId(input) {
  const stripped = (input || '')
    .trim()
    .replace(/^<@!?/, '')
    .replace(/>$/, '')
    .trim();
  const strict = stripped.match(/usr_[a-fA-F0-9-]{8,64}/);
  if (strict) return strict[0];
  const broad = stripped.match(/usr_[a-zA-Z0-9_-]+/);
  if (broad) return broad[0];
  return stripped;
}
