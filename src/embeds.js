import { EmbedBuilder } from 'discord.js';

const THREAT_COLORS = {
  LOW: 0x10b981,
  MEDIUM: 0xf59e0b,
  HIGH: 0xef4444,
  CRITICAL: 0x991b1b,
};

function threatColor(level) {
  return THREAT_COLORS[String(level || '').toUpperCase()] ?? 0x6b7280;
}

export function profileEmbed(profile, query) {
  if (!profile?.found) {
    return new EmbedBuilder()
      .setTitle('🔍 BeSafe Lookup — No Record')
      .setColor(0x10b981)
      .setDescription(`\`${query}\` has **no record** in the BeSafe Network.\nNo bans, no flags — all clear.`)
      .setTimestamp();
  }

  const embed = new EmbedBuilder()
    .setTitle(`🔍 BeSafe Lookup — ${profile.displayName || profile.username || query}`)
    .setColor(threatColor(profile.threatLevel))
    .setTimestamp();

  if (profile.avatarUrl) embed.setThumbnail(profile.avatarUrl);

  const rep = profile.reputation;
  const flags = profile.flags || {};
  const flagList = [
    flags.isTrusted ? '✅ Trusted' : null,
    profile.ban?.isBanned ? '🔨 Banned' : null,
    flags.isDangerous ? '⚠️ Dangerous' : null,
    flags.isSuspicious ? '👁 Suspicious' : null,
    flags.isVerified ? '🪪 Age Verified' : null,
  ].filter(Boolean);

  embed.addFields(
    { name: 'Trust Index', value: `\`${profile.trustIndex || 'UNKNOWN'}\``, inline: true },
    { name: 'Threat Level', value: `\`${profile.threatLevel || 'LOW'}\``, inline: true },
    {
      name: 'Reputation',
      value: rep ? `\`${rep.score}\` (👍${rep.vouchCount} 👎${rep.negativeCount} ⚠️${rep.warningsCount})` : '`0`',
      inline: true,
    },
  );

  if (flagList.length) {
    embed.addFields({ name: 'Flags', value: flagList.join('  •  '), inline: false });
  }

  if (profile.ban?.isBanned) {
    embed.addFields({
      name: '🔨 Active Ban',
      value: [
        profile.ban.reason ? `**Reason:** ${profile.ban.reason.slice(0, 300)}` : null,
        profile.ban.severity ? `**Severity:** ${profile.ban.severity}` : null,
        profile.ban.bannedAt ? `**Since:** <t:${Math.floor(new Date(profile.ban.bannedAt).getTime() / 1000)}:R>` : null,
      ].filter(Boolean).join('\n') || 'Banned',
      inline: false,
    });
  }

  // Evidence links — clickable when they are URLs, inline code otherwise.
  const evidence = (profile.ban?.evidence || []).filter(Boolean);
  if (evidence.length) {
    const parts = [];
    let total = 0;
    for (let i = 0; i < evidence.length; i++) {
      const item = String(evidence[i]);
      const rendered = /^https?:\/\//i.test(item) ? `[${i + 1}](${item})` : `\`${item.slice(0, 80)}\``;
      if (total + rendered.length + 2 > 950) {
        parts.push(`*…and ${evidence.length - parts.length} more on the case page*`);
        break;
      }
      parts.push(rendered);
      total += rendered.length + 2;
    }
    embed.addFields({ name: `📎 Evidence (${evidence.length})`, value: parts.join('  '), inline: false });
  }

  // Full alt listings — the API returns every known linked account on both
  // platforms. Embed field values cap at 1024 chars, so truncate pathological
  // cases (serial offenders accumulate dozens) with an overflow note.
  const renderAccounts = (accounts, lineFn) => {
    const lines = [];
    let total = 0;
    for (const account of accounts) {
      const line = lineFn(account);
      if (total + line.length + 1 > 950) {
        lines.push('*…and more — full list on the case page*');
        break;
      }
      lines.push(line);
      total += line.length + 1;
    }
    return lines.join('\n');
  };

  const discordAccounts = profile.discordAccounts || [];
  if (discordAccounts.length) {
    embed.addFields({
      name: `Discord Accounts (${discordAccounts.length})`,
      value: renderAccounts(discordAccounts, (d) =>
        `\`${d.discordId}\` ${d.username || ''}${d.isPrimary ? ' — primary' : ''}`.trim()),
      inline: false,
    });
  }

  const vrchatAccounts = profile.vrchatAccounts || [];
  if (vrchatAccounts.length) {
    embed.addFields({
      name: `VRChat Accounts (${vrchatAccounts.length})`,
      value: renderAccounts(vrchatAccounts, (v) =>
        `\`${v.vrchatUserId || '?'}\` ${v.vrchatUsername || ''}${v.isPrimary ? ' — primary' : ''}`.trim()),
      inline: false,
    });
  }

  embed.setFooter({ text: `ID: ${profile.id || query}` });
  return embed;
}

export function ageEmbed(status, query) {
  const embed = new EmbedBuilder()
    .setTitle('🪪 Age Verification Status')
    .setColor(status.isVerified ? 0x10b981 : 0xf59e0b)
    .addFields(
      { name: 'Verified by staff', value: status.isVerified ? '✅ Yes' : '❌ No', inline: true },
      { name: 'Age', value: status.age != null ? `\`${status.age}\`` : '`unknown`', inline: true },
      { name: '18+', value: status.isAdult ? '✅ Yes' : '❌ No', inline: true },
    )
    .setTimestamp();

  if (status.verifiedAt) {
    embed.addFields({
      name: 'Verified at',
      value: `<t:${Math.floor(new Date(status.verifiedAt).getTime() / 1000)}:R>`,
      inline: true,
    });
  }
  if (!status.isVerified) {
    embed.setFooter({ text: 'This bot is status-only — verification is submitted via the BeSafe dashboard, not here.' });
  }
  embed.setDescription(`Subject: \`${query}\``);
  return embed;
}

export function actionResultEmbed({ title, color, lines, actor }) {
  const embed = new EmbedBuilder()
    .setTitle(title)
    .setColor(color)
    .setDescription(lines.filter(Boolean).join('\n'))
    .setTimestamp();
  if (actor) embed.setFooter({ text: `Action by ${actor}` });
  return embed;
}
