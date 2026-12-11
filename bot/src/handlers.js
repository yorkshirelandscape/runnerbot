// Slash-command and button handlers. Discord and Sheets come in through
// arguments so tests can drive them with fakes.

import { isGm, isOrganizer } from './access.js';
import { parseSheetId } from './hud.js';
import { gmPanel, parseId, disableAll, isOurs, panelGm, LABEL_MAX } from './panels.js';
import { startSetup } from './setup.js';
import { linkChannel, linkedSheet, pinProgress, unpinProgress } from './channel.js';

const EPHEMERAL = 64;
const SCAN_LIMIT = 100;
export const PIN_HINT = '\nI couldn’t pin the HUD link here, so next time give the link again (or grant me **Pin Messages**).';

/** How to share a HUD the bot can't open. Google has no link that pre-fills the Share dialog. */
export function shareSteps(sheet, botEmail) {
  const address = botEmail ? `this address:\n\`\`\`\n${botEmail}\n\`\`\`` : 'the bot’s service account address (ask an admin for it).';
  return [
    'I can’t open that sheet. It needs to be shared with me first:',
    `1. Open the HUD: <https://docs.google.com/spreadsheets/d/${sheet}/edit>`,
    `2. Click **Share** and paste ${address}`,
    '3. Set the role to **Editor**, untick **Notify people**, and click **Share**. Then run `/special start` again.',
  ].join('\n');
}

/** The live panels of ours in the channel's recent messages, as { msg, rows, sheet, name }. */
async function livePanels(channel, botId) {
  const messages = await channel.messages.fetch({ limit: SCAN_LIMIT });
  const panels = [];
  for (const msg of messages.values()) {
    if (msg.author.id !== botId) continue;
    const rows = msg.components.map((r) => r.toJSON?.() ?? r);
    const live = rows.flatMap((r) => r.components).find((c) => isOurs(c.custom_id) && !c.disabled);
    if (live) panels.push({ msg, rows, sheet: parseId(live.custom_id)?.sheet, name: panelGm(msg.content) });
  }
  return panels;
}

/**
 * Opens the sheet for an organizer's command: the HUD named in the command, else the one
 * linked in this channel, else (for update) the one its live panels use. Replies and
 * returns null when it can't.
 */
async function openHud(interaction, { hudFor, botEmail, log }, { panels = [] } = {}) {
  const given = interaction.options.getString('hud');
  const sheet = given ? parseSheetId(given)
    : (await linkedSheet(interaction.channel, interaction.client.user.id).catch(() => null)) ?? panels[0]?.sheet;
  if (given && !sheet) return void await interaction.editReply('That doesn’t look like a Google Sheets link.');
  if (!sheet) {
    return void await interaction.editReply('No HUD is linked to this channel. Run `/special start hud:<link>` once, or pick this channel in `/special setup`.');
  }
  const hud = hudFor(sheet);
  let problems;
  try {
    hud.invalidate?.();
    problems = await hud.check();
  } catch (err) {
    log(`open: can't open ${sheet}: ${err.message}`);
    const status = err.status ?? err.code ?? err.response?.status;
    if (status === 403 || status === 404) return void await interaction.editReply(shareSteps(sheet, botEmail));
    return void await interaction.editReply('I couldn’t reach Google Sheets just now. Try again in a minute.');
  }
  if (problems.length) return void await interaction.editReply(`That sheet isn’t a GM HUD I can use: ${problems.join('; ')}.`);
  const setup = await hud.setup();
  if (!isOrganizer(interaction, setup)) {
    log(`refused: ${interaction.user.tag} tried to use ${sheet}`);
    return void await interaction.editReply('Only this HUD’s House GM or Staff can do that. Ask them to add you to Staff.');
  }
  const { title } = await hud.meta();
  return { sheet, hud, setup, title, given: Boolean(given) };
}

// Google's API can only publish the whole file; only the Sheets dialog narrows it to one tab
const narrow = (sheet) => [
  '**Now limit the publish to Progress.** Until you do, anyone who edits that link can see every tab:',
  `1. Open the HUD: <https://docs.google.com/spreadsheets/d/${sheet}/edit>`,
  '2. Choose **File › Share › Publish to web**, and open **Published content & settings**.',
  '3. Uncheck everything except **Progress**. The link above keeps working.',
].join('\n');

