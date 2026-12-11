import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Hud } from '../src/hud.js';
import { copyStep, gmStep, handleSetup, hudTitle, parseDate, shortName, startSetup, templateChoices, zoneChoices } from '../src/setup.js';
import { handleCommand } from '../src/handlers.js';
import { NAMED, fakeChannel, fakeInteraction, fakeSheets } from './fakes.js';
import { VERSION } from '../src/version.js';

const ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcd';
const TEMPLATE = { id: 'T'.repeat(44), name: 'SFS 2-00 Moon Busters' };
const quiet = () => {};
const catalog = async () => [TEMPLATE];

const NOW = Date.UTC(2026, 11, 7, 20, 0);
const copyOf = (id, by, minAgo = 1) => ({ id, name: `Copy of ${TEMPLATE.name}`, created: NOW - minAgo * 60_000, by });

function deps(opts, copies = []) {
  const fake = fakeSheets(opts);
  const hud = new Hud(fake.sheets, ID, { drive: fake.drive });
  const recentCopies = async (since) => copies.filter((f) => f.created > since);
  return { ...fake, hud, deps: {
    hudFor: () => hud, catalog, recentCopies, now: () => NOW,
    botEmail: 'bot@example.iam.gserviceaccount.com', log: quiet,
  } };
}

const allIds = (payload) => payload.components.flatMap((r) => r.components.map((c) => c.custom_id));

test('zoneChoices matches loosely and caps at 25', () => {
  assert.ok(zoneChoices('new york').some((c) => c.value === 'America/New_York'));
  assert.equal(zoneChoices('').length, 25);
});

test('setup command validates the zone, then gives the copy link and share steps', async () => {
  const { deps: d } = deps();
  const bad = fakeInteraction({ sub: 'setup', options: { special: TEMPLATE.id, timezone: 'Mars/Olympus' } });
  await handleCommand(bad, d);
  assert.match(bad.replies.at(-1).content, /time zone/);
  const unclear = fakeInteraction({ sub: 'setup', options: { special: TEMPLATE.id, timezone: 'IST' } });
  await handleCommand(unclear, d);
  assert.match(unclear.replies.at(-1).content, /not sure which time zone “IST”/);

  const good = fakeInteraction({ sub: 'setup', options: { special: TEMPLATE.id, timezone: 'America/New_York' } });
  await handleCommand(good, d);
  const reply = good.replies.at(-1);
  assert.match(reply.content, new RegExp(`/d/${TEMPLATE.id}/copy`));
  assert.match(reply.content, /bot@example\.iam\.gserviceaccount\.com/);
  assert.match(reply.content, /times shown in US Eastern \(New York\)/);
  assert.match(allIds(reply)[0], /^su:c:America\/New_York:-:\w+:TTTTTTTT$/);
});

test('setup takes abbreviations and offsets, and no zone at all', async () => {
  const { deps: d } = deps();
  const abbrev = fakeInteraction({ sub: 'setup', options: { special: TEMPLATE.id, timezone: 'PST' } });
  await startSetup(abbrev, d);
  assert.match(allIds(abbrev.replies.at(-1))[0], /:America\/Los_Angeles:/);
  const offset = fakeInteraction({ sub: 'setup', options: { special: TEMPLATE.id, timezone: 'UTC-6' } });
  await startSetup(offset, d);
  assert.match(allIds(offset.replies.at(-1))[0], /:America\/Chicago:/);
  const none = fakeInteraction({ sub: 'setup', options: { special: TEMPLATE.id } });
  await startSetup(none, d);
  assert.doesNotMatch(none.replies.at(-1).content, /times shown/);
  assert.match(allIds(none.replies.at(-1))[0], /^su:c:-:-:/);
});

test('hudTitle drops "Copy of" and an earlier date and House GM', () => {
  assert.equal(hudTitle('Copy of PFS 2-00 — GM HUD', '20261212', 'Diana P'), 'PFS 2-00 — GM HUD — Diana P 20261212');
  assert.equal(hudTitle('PFS 2-00 — GM HUD — Old GM 20261205', '20261212', 'Diana P'), 'PFS 2-00 — GM HUD — Diana P 20261212');
});

test('template names drop the trailing GM HUD', async () => {
  const list = async () => [{ id: 'a', name: 'PFS 2-00 The King in Thorns — GM HUD' }, { id: 'b', name: 'Plain' }];
  assert.deepEqual((await templateChoices('', list)).map((c) => c.name), ['PFS 2-00 The King in Thorns', 'Plain']);
  assert.equal(shortName('SFS 2-00 - GM HUD'), 'SFS 2-00');
});

