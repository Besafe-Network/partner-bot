import { SlashCommandBuilder } from 'discord.js';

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
].map((cmd) => cmd.toJSON());