/** Publishes the HUD and pins its Progress link here; returns what to tell the organizer. */
async function publish(interaction, { sheet, hud, title }, log) {
  let link;
  try {
    link = await hud.publish();
  } catch (err) {
    log(`publish: can't publish ${sheet}: ${err.message}`);
    return 'I couldn’t publish the HUD. In the sheet, choose File › Share › Publish to web, publish Progress, and share its link.';
  }
  if (!link) return 'This HUD has no Progress tab, so I didn’t publish it.';
  log(`publish: ${interaction.user.tag} published ${sheet}`);
  const pinned = await pinProgress(interaction.channel, interaction.client.user.id, title, link);
  return `Players can follow along at <${link}>${pinned ? ', pinned here' : ' (posted here, but I couldn’t pin it)'}. It can take a minute or two before the link works.\n${narrow(sheet)}`;
}

/** Takes an organizer-checked HUD off the web and unpins its Progress link; returns what to tell them, '' if quiet. */
async function takeDown(interaction, hud, sheet, log, quiet) {
  try {
    await hud.unpublish();
  } catch (err) {
    log(`unpublish: can't unpublish ${sheet}: ${err.message}`);
    return 'I couldn’t unpublish the HUD; in the sheet, choose File › Share › Publish to web and stop publishing.';
  }
  const unpinned = await unpinProgress(interaction.channel, interaction.client.user.id);
  log(`unpublish: ${interaction.user.tag} unpublished ${sheet}`);
  return unpinned || !quiet ? 'Unpublished the HUD.' : '';
}

/**
 * stop (unless unpublish:False): unpublishes the channel's HUD. Only an explicit unpublish:True
 * reports a missing HUD; a plain stop speaks up only if it unpinned a link.
 */
async function stopPublishing(interaction, { hudFor, log }, panels, explicit) {
  const sheet = (await linkedSheet(interaction.channel, interaction.client.user.id).catch(() => null)) ?? panels[0]?.sheet;
  if (!sheet) return explicit ? 'No HUD is linked here, so I had nothing to unpublish.' : '';
  const hud = hudFor(sheet);
  try {
    if (!isOrganizer(interaction, await hud.setup())) return 'Only the HUD’s House GM or Staff can unpublish it.';
  } catch (err) {
    log(`unpublish: can't open ${sheet}: ${err.message}`);
    return explicit ? 'I couldn’t reach the HUD to unpublish it. Try again in a minute.' : '';
  }
  return takeDown(interaction, hud, sheet, log, !explicit);
}

/** start or update publish:True publishes; update publish:False unpublishes; omitted, nothing. */
async function publishChoice(interaction, open, log) {
  const choice = interaction.options.getBoolean('publish');
  if (choice === true) return `\n${await publish(interaction, open, log)}`;
  if (choice === false) return `\n${await takeDown(interaction, open.hud, open.sheet, log, false)}`;
  return '';
}

