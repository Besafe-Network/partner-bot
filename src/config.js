import 'dotenv/config';

function required(name) {
  const value = (process.env[name] || '').trim();
  if (!value) {
    console.error(`[Config] Missing required environment variable: ${name}`);
    process.exit(1);
  }
  return value;
}

export const config = {
  discordToken: required('DISCORD_TOKEN'),
  besafeApiKey: required('BESAFE_API_KEY'),
  besafeBaseUrl: (process.env.BESAFE_BASE_URL || '').trim() || undefined,
  // Comma-separated role IDs. The bot fails closed when none are configured —
  // an open staff bot is worse than a broken one.
  staffRoleIds: new Set(
    (process.env.STAFF_ROLE_IDS || '')
      .split(',')
      .map((id) => id.trim())
      .filter((id) => /^\d{15,25}$/.test(id))
  ),
  guildId: (process.env.GUILD_ID || '').trim() || undefined,
};

if (config.staffRoleIds.size === 0) {
  console.error('[Config] STAFF_ROLE_IDS has no valid role IDs — every command will be denied. Set at least one.');
}
