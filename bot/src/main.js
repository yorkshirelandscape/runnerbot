// Entry point: connects to Discord, registers commands, routes interactions.

import { Client, Events, GatewayIntentBits, REST, Routes } from 'discord.js';
import { google } from 'googleapis';
import { commands } from './commands.js';
import { catalogFor, recentCopiesFor } from './catalog.js';
import { authOptions } from './google.js';
import { handleButton, handleCommand } from './handlers.js';
import { Hud } from './hud.js';
import { handleSetup, isSetupId, templateChoices, zoneChoices } from './setup.js';
import { VERSION } from './version.js';

const { DISCORD_TOKEN, DISCORD_APP_ID, TEMPLATES_FOLDER } = process.env;
if (!DISCORD_TOKEN || !DISCORD_APP_ID) {
  console.error('DISCORD_TOKEN and DISCORD_APP_ID must be set.');
  process.exit(1);
}

const auth = new google.auth.GoogleAuth(authOptions());
const sheets = google.sheets({ version: 'v4', auth });
const drive = google.drive({ version: 'v3', auth });
const catalog = catalogFor(drive, TEMPLATES_FOLDER);
const recentCopies = recentCopiesFor(drive);
const botEmail = await auth.getCredentials().then((c) => c.client_email, () => null);

const huds = new Map();
const hudFor = (id) => {
  if (!huds.has(id)) huds.set(id, new Hud(sheets, id, { drive }));
  return huds.get(id);
};

const log = (msg) => console.log(`${new Date().toISOString()} ${msg}`);

const rest = new REST().setToken(DISCORD_TOKEN);
await rest.put(Routes.applicationCommands(DISCORD_APP_ID), { body: commands });

const deps = { hudFor, botEmail, catalog, recentCopies, log };

async function autocomplete(interaction) {
  const focused = interaction.options.getFocused(true);
  const choices = focused.name === 'timezone' ? zoneChoices(focused.value)
    : focused.name === 'special' ? await templateChoices(focused.value, catalog).catch((err) => (log(`catalog: ${err.message}`), []))
      : [];
  await interaction.respond(choices);
}

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.on(Events.InteractionCreate, async (interaction) => {
  try {
    if (interaction.isAutocomplete()) {
      await autocomplete(interaction);
    } else if (interaction.isChatInputCommand() && interaction.commandName === 'special') {
      await handleCommand(interaction, deps);
    } else if (isSetupId(interaction.customId)) {
      await handleSetup(interaction, deps);
    } else if (interaction.isButton()) {
      await handleButton(interaction, deps);
    }
  } catch (err) {
    log(`error: ${err.stack ?? err}`);
    if (interaction.isAutocomplete()) return;
    const reply = { content: 'Something went wrong; nothing was recorded. Try again, or tell an admin.' };
    if (interaction.deferred || interaction.replied) await interaction.editReply(reply).catch(() => {});
    else await interaction.reply({ ...reply, flags: 64 }).catch(() => {});
  }
});

client.once(Events.ClientReady, (c) => log(`ready as ${c.user.tag} (v${VERSION}) in ${c.guilds.cache.size} server(s)`));
await client.login(DISCORD_TOKEN);