/** /special setup, start, update and stop. */
export async function handleCommand(interaction, deps) {
  const { hudFor, log = console.log } = deps;
  const ctx = { ...deps, log };
  const sub = interaction.options.getSubcommand();
  if (sub === 'setup') return startSetup(interaction, deps);
  await interaction.deferReply({ flags: EPHEMERAL });
  const botId = interaction.client.user.id;

  if (sub === 'start') {
    const open = await openHud(interaction, ctx);
    if (!open) return;
    const { sheet, setup: { gms }, title } = open;
    await interaction.channel.send({ content: `## ${title}\nPress a button when your table earns that success.` });
    for (const [i, gm] of gms.entries()) await interaction.channel.send(gmPanel(sheet, i, gm));
    const pinned = open.given ? await linkChannel(interaction.channel, botId, title, sheet) : true;
    log(`start: ${interaction.user.tag} opened ${gms.length} panel(s) for "${title}" (${sheet})`);
    return interaction.editReply(`Posted panels for ${gms.length} GM(s).${pinned ? '' : PIN_HINT}${await publishChoice(interaction, open, log)}`);
  }

  if (sub === 'update') {
    const panels = await livePanels(interaction.channel, botId);
    const open = await openHud(interaction, ctx, { panels });
    if (!open) return;
    const { sheet, setup: { gms } } = open;
    const mine = new Map(panels.filter((p) => p.sheet === sheet).map((p) => [p.name, p]));
    let edited = 0;
    let added = 0;
    for (const [i, gm] of gms.entries()) {
      const panel = mine.get(gm.name);
      mine.delete(gm.name);
      if (panel) { await panel.msg.edit(gmPanel(sheet, i, gm)); edited++; } else { await interaction.channel.send(gmPanel(sheet, i, gm)); added++; }
    }
    for (const { msg, rows, name } of mine.values()) {
      await msg.edit({ content: `~~**${name}**~~ (no longer in the HUD)`, components: disableAll(rows) });
    }
    log(`update: ${interaction.user.tag} ${sheet}: ${edited} updated, ${added} added, ${mine.size} closed`);
    return interaction.editReply(`Updated ${edited} panel(s), added ${added}, closed ${mine.size}.${await publishChoice(interaction, open, log)}`);
  }

  if (sub === 'stop') {
    const panels = await livePanels(interaction.channel, botId);
    const choice = interaction.options.getBoolean('unpublish');
    const unpublished = choice === false ? '' : await stopPublishing(interaction, ctx, panels, choice === true);
    const allowed = new Map();  // sheet -> may this user close its panels?
    let closed = 0;
    let refused = 0;
    for (const { msg, rows, sheet } of panels) {
      if (!allowed.has(sheet)) allowed.set(sheet, isOrganizer(interaction, await hudFor(sheet).setup()));
      if (!allowed.get(sheet)) { refused++; continue; }
      await msg.edit({ components: disableAll(rows) });
      closed++;
    }
    log(`stop: ${interaction.user.tag} closed ${closed} panel(s), refused ${refused}`);
    if (!closed && refused) return interaction.editReply('Only the HUD’s House GM or Staff can close these panels.');
    return interaction.editReply(`${closed ? `Closed ${closed} panel(s).` : 'No open panels in this channel.'}${unpublished ? `\n${unpublished}` : ''}`);
  }

  return interaction.editReply('Unknown command.');
}

/**
 * The item at `index` if its name matches what the panel shows, else the item with that
 * name, so edits to the GM table or Successes after /special start can't misattribute a press.
 */
function byName(items, index, shown, nameOf) {
  if (!shown) return items[index];
  if (items[index] && nameOf(items[index]) === shown) return items[index];
  return items.find((item) => nameOf(item) === shown);
}

/** A press on one of our panel buttons. Returns false for buttons that aren't ours. */
export async function handleButton(interaction, { hudFor, log = console.log }) {
  const id = parseId(interaction.customId);
  if (!id) return false;
  await interaction.deferReply({ flags: EPHEMERAL });

  const hud = hudFor(id.sheet);
  const setup = await hud.setup();
  const gm = byName(setup.gms, id.gm, panelGm(interaction.message?.content), (g) => g.name);
  if (!gm) return interaction.editReply('This panel no longer matches the HUD. Ask an admin to restart it.');
  if (!isGm(interaction, gm) && !isOrganizer(interaction, setup)) {
    log(`refused: ${interaction.user.tag} pressed ${gm.name}'s panel`);
    return interaction.editReply(`This panel is for **${gm.name}**. If that's you, ask an organizer to put your Discord username in the HUD’s GM table.`);
  }

  if (id.kind === 'report') {
    const success = byName(gm.successes, id.success, interaction.component?.label, (n) => n.slice(0, LABEL_MAX));
    if (!success) return interaction.editReply('This button no longer matches the HUD. Ask an admin to restart it.');
    const [stamp] = await hud.report(gm.name, success, interaction.user.username);
    log(`report: ${interaction.user.tag} -> ${gm.name} / ${success}`);
    return interaction.editReply(`Recorded **${success}** for **${gm.name}** (${stamp}).`);
  }

  const removed = await hud.undoLast(gm.name);
  log(`undo: ${interaction.user.tag} -> ${gm.name} / ${removed?.[2] ?? 'nothing'}`);
  return interaction.editReply(removed
    ? `Removed **${removed[2]}** (${removed[0]}) for **${gm.name}**.`
    : `Nothing to undo for **${gm.name}**.`);
}
