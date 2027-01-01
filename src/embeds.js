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

/**
 * Link-scan verdict embed. results are SDK ScamDomainCheckResult entries.
 * Red when anything is blocked, green when all clean. Host lines capped —
 * description limit is 4096 but scans of long messages stay readable.
 */
export function scanEmbed(results, { source, actor } = {}) {
  const blocked = results.filter((r) => r.isBlocked);
  const clean = results.filter((r) => !r.isBlocked && !r.error);
  const unparseable = results.filter((r) => r.error);

  const embed = new EmbedBuilder()
    .setTitle(blocked.length ? '🚫 Scam Links Detected' : '✅ Link Scan — All Clean')
    .setColor(blocked.length ? 0xef4444 : 0x10b981)
    .setTimestamp();
  if (actor) embed.setFooter({ text: `Scan by ${actor}` });

  // Blocked entries lead; clean ones follow for context.
  const lines = [];
  for (const r of blocked) {
    const via = r.matchType === 'subdomain' ? `subdomain of \`${r.matchedDomain}\`` : 'exact match';
    lines.push(`🚫 \`${r.domain}\` — **blocked** (${via})${r.reason ? ` — ${String(r.reason).slice(0, 80)}` : ''}`);
  }
  for (const r of clean) {
    lines.push(`✅ \`${r.domain}\` — not on the blocklist`);
  }

  const MAX_LINES = 20;
  let body = lines.slice(0, MAX_LINES).join('\n');
  if (lines.length > MAX_LINES) body += `\n*…and ${lines.length - MAX_LINES} more*`;
  if (unparseable.length) body += `\n\n*${unparseable.length} entr${unparseable.length === 1 ? 'y' : 'ies'} had no recognizable hostname*`;
  embed.setDescription((source ? `**Source:** ${source}\n\n` : '') + (body || '*Nothing scanned*'));

  embed.addFields({
    name: 'Verdict',
    value: `\`${results.length}\` host(s) scanned — \`${blocked.length}\` blocked, \`${clean.length}\` clean`,
    inline: false,
  });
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

const ROLE_EMOJI = {
  primary: '🎯',
  alt: '🔄',
  associate: '👥',
  victim: '🛡️',
  witness: '👁️',
  unknown: '❓',
};

function confidenceColor(confidence) {
  return { high: 0xef4444, medium: 0xf59e0b, low: 0x6b7280 }[confidence] ?? 0x6b7280;
}

/**
 * AI evidence-analysis result — the staff review surface. Everything the
 * extraction found, plus the completeness verdict that gates the ban decision.
 */
export function analysisEmbed(analysis, { actor, processingMs, model, source, linkFetch } = {}) {
  const embed = new EmbedBuilder()
    .setTitle(analysis.complete ? '🤖 AI Analysis — Case Complete' : '🤖 AI Analysis — Information Missing')
    .setColor(analysis.complete ? confidenceColor(analysis.confidence) : 0xf59e0b)
    .setTimestamp();

  const subject = analysis.primarySubject || {};
  const subjectLine = [
    subject.displayName ? `**${subject.displayName}**` : '**Unknown offender**',
    subject.discordId ? `Discord \`${subject.discordId}\`` : null,
    subject.vrchatUserId ? `VRChat \`${subject.vrchatUserId}\`` : null,
  ].filter(Boolean).join(' — ');

  embed.addFields({
    name: '🎯 Primary Subject',
    value: subjectLine || '*No offender identified*',
    inline: false,
  });

  if (analysis.reason) {
    embed.addFields({ name: '📝 Proposed Ban Reason', value: analysis.reason.slice(0, 1024), inline: false });
  }

  const meta = [
    analysis.severityRecommendation ? `**Severity:** \`${analysis.severityRecommendation}\`` : null,
    analysis.confidence ? `**Confidence:** \`${analysis.confidence}\`` : null,
    analysis.offenses?.length ? `**Offenses:** ${analysis.offenses.map((o) => `\`${o}\``).join(' ')}` : null,
  ].filter(Boolean);
  if (meta.length) embed.addFields({ name: 'Assessment', value: meta.join('\n'), inline: false });

  const renderAccounts = (accounts, idFn) => {
    const lines = [];
    let total = 0;
    for (const acc of accounts) {
      const provenanceNote = acc.provenance === 'image' ? ' 📷*transcribed from image — verify*' : '';
      const line = `${ROLE_EMOJI[acc.role] || '❓'} \`${idFn(acc)}\` ${acc.username || ''} — *${acc.role}*${provenanceNote}`.trim();
      if (total + line.length + 1 > 950) {
        lines.push('*…and more*');
        break;
      }
      lines.push(line);
      total += line.length + 1;
    }
    return lines.join('\n');
  };

  if (analysis.discordAccounts?.length) {
    embed.addFields({
      name: `Discord Accounts (${analysis.discordAccounts.length})`,
      value: renderAccounts(analysis.discordAccounts, (a) => a.id),
      inline: false,
    });
  }
  if (analysis.vrchatAccounts?.length) {
    embed.addFields({
      name: `VRChat Accounts (${analysis.vrchatAccounts.length})`,
      value: renderAccounts(analysis.vrchatAccounts, (a) => a.id),
      inline: false,
    });
  }
  if (analysis.evidence?.length) {
    const lines = [];
    let total = 0;
    for (let i = 0; i < analysis.evidence.length; i++) {
      const ev = analysis.evidence[i];
      const desc = ev.description ? ` — ${ev.description.slice(0, 80)}` : '';
      const line = `[${i + 1}](${ev.url}) \`${ev.type}\`${desc}`;
      if (total + line.length + 1 > 950) {
        lines.push(`*…and ${analysis.evidence.length - i} more*`);
        break;
      }
      lines.push(line);
      total += line.length + 1;
    }
    embed.addFields({ name: `📎 Evidence (${analysis.evidence.length})`, value: lines.join('\n'), inline: false });
  }

  if (analysis.unclassifiedDiscordIds?.length) {
    const ids = analysis.unclassifiedDiscordIds;
    const shown = ids.slice(0, 8).map((id) => `\`${id}\``).join(' ');
    embed.addFields({
      name: `🔍 Unclassified Snowflakes (${ids.length})`,
      value: `${shown}${ids.length > 8 ? ` *…and ${ids.length - 8} more*` : ''}\n*Found in the dump but not classified as user accounts — often message/channel ids from chat logs. Check none are missed offender ids.*`.slice(0, 1024),
      inline: false,
    });
  }

  if (!analysis.complete && analysis.missingInfo?.length) {
    embed.addFields({
      name: '⚠️ Missing Information',
      value: analysis.missingInfo.slice(0, 8).map((m) => `• ${m}`).join('\n').slice(0, 1024),
      inline: false,
    });
  }

  if (analysis.summary) {
    embed.addFields({ name: 'Summary', value: analysis.summary.slice(0, 1024), inline: false });
  }

  if (linkFetch && (linkFetch.opened || linkFetch.failed)) {
    const noteLines = [];
    if (linkFetch.opened) noteLines.push(`**${linkFetch.opened}** link(s) opened & read by the AI${linkFetch.images ? ` — **${linkFetch.images}** image(s) visually analyzed` : ''}`);
    const failedNotes = (linkFetch.notes || []).filter((n) => !n.ok).slice(0, 4);
    for (const n of failedNotes) noteLines.push(`• ⚠️ ${n.url} — *${n.note}*`);
    embed.addFields({ name: '🔗 Link Indexing', value: noteLines.join('\n').slice(0, 1024), inline: false });
  }

  const footerBits = [
    actor ? `Analysis for ${actor}` : null,
    model ? `model ${model}` : null,
    processingMs != null ? `${(processingMs / 1000).toFixed(1)}s` : null,
  ].filter(Boolean);
  embed.setFooter({ text: footerBits.join(' • ') || 'AI evidence analysis' });

  if (source) embed.setDescription(`**Source:** ${source}`);

  // Discord hard-caps embeds at 6000 characters total — a rich analysis
  // (reason + summary + missing-info + accounts + evidence) can blow past it
  // and the API would reject the whole message. Sacrifice the optional
  // sections first: summary, then missing-info details, then decision notes.
  const measure = () => {
    const data = embed.toJSON();
    let total = (data.title || '').length + (data.description || '').length + (data.footer?.text || '').length;
    for (const f of data.fields || []) total += (f.name || '').length + (f.value || '').length;
    return total;
  };
  const droppable = ['🔍 Unclassified Snowflakes', 'Summary', '⚠️ Missing Information'];
  for (const name of droppable) {
    if (measure() <= 5800) break;
    const idx = embed.data.fields?.findIndex((f) => f.name === name || f.name?.startsWith(name + ' (')) ?? -1;
    if (idx >= 0) embed.data.fields.splice(idx, 1);
  }
  // Last resort: hard-truncate the largest field values until it fits.
  while (measure() > 5900 && embed.data.fields?.length) {
    const largest = embed.data.fields.reduce((a, b) => ((b.value || '').length > (a.value || '').length ? b : a));
    if ((largest.value || '').length < 200) break;
    largest.value = `${largest.value.slice(0, Math.max(200, largest.value.length - 400))}…`;
  }
  return embed;
}