test('parseDate takes ISO and US dates and rejects impossible ones', () => {
  const now = new Date('2026-12-08T12:00:00Z');
  assert.equal(parseDate('2026-12-12', now), '20261212');
  assert.equal(parseDate('12/12/2026', now), '20261212');
  assert.equal(parseDate('1/9', now), '20260109');
  for (const bad of ['2026-02-30', '13/1', 'Saturday', '']) assert.equal(parseDate(bad, now), null, bad);
});

test('setup carries the session date and rejects a bad one', async () => {
  const { deps: d } = deps();
  const good = fakeInteraction({ sub: 'setup', options: { special: TEMPLATE.id, date: '12/12/2026' } });
  await startSetup(good, d);
  assert.match(allIds(good.replies.at(-1))[0], /^su:c:-:20261212:/);
  const bad = fakeInteraction({ sub: 'setup', options: { special: TEMPLATE.id, date: 'Saturday' } });
  await startSetup(bad, d);
  assert.match(bad.replies.at(-1).content, /YYYY-MM-DD/);
});

test('every setup component ID fits Discord’s 100-character limit', () => {
  const ids = [
    ...allIds(copyStep({ template: TEMPLATE, timeZone: 'America/Argentina/ComodRivadavia', botEmail: null })),
    `su:p:America/Argentina/ComodRivadavia:20261212:${ID}`,
    ...allIds(gmStep(ID, 'HUD', { gms: [], tiers: ['1–2', '3–4', '5–6', '7–8', 'x'], staff: [], houseGm: '' })),
  ];
  assert.ok(ids.every((id) => id.length <= 100), ids.join('\n'));
});

const CONTINUE = `su:c:America/Chicago:20261212:${(NOW / 1000 - 600).toString(36)}:TTTTTTTT`;

test('Continue finds the one fresh copy, renames and initializes it', async () => {
  const { deps: d, state } = deps({}, [copyOf(ID, 'Diana Prince'), { ...copyOf('X'.repeat(44), 'Other'), name: 'Copy of Another Special' }]);
  const press = fakeInteraction({ customId: CONTINUE, who: { username: 'diana', perms: 0n } });
  press.member.displayName = 'Diana P';
  await handleSetup(press, d);
  assert.equal(state.timeZone, 'America/Chicago');
  assert.equal(state.title, 'Test HUD — Diana P 20261212');
  assert.deepEqual(state.named.houseGm.values, ['diana']);
  assert.match(press.replies.at(-1).content, /House GM: diana/);
});

test('Continue offers a choice when several copies turn up, and a paste when none do', async () => {
  const two = deps({}, [copyOf(ID, 'Diana Prince'), copyOf('Y'.repeat(44), 'Bruce W', 3)]).deps;
  const press = fakeInteraction({ customId: CONTINUE });
  await handleSetup(press, two);
  const choice = press.replies.at(-1);
  assert.match(choice.content, /shared by Diana Prince, 1 min ago/);
  assert.deepEqual(allIds(choice), [
    `su:p:America/Chicago:20261212:${ID}`, `su:p:America/Chicago:20261212:${'Y'.repeat(44)}`, 'su:m:America/Chicago:20261212',
  ]);

  const old = deps({}, [copyOf(ID, 'Diana Prince', 30)]).deps;
  const empty = fakeInteraction({ customId: CONTINUE });
  await handleSetup(empty, old);
  assert.match(empty.replies.at(-1).content, /don’t see a new copy/);
  assert.deepEqual(allIds(empty.replies.at(-1)), [CONTINUE, 'su:m:America/Chicago:20261212']);
});

test('picking a found copy sets it up', async () => {
  const { deps: d, state } = deps();
  await handleSetup(fakeInteraction({ customId: `su:p:UTC:-:${ID}`, who: { username: 'diana', perms: 0n } }), d);
  assert.equal(state.timeZone, 'UTC');
  assert.deepEqual(state.named.houseGm.values, ['diana']);
});

test('without a zone or date, setup keeps the sheet’s zone and names the file with today', async () => {
  const { deps: d, state } = deps();
  await handleSetup(fakeInteraction({ customId: `su:p:-:-:${ID}`, who: { username: 'diana', perms: 0n } }), d);
  assert.equal(state.timeZone, 'America/New_York');
  assert.equal(state.title, 'Test HUD — diana 20261207');  // no date given: today in the sheet's zone
  assert.deepEqual(state.named.houseGm.values, ['diana']);
});

