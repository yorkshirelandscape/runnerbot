// /special setup. State rides in component IDs or the sheet; see README: Setting up a HUD.

import { isOrganizer } from './access.js';
import { parseSheetId } from './hud.js';
import { linkChannel } from './channel.js';
import { resolveZone, zoneChoices, zoneLabel } from './zones.js';
import { VERSION } from './version.js';

export { zoneChoices };

const EPHEMERAL = 64;
const PREFIX = 'su';
const TIERS_PER_PAGE = 4;
const MAX_PICKS = 25;
const GUILD_TEXT = 0;
const PIN_HINT = 'I couldn’t pin it, so give the link to `/special start` the first time (or grant me **Pin Messages**).';
const COPY_SLACK_MS = 2 * 60_000;
const MAX_CANDIDATES = 4;

const sheetUrl = (id) => `https://docs.google.com/spreadsheets/d/${id}/edit`;
const NONE = '-';  // in IDs: no time zone (keep the sheet's) or no date (use today's)
const pad = (n) => String(n).padStart(2, '0');

/** YYYY-MM-DD, M/D/YYYY or M/D (year from `now`) → "YYYYMMDD"; null if invalid. */
export function parseDate(text, now = new Date()) {
  const t = String(text ?? '').trim();
  const iso = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  const us = t.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/);
  const [y, m, d] = iso ? [iso[1], iso[2], iso[3]].map(Number)
    : us ? [Number(us[3] ?? now.getFullYear()), Number(us[1]), Number(us[2])] : [];
  if (!y) return null;
  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return null;
  return `${y}${pad(m)}${pad(d)}`;
}

/** Today as "YYYYMMDD" in a time zone. */
const today = (timeZone, now) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
  .format(now).replace(/-/g, '');

/** "Copy of X", or an earlier setup's "X — House GM YYYYMMDD" → "X — houseGm YYYYMMDD". */
export function hudTitle(current, date, houseGm) {
  const base = String(current ?? '').replace(/^Copy of /i, '').replace(/ — [^—]+ \d{8}$/, '');
  return `${base} — ${houseGm} ${date}`;
}

const displayName = (interaction) =>
  interaction.member?.displayName ?? interaction.member?.nick ?? interaction.user.globalName ?? interaction.user.username;

/** A template's name without the " — GM HUD" every template ends with. */
export const shortName = (name) => String(name ?? '').replace(/\s*[-–—]\s*GM HUD$/i, '');

/** Templates from the catalog folder, as autocomplete choices. */
export async function templateChoices(typed, catalog) {
  const q = String(typed ?? '').toLowerCase();
  return (await catalog()).filter((t) => shortName(t.name).toLowerCase().includes(q)).slice(0, 25)
    .map((t) => ({ name: shortName(t.name).slice(0, 100), value: t.id }));
}

export const isSetupId = (customId) => String(customId ?? '').startsWith(`${PREFIX}:`);

const button = (label, custom_id, style = 1) => ({ type: 2, style, label, custom_id });
const row = (...components) => ({ type: 1, components });

/** Steps 1–3: copy link, share steps, Continue. */
export function copyStep({ template, timeZone, date, botEmail, now = Date.now() }) {
  const address = botEmail ? `\`${botEmail}\`` : 'the bot’s service account (ask an admin for the address)';
  return {
    content: [
      `**Setting up ${shortName(template.name)}**${timeZone ? ` · times shown in ${zoneLabel(timeZone)}` : ''}`,
      `1. Make your own copy: <https://docs.google.com/spreadsheets/d/${template.id}/copy>. You'll own it; save it wherever you like.`,
      `2. In your copy, click **Share**, add ${address} as **Editor**, untick **Notify people**, and click **Share**.`,
      '3. Press **Continue**, and I’ll find your copy.',
    ].join('\n'),
    components: [row(button('Continue', continueId(template, timeZone, date, now)))],
  };
}

// Continue carries when the copy step was shown and a template ID prefix, to find copies made since
const TEMPLATE_PREFIX = 8;
const continueId = (template, zone, date, now) =>
  `${PREFIX}:c:${zone || NONE}:${date || NONE}:${Math.floor(now / 1000).toString(36)}:${template.id.slice(0, TEMPLATE_PREFIX)}`;
const sinceOf = (packed, now) => (packed ? parseInt(packed, 36) * 1000 : now - 60 * 60_000) - COPY_SLACK_MS;

const ago = (ms) => {
  const min = Math.max(0, Math.round(ms / 60_000));
  return min < 1 ? 'just now' : `${min} min ago`;
};

function linkModal(customId) {
  return {
    title:      'Your copy of the HUD',
    custom_id:  customId,
    components: [row({ type: 4, custom_id: 'link', label: 'Link to your copy', style: 1, required: true })],
  };
}

