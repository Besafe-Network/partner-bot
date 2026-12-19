import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';

// ---------------------------------------------------------------------------
// Buttons — attached to lookup results. customIds carry the target so any
// staff member can act on the embed later; the role gate re-checks every click.
// ---------------------------------------------------------------------------
export function actionButtons(userId) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`act:ban:${userId}`)
      .setLabel('Ban')
      .setEmoji('🔨')
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId(`act:unban:${userId}`)
      .setLabel('Unban')
      .setEmoji('🔓')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`act:score:${userId}`)
      .setLabel('Adjust Score')
      .setEmoji('📊')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(`act:age:${userId}`)
      .setLabel('Age Check')
      .setEmoji('🪪')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`act:link:${userId}`)
      .setLabel('Link Alts')
      .setEmoji('🔗')
      .setStyle(ButtonStyle.Secondary),
  );
}

// ---------------------------------------------------------------------------
// Modals — opened by both slash commands and buttons.
// customId format: modal:<action>:<targetUserId>
// ---------------------------------------------------------------------------
function shortInput(id, label, placeholder, required) {
  return new TextInputBuilder()
    .setCustomId(id)
    .setLabel(label)
    .setStyle(TextInputStyle.Short)
    .setPlaceholder(placeholder)
    .setRequired(required)
    .setMaxLength(required ? 300 : 300);
}

function paragraphInput(id, label, placeholder, required) {
  return new TextInputBuilder()
    .setCustomId(id)
    .setLabel(label)
    .setStyle(TextInputStyle.Paragraph)
    .setPlaceholder(placeholder)
    .setRequired(required)
    .setMaxLength(1000);
}

export function banModal(userId) {
  return new ModalBuilder()
    .setCustomId(`modal:ban:${userId}`)
    .setTitle('Issue BeSafe Global Ban')
    .addComponents(
      new ActionRowBuilder().addComponents(
        paragraphInput('reason', 'Ban reason (required)', 'Violations committed — shown in the network registry', true)
      ),
      new ActionRowBuilder().addComponents(
        paragraphInput('vrchat', 'VRChat IDs to link (optional)', 'usr_xxx usr_yyy — space/comma separated, alts included', false)
      ),
      new ActionRowBuilder().addComponents(
        paragraphInput('discord', 'Extra Discord IDs to link (optional)', 'Alt accounts — space/comma separated snowflakes', false)
      ),
      new ActionRowBuilder().addComponents(
        paragraphInput('evidence', 'Evidence URLs (optional)', 'https://... one per line or space-separated', false)
      ),
    );
}

export function linkModal(userId) {
  return new ModalBuilder()
    .setCustomId(`modal:link:${userId}`)
    .setTitle('Link Accounts to Ban Case')
    .addComponents(
      new ActionRowBuilder().addComponents(
        paragraphInput('discord', 'Discord IDs to link', 'Space/comma separated snowflakes — leave blank if none', false)
      ),
      new ActionRowBuilder().addComponents(
        paragraphInput('vrchat', 'VRChat IDs to link', 'usr_xxx usr_yyy — space/comma separated, blank if none', false)
      ),
    );
}

export function unbanModal(userId) {
  return new ModalBuilder()
    .setCustomId(`modal:unban:${userId}`)
    .setTitle('Lift BeSafe Global Ban')
    .addComponents(
      new ActionRowBuilder().addComponents(
        paragraphInput('reason', 'Reason for lifting (optional)', 'Appeal granted / mistaken identity / ...', false)
      ),
    );
}

export function scoreModal(userId) {
  return new ModalBuilder()
    .setCustomId(`modal:score:${userId}`)
    .setTitle('Adjust Reputation Score')
    .addComponents(
      new ActionRowBuilder().addComponents(
        shortInput('delta', 'Score change (required, ±50 max)', 'e.g. 5 or -10', true)
      ),
      new ActionRowBuilder().addComponents(
        shortInput('reason', 'Audit reason (optional)', 'Why is this adjustment being made?', false)
      ),
    );
}

// ---------------------------------------------------------------------------
// Scam-link defense — check & submit forms. No target user, so the third
// customId segment is a fixed placeholder the parser ignores for these.
// ---------------------------------------------------------------------------
export function scamCheckModal() {
  return new ModalBuilder()
    .setCustomId('modal:scamcheck:-')
    .setTitle('Check Links Against Scam Blocklist')
    .addComponents(
      new ActionRowBuilder().addComponents(
        paragraphInput('links', 'Links or message text (required)', 'Paste links one per line — or an entire suspicious message; hosts are extracted automatically', true)
      ),
    );
}

/** Submit form — prefillDomains seeds the domains box from a scan result. */
export function scamSubmitModal(prefillDomains) {
  const domainsInput = paragraphInput('domains', 'Domains/URLs to block (required)', 'fake-login.com https://phish.net/claim — space/comma/line separated, max 50', true);
  if (prefillDomains) domainsInput.setValue(prefillDomains.slice(0, 1000));
  return new ModalBuilder()
    .setCustomId('modal:scamsubmit:-')
    .setTitle('Submit Scam Domains to Network')
    .addComponents(
      new ActionRowBuilder().addComponents(domainsInput),
      new ActionRowBuilder().addComponents(
        shortInput('reason', 'Reason (optional)', 'Phishing campaign / token grabber / ...', false)
      ),
    );
}

/** Button attached to scan results when unblocked hosts were found —
 *  opens the submit form pre-filled with those hosts. */
export function scanSubmitButton(scanKey, count) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`act:scamsubmit:${scanKey}`)
      .setLabel(`Submit ${count} unblocked host${count === 1 ? '' : 's'} as scam`)
      .setEmoji('🚩')
      .setStyle(ButtonStyle.Danger),
  );
}

// ---------------------------------------------------------------------------
// customId parsing
// ---------------------------------------------------------------------------
export function parseActionId(customId) {
  // act:<action>:<userId> or modal:<action>:<userId>
  const parts = String(customId || '').split(':');
  if (parts.length < 3) return null;
  return { kind: parts[0], action: parts[1], userId: parts.slice(2).join(':') };
}
