import { ApplicationCommandType, ContextMenuCommandBuilder, SlashCommandBuilder } from 'discord.js';

const targetOption = (opt) =>
  opt.setName('user')
    .setDescription('Discord ID/mention or VRChat usr_ ID')
    .setRequired(true);

export const commandDefinitions = [
  new SlashCommandBuilder()
    .setName('lookup')
    .setDescription('Full BeSafe safety profile — with action buttons for staff')
    .addStringOption(targetOption),

  new SlashCommandBuilder()
    .setName('agecheck')
    .setDescription('Check age verification status (status only — no verification submission)')
    .addStringOption(targetOption),

  new SlashCommandBuilder()
    .setName('ban')
    .setDescription('Issue a BeSafe global ban — opens the ban form')
    .addStringOption(targetOption),

  new SlashCommandBuilder()
    .setName('unban')
    .setDescription('Lift a BeSafe global ban — opens the unban form')
    .addStringOption(targetOption),

  new SlashCommandBuilder()
    .setName('score')
    .setDescription('Adjust reputation — opens the score form')
    .addStringOption(targetOption),

  new SlashCommandBuilder()
    .setName('link')
    .setDescription('Link Discord/VRChat alt accounts to an existing ban case — opens the link form')
    .addStringOption(targetOption),

  new SlashCommandBuilder()
    .setName('scamcheck')
    .setDescription('Check links or message text against the network scam blocklist — opens the scan form'),

  new SlashCommandBuilder()
    .setName('submitscam')
    .setDescription('Submit scam/phishing domains to the network blocklist — opens the submit form'),

  new SlashCommandBuilder()
    .setName('analyze')
    .setDescription('AI evidence analysis — drop a full evidence dump, get ids, evidence and a ban reason (premium key)'),

  // Message context menu — right-click a message containing an evidence dump
  // → Apps → this entry. Reads message content, embed text, and text file
  // attachments, so large dumps fit that never would in a modal.
  new ContextMenuCommandBuilder()
    .setName('Analyze Evidence (AI)')
    .setType(ApplicationCommandType.Message),

  // Message context menu — right-click any message → Apps → this entry.
  // Scans message content AND embed text for links.
  new ContextMenuCommandBuilder()
    .setName('Check Links for Scams')
    .setType(ApplicationCommandType.Message),
].map((cmd) => cmd.toJSON());