function emailModal(sheet) {
  return {
    title:      'Share the HUD',
    custom_id:  `${PREFIX}:em:${sheet}`,
    components: [row({
      type: 4, custom_id: 'emails', label: 'Email addresses, one per line or comma-separated', style: 2, required: true,
    })],
  };
}

function summary(title, setup) {
  const byTier = (setup.tiers.length ? setup.tiers : [...new Set(setup.gms.map((g) => g.tier))])
    .map((t) => `Tier ${t}: ${setup.gms.filter((g) => g.tier === t).map((g) => g.name).join(', ') || '—'}`);
  return [
    `**${title}**`,
    `House GM: ${setup.houseGm || '—'}`,
    ...byTier,
    `Staff: ${setup.staff.join(', ') || '—'}`,
  ].join('\n');
}

/** GM pickers for one page of tiers, then Next. */
export function gmStep(sheet, title, setup, page = 0) {
  const tiers = setup.tiers.slice(page * TIERS_PER_PAGE, (page + 1) * TIERS_PER_PAGE);
  const last = (page + 1) * TIERS_PER_PAGE >= setup.tiers.length;
  return {
    content:    `${summary(title, setup)}\n\nPick each tier’s GMs.`,
    components: [
      ...tiers.map((tier, k) => row({
        type: 5, custom_id: `${PREFIX}:g:${sheet}:${page * TIERS_PER_PAGE + k}`,
        placeholder: `Tier ${tier} GMs`, min_values: 0, max_values: MAX_PICKS,
      })),
      row(button(last ? 'Next: Staff and sharing' : 'Next tiers', `${PREFIX}:n:${sheet}:${last ? 's' : page + 1}`)),
    ],
  };
}

export function staffStep(sheet, title, setup) {
  return {
    content:    `${summary(title, setup)}\n\nIf you’re setting this up for someone else, pick them as House GM. Pick Staff (they can start and stop panels and press any GM’s buttons) and the channel for GM panels.`,
    components: [
      row({ type: 5, custom_id: `${PREFIX}:h:${sheet}`, placeholder: 'House GM, if not you', min_values: 1, max_values: 1 }),
      row({ type: 5, custom_id: `${PREFIX}:t:${sheet}`, placeholder: 'Staff', min_values: 0, max_values: MAX_PICKS }),
      row({ type: 8, custom_id: `${PREFIX}:ch:${sheet}`, placeholder: 'Channel for GM panels', channel_types: [GUILD_TEXT], min_values: 1, max_values: 1 }),
      row(button('Share by email…', `${PREFIX}:e:${sheet}`, 2), button('Done', `${PREFIX}:d:${sheet}`, 3)),
    ],
  };
}

const status = (err) => err.status ?? err.code ?? err.response?.status;

/** /special setup special:<template> [timezone:<zone>] [date:<session date>]; the date only names the file. */
export async function startSetup(interaction, { catalog, botEmail }) {
  const opts = interaction.options;
  const reply = (content) => interaction.reply({ content, flags: EPHEMERAL });
  const template = (await catalog()).find((t) => t.id === opts.getString('special'));
  if (!template) return reply('Pick a special from the list.');
  const typed = opts.getString('timezone');
  const timeZone = typed ? resolveZone(typed) : null;
  if (typed && !timeZone) return reply(`I’m not sure which time zone “${typed}” means. Pick one from the list as you type.`);
  const dateText = opts.getString('date');
  const date = dateText ? parseDate(dateText) : null;
  if (dateText && !date) return reply('Give the date as YYYY-MM-DD or M/D/YYYY, like 2026-12-12 or 12/12/2026.');
  return interaction.reply({ ...copyStep({ template, timeZone, date, botEmail }), flags: EPHEMERAL });
}

/** Fresh copies of a template, shared with the bot, that nobody has set up yet. */
async function findCopies(since, template, { recentCopies, hudFor }) {
  const found = [];
  for (const f of await recentCopies(since)) {
    if (template && !f.name.includes(template.name)) continue;
    try {
      if (!(await hudFor(f.id).setup()).houseGm) found.push(f);
    } catch { /* not a HUD, or no longer reachable */ }
  }
  return found;
}