test('Paste opens a link modal; submitting it initializes the sheet and shows the GM pickers', async () => {
  const { deps: d, state } = deps();
  const press = fakeInteraction({ customId: 'su:m:America/Chicago:20261212' });
  await handleSetup(press, d);
  assert.equal(press.modals[0].custom_id, 'su:l:America/Chicago:20261212');

  const submit = fakeInteraction({
    customId: press.modals[0].custom_id, fields: { link: `https://docs.google.com/spreadsheets/d/${ID}/edit` },
    who: { username: 'diana', perms: 0n },
  });
  await handleSetup(submit, d);
  assert.equal(state.timeZone, 'America/Chicago');
  assert.deepEqual(state.named.houseGm.values, ['diana']);
  const step = submit.replies.at(-1);
  assert.match(step.content, /House GM: diana/);
  assert.deepEqual(allIds(step), [`su:g:${ID}:0`, `su:g:${ID}:1`, `su:n:${ID}:s`]);
});

test('setup records the bot’s version when the HUD has a runner.version cell', async () => {
  const { deps: d, state } = deps({ named: { ...NAMED, 'runner.version': { height: 1, values: [] } } });
  const submit = fakeInteraction({ customId: 'su:l:UTC:-', fields: { link: ID }, who: { username: 'diana', perms: 0n } });
  await handleSetup(submit, d);
  assert.deepEqual(state.named['runner.version'].values, [VERSION]);
  assert.match(VERSION, /^\d+\.\d+\.\d+$/);
});

test('setup won’t take over a HUD that already has a House GM', async () => {
  const { deps: d, state } = deps();
  state.named.houseGm.values = ['someone else'];
  const submit = fakeInteraction({ customId: 'su:l:UTC:-', fields: { link: ID }, who: { username: 'diana', perms: 0n } });
  await handleSetup(submit, d);
  assert.match(submit.replies.at(-1), /already belongs to \*\*someone else\*\*/);
  assert.equal(state.timeZone, 'America/New_York');
});

test('an unshared copy gets share steps, not an error', async () => {
  const { deps: d } = deps();
  const hud = { invalidate() {}, setupProblems: async () => { throw Object.assign(new Error('no'), { status: 403 }); } };
  const submit = fakeInteraction({ customId: 'su:l:UTC:-', fields: { link: ID } });
  await handleSetup(submit, { ...d, hudFor: () => hud });
  assert.match(submit.replies.at(-1), /Share it with `bot@example\.iam\.gserviceaccount\.com`/);
});

test('picking GMs writes that tier and keeps the pickers filled in', async () => {
  const { deps: d, hud } = deps();
  const pick = fakeInteraction({ customId: `su:g:${ID}:1`, users: ['ann', 'bo'], values: ['111', '222'] });
  await handleSetup(pick, d);
  assert.deepEqual((await hud.setup()).gms.map((g) => [g.name, g.tier]), [['Gm One', '1–2'], ['ann', '3–4'], ['bo', '3–4']]);
  const picker = pick.replies.at(-1).components[1].components[0];
  assert.deepEqual(picker.default_values, [{ id: '111', type: 'user' }, { id: '222', type: 'user' }]);
});

test('non-organizers can’t change a HUD’s setup', async () => {
  const { deps: d, hud } = deps();
  const pick = fakeInteraction({ customId: `su:t:${ID}`, users: ['me'], values: ['1'], who: { username: 'gm one', perms: 0n } });
  await handleSetup(pick, d);
  assert.match(pick.replies.at(-1).content, /Only this HUD’s House GM or Staff/);
  assert.deepEqual((await hud.setup()).staff, ['Staffer']);
});