/** Initializes a copy for this House GM and shows the GM pickers; the link step's checks first. */
async function adopt(interaction, sheet, zone, date, { hudFor, botEmail, log, now }) {
  const hud = hudFor(sheet);
  let problems;
  try {
    hud.invalidate();
    problems = await hud.setupProblems();
  } catch (err) {
    log(`setup: can't open ${sheet}: ${err.message}`);
    if ([403, 404].includes(status(err))) {
      const who = botEmail ? `\`${botEmail}\`` : 'the bot';
      return interaction.editReply(`I can’t open that sheet yet. Share it with ${who} as **Editor**, then press **Continue** again.`);
    }
    return interaction.editReply('I couldn’t reach Google Sheets just now. Press **Continue** to try again in a minute.');
  }
  if (problems.length) return interaction.editReply(`That sheet isn’t a HUD template I can set up: ${problems.join('; ')}.`);
  const before = await hud.setup();
  if (before.houseGm && !isOrganizer(interaction, before)) {
    return interaction.editReply(`That HUD already belongs to **${before.houseGm}**. Make a fresh copy of the template instead.`);
  }
  const meta = await hud.meta();
  const timeZone = zone === NONE ? null : zone;
  const day = date && date !== NONE ? date : today(timeZone ?? meta.timeZone, new Date(now()));
  const title = hudTitle(meta.title, day, displayName(interaction));
  await hud.initialize({ title, timeZone, houseGm: interaction.user.username, runnerVersion: VERSION });
  log(`setup: ${interaction.user.tag} set up "${title}" (${sheet})`);
  return interaction.editReply(gmStep(sheet, title, await hud.setup()));
}

/** Our buttons, user pickers and modals. Returns false for IDs that aren't ours. */
export async function handleSetup(interaction, deps) {
  const { hudFor, botEmail, recentCopies, catalog, log = console.log, now = Date.now } = deps;
  const [prefix, kind, a, b, c, d] = String(interaction.customId).split(':');
  if (prefix !== PREFIX) return false;
  const ctx = { hudFor, botEmail, log, now };

  // Continue: look for a copy shared with the bot since the copy step; paste a link if that fails
  if (kind === 'c') {
    await interaction.deferReply({ flags: EPHEMERAL });
    const paste = button('Paste its link instead', `${PREFIX}:m:${a}:${b}`, 2);
    let found = [];
    try {
      const template = d && catalog ? (await catalog()).find((t) => t.id.startsWith(d)) : null;
      found = recentCopies ? await findCopies(sinceOf(c, now()), template, { recentCopies, hudFor }) : [];
    } catch (err) {
      log(`setup: can't search Drive: ${err.message}`);
    }
    if (found.length === 1) return adopt(interaction, found[0].id, a, b, ctx);
    if (!found.length) {
      const who = botEmail ? `\`${botEmail}\`` : 'the bot';
      return interaction.editReply({
        content:    `I don’t see a new copy shared with me yet. Check that you shared it with ${who} as **Editor**; it can take a moment to reach me.`,
        components: [row(button('Try again', interaction.customId), paste)],
      });
    }
    const shown = found.slice(0, MAX_CANDIDATES);
    return interaction.editReply({
      content:    ['Which one is yours?', ...shown.map((f, i) => `${i + 1}. **${f.name}**, shared by ${f.by}, ${ago(now() - f.created)}`)].join('\n'),
      components: [row(...shown.map((f, i) => button(`${i + 1}. ${f.by}`.slice(0, 80), `${PREFIX}:p:${a}:${b}:${f.id}`)), paste)],
    });
  }

  // A modal must be the immediate response
  if (kind === 'm') return interaction.showModal(linkModal(`${PREFIX}:l:${a}:${b}`));

  if (kind === 'p') {
    await interaction.deferReply({ flags: EPHEMERAL });
    return adopt(interaction, c, a, b, ctx);
  }

  if (kind === 'l') {
    await interaction.deferReply({ flags: EPHEMERAL });
    const sheet = parseSheetId(interaction.fields.getTextInputValue('link'));
    if (!sheet) return interaction.editReply('That doesn’t look like a Google Sheets link. Press **Continue** to try again.');
    return adopt(interaction, sheet, a, b, ctx);
  }

  // Everything below acts on a set-up sheet, for its organizers only
  const sheet = a;
  const hud = hudFor(sheet);
  const setup = await hud.setup();
  if (!isOrganizer(interaction, setup)) {
    return interaction.reply({ content: 'Only this HUD’s House GM or Staff can change its setup.', flags: EPHEMERAL });
  }
  const { title } = await hud.meta();
  const picked = () => [...interaction.users.entries()].map(([id, u]) => {
    const m = interaction.members?.get(id);
    return { username: u.username, name: m?.displayName ?? m?.nick ?? u.globalName ?? u.username };
  });

  if (kind === 'g') {
    const tier = setup.tiers[Number(b)];
    if (!tier) return interaction.reply({ content: 'That tier is no longer in the HUD.', flags: EPHEMERAL });
    await interaction.deferUpdate();
    try {
      await hud.setTierGms(tier, picked());
    } catch (err) {
      if (!(err instanceof RangeError)) throw err;
      return interaction.followUp({ content: `Not saved: ${err.message}.`, flags: EPHEMERAL });
    }
    const page = Math.floor(Number(b) / TIERS_PER_PAGE);
    return interaction.editReply(withPicks(gmStep(sheet, title, await hud.setup(), page), interaction));
  }

  if (kind === 'n') {
    return interaction.update(b === 's' ? staffStep(sheet, title, setup) : gmStep(sheet, title, setup, Number(b)));
  }

  // House GM: hand the HUD over, keeping whoever is setting it up on Staff so they can finish
  if (kind === 'h') {
    const [house] = picked();
    await interaction.deferUpdate();
    const me = interaction.user.username;
    let staffed = setup.staff.includes(me);
    if (house.username !== setup.houseGm) {
      const date = String(title).match(/(\d{8})$/)?.[1] ?? today((await hud.meta()).timeZone, new Date(now()));
      await hud.setHouseGm(house.username, hudTitle(title, date, house.name));
      if (house.username !== me && !staffed) {
        try {
          await hud.setStaff([...setup.staff, me]);
          staffed = true;
        } catch (err) {
          if (!(err instanceof RangeError)) throw err;
          await interaction.followUp({ content: 'Staff is full, so I couldn’t add you to it.', flags: EPHEMERAL });
        }
      }
      log(`setup: ${interaction.user.tag} made ${house.username} House GM of ${sheet}`);
    }
    const payload = withPicks(staffStep(sheet, (await hud.meta()).title, await hud.setup()), interaction);
    const staffPicker = payload.components.flatMap((r) => r.components).find((c) => c.custom_id === `${PREFIX}:t:${sheet}`);
    const chosen = staffPicker.default_values ?? [];
    if (house.username !== me && staffed && !chosen.some((v) => v.id === interaction.user.id)) {
      staffPicker.default_values = [...chosen, { id: interaction.user.id, type: 'user' }];
    }
    return interaction.editReply(payload);
  }

  if (kind === 't') {
    await interaction.deferUpdate();
    try {
      await hud.setStaff(picked().map((p) => p.username));
    } catch (err) {
      if (!(err instanceof RangeError)) throw err;
      return interaction.followUp({ content: `Not saved: ${err.message}.`, flags: EPHEMERAL });
    }
    return interaction.editReply(withPicks(staffStep(sheet, title, await hud.setup()), interaction));
  }

  if (kind === 'ch') {
    await interaction.deferUpdate();
    const channel = interaction.channels.first();
    const pinned = await linkChannel(channel, interaction.client.user.id, title, sheet);
    log(`setup: ${interaction.user.tag} linked ${sheet} to #${channel.name}`);
    if (!pinned) await interaction.followUp({ content: `Posted the HUD link in <#${channel.id}>. ${PIN_HINT}`, flags: EPHEMERAL });
    return interaction.editReply(withPicks(staffStep(sheet, title, setup), interaction));
  }

  if (kind === 'e') return interaction.showModal(emailModal(sheet));

  if (kind === 'em') {
    await interaction.deferReply({ flags: EPHEMERAL });
    const emails = interaction.fields.getTextInputValue('emails').split(/[\s,;]+/).filter((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));
    if (!emails.length) return interaction.editReply('I didn’t find any email addresses in that.');
    const failed = await hud.share(emails);
    log(`setup: ${interaction.user.tag} shared ${sheet} with ${emails.length - failed.length} address(es)`);
    const ok = emails.filter((e) => !failed.includes(e));
    return interaction.editReply([
      ok.length ? `Shared as Editor with ${ok.join(', ')}.` : '',
      failed.length ? `Google refused ${failed.join(', ')}; share with them from the sheet instead.` : '',
    ].filter(Boolean).join('\n'));
  }

  if (kind === 'd') {
    const channel = picks(interaction.message).get(`${PREFIX}:ch:${sheet}`)?.[0]?.id;
    const how = channel ? `run \`/special start\` in <#${channel}>` : `run \`/special start hud:${sheetUrl(sheet)}\` in the channel for GM panels`;
    return interaction.update({ content: `${summary(title, setup)}\n\nAll set. At game time, ${how}.`, components: [] });
  }

  return false;
}

/** Keeps every picker showing what was chosen, since a rebuilt message would reset them. */
function withPicks(payload, interaction) {
  const previous = picks(interaction.message);
  const type = interaction.customId.startsWith(`${PREFIX}:ch:`) ? 'channel' : 'user';
  previous.set(interaction.customId, interaction.values.map((id) => ({ id, type })));
  for (const r of payload.components) {
    for (const c of r.components) {
      if (previous.has(c.custom_id)) c.default_values = previous.get(c.custom_id);
    }
  }
  return payload;
}

/** Each picker's current choices in a message, by custom ID. */
function picks(message) {
  const found = new Map();
  for (const r of message?.components ?? []) {
    for (const c of (r.toJSON?.() ?? r).components ?? []) {
      if (c.default_values) found.set(c.custom_id, c.default_values);
    }
  }
  return found;
}