test('the House GM picker hands the HUD over, keeps the person setting it up on Staff and renames it', async () => {
  const { deps: d, hud, state } = deps();
  state.named.houseGm.values = ['diana'];
  state.title = 'SFS 2-00 Moon Busters — GM HUD — Diana 20261212';
  const diana = { id: 'u9', username: 'diana', perms: 0n };
  const pick = fakeInteraction({ customId: `su:h:${ID}`, users: ['logan'], values: ['id0'], who: diana });
  await handleSetup(pick, d);
  assert.equal(state.title, 'SFS 2-00 Moon Busters — GM HUD — logan 20261212');
  const after = await hud.setup();
  assert.equal(after.houseGm, 'logan');
  assert.deepEqual(after.staff, ['Staffer', 'diana']);
  const step = pick.replies.at(-1);
  assert.match(step.content, /House GM: logan/);
  const pickers = Object.fromEntries(step.components.flatMap((r) => r.components).map((c) => [c.custom_id, c.default_values]));
  assert.deepEqual(pickers[`su:h:${ID}`], [{ id: 'id0', type: 'user' }]);
  assert.deepEqual(pickers[`su:t:${ID}`], [{ id: 'u9', type: 'user' }]);

  // still an organizer, through Staff
  const staff = fakeInteraction({ customId: `su:t:${ID}`, users: ['diana', 'orion'], values: ['u9', '2'], who: diana });
  await handleSetup(staff, d);
  assert.deepEqual((await hud.setup()).staff, ['diana', 'orion']);
});

test('picking yourself as House GM changes nothing', async () => {
  const { deps: d, hud, state } = deps();
  state.named.houseGm.values = ['diana'];
  const pick = fakeInteraction({ customId: `su:h:${ID}`, users: ['diana'], values: ['u9'], who: { id: 'u9', username: 'diana', perms: 0n } });
  await handleSetup(pick, d);
  assert.equal(state.title, 'Test HUD');
  assert.deepEqual((await hud.setup()).staff, ['Staffer']);
});

test('Staff picks, email sharing and Done', async () => {
  const { deps: d, hud, state } = deps();
  await handleSetup(fakeInteraction({ customId: `su:t:${ID}`, users: ['selene', 'orion'], values: ['1', '2'] }), d);
  assert.deepEqual((await hud.setup()).staff, ['selene', 'orion']);

  const share = fakeInteraction({ customId: `su:em:${ID}`, fields: { emails: 'a@example.com, nope\nb@refused.example' } });
  await handleSetup(share, d);
  assert.deepEqual(state.shared, ['a@example.com']);
  assert.match(share.replies.at(-1), /Google refused b@refused\.example/);

  const done = fakeInteraction({ customId: `su:d:${ID}` });
  await handleSetup(done, d);
  assert.match(done.updates.at(-1).content, /\/special start hud:https:\/\/docs\.google\.com\/spreadsheets\/d\//);
  assert.deepEqual(done.updates.at(-1).components, []);
});

test('IDs that aren’t setup IDs are left alone', async () => {
  assert.equal(await handleSetup(fakeInteraction({ customId: 'ss:r:x:0:0' }), deps().deps), false);
});

test('picking the panel channel pins the HUD link there, and Done points at it', async () => {
  const { deps: d } = deps();
  const target = fakeChannel();
  const pick = fakeInteraction({ customId: `su:ch:${ID}`, values: ['c1'] });
  pick.channels = new Map([['c1', target]]);
  pick.channels.first = () => target;
  await handleSetup(pick, d);
  assert.match(target.pinned[0].content, new RegExp(`GM HUD for this channel.*${ID}`));
  const step = pick.replies.at(-1);
  const picker = step.components.flatMap((r) => r.components).find((c) => c.custom_id === `su:ch:${ID}`);
  assert.deepEqual(picker.default_values, [{ id: 'c1', type: 'channel' }]);

  const done = fakeInteraction({ customId: `su:d:${ID}` });
  done.message = { components: step.components };
  await handleSetup(done, d);
  assert.match(done.updates.at(-1).content, /run `\/special start` in <#c1>/);
});

test('picked GMs are stored by server display name, with their username alongside', async () => {
  const config = [['GM', 'Tier', 'Username', 'Successes'], ['', '', '', 'Alpha']];
  const gmRange = { sheetId: 200, startRowIndex: 0, endRowIndex: 6, startColumnIndex: 0, endColumnIndex: 3 };
  const { deps: d, hud } = deps({ config, gmRange, gmColumns: ['GM', 'Tier', 'Username'] });
  const pick = fakeInteraction({ customId: `su:g:${ID}:0`, users: ['moon_goddess'], values: ['111'] });
  pick.members = new Map([['id0', { displayName: 'Diana P' }]]);
  await handleSetup(pick, d);
  assert.deepEqual((await hud.setup()).gms.map((g) => [g.name, g.tier, g.username]), [['Diana P', '1–2', 'moon_goddess']]);
});
