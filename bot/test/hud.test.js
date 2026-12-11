import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Hud, formatTimestamp, parseSheetId, readSetup } from '../src/hud.js';
import { CONFIG_ROWS, PUBLISHED, fakeSheets } from './fakes.js';

const ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcd';

test('parseSheetId accepts links and bare IDs', () => {
  assert.equal(parseSheetId(`https://docs.google.com/spreadsheets/d/${ID}/edit#gid=0`), ID);
  assert.equal(parseSheetId(`  ${ID} `), ID);
  assert.equal(parseSheetId('not a sheet'), null);
  assert.equal(parseSheetId(undefined), null);
});

test('readSetup gives every GM the Successes column, deduplicated in order', () => {
  const { gms } = readSetup(CONFIG_ROWS);
  assert.deepEqual(gms, [
    { name: 'Gm One', tier: '1–2', username: '', successes: ['Alpha', 'Beta', 'Gamma'] },
    { name: 'Gm Two', tier: '3–4', username: '', successes: ['Alpha', 'Beta', 'Gamma'] },
  ]);
});

test('readSetup finds the Successes column in a different row from the GM table', () => {
  assert.deepEqual(readSetup([['Successes', '', ''], ['Alpha', 'GM', 'Tier'], ['Beta', 'Gm One', '5–6']]).gms,
    [{ name: 'Gm One', tier: '5–6', username: '', successes: ['Alpha', 'Beta'] }]);
  assert.equal(readSetup([['GM', 'Tier', 'Username'], ['Diana P', '1–2', 'moon_goddess']]).gms[0].username, 'moon_goddess');
});

test('readSetup without a GM table yields no GMs', () => {
  assert.deepEqual(readSetup([['a', 'b'], ['c', 'd']]), { gms: [] });
});

test('formatTimestamp matches Google Forms in the sheet zone', () => {
  assert.equal(formatTimestamp(new Date('2026-12-05T17:04:09Z'), 'America/New_York'), '12/5/2026 12:04:09');
  assert.equal(formatTimestamp(new Date('2026-12-06T04:00:00Z'), 'America/New_York'), '12/5/2026 23:00:00');
});

test('report adds the presser only when Responses has a Pressed by column', async () => {
  const { sheets, state } = fakeSheets({ pressedBy: true });
  await new Hud(sheets, ID, { now: () => new Date('2026-12-05T17:04:09Z') }).report('Gm One', 'Beta', 'moon_goddess');
  assert.deepEqual(state.responses.at(-1), ['12/5/2026 12:04:09', 'Gm One', 'Beta', 'moon_goddess']);
  assert.equal(state.calls.find(([k]) => k === 'values.append')[1].range, 'Responses!A:D');
});

test('report appends Timestamp, GM, success', async () => {
  const { sheets, state } = fakeSheets();
  const hud = new Hud(sheets, ID, { now: () => new Date('2026-12-05T17:04:09Z') });
  await hud.report('Gm One', 'Beta');
  assert.deepEqual(state.responses.at(-1), ['12/5/2026 12:04:09', 'Gm One', 'Beta']);
  const append = state.calls.find(([k]) => k === 'values.append')[1];
  assert.equal(append.range, 'Responses!A:C');
  assert.equal(append.valueInputOption, 'USER_ENTERED');
});

test('report fills the table’s blank rows before appending, like a fresh template', async () => {
  const header = ['Timestamp', 'GM', 'Which success?', 'Pressed by'];
  const { sheets, state } = fakeSheets({ pressedBy: true, responses: [header, [], [], []], responsesRows: 4 });
  const hud = new Hud(sheets, ID);
  await Promise.all([hud.report('Gm One', 'Alpha', 'a'), hud.report('Gm Two', 'Beta', 'b')]);
  assert.deepEqual(state.responses.map((r) => r[1]), ['GM', 'Gm One', 'Gm Two', undefined]);
  assert.ok(!state.calls.some(([k]) => k === 'values.append'));
  const full = fakeSheets({ responses: [['Timestamp', 'GM', 'Which success?'], ['t1', 'Gm One', 'Alpha']], responsesRows: 2 });
  await new Hud(full.sheets, ID).report('Gm Two', 'Beta');
  assert.equal(full.state.responses.length, 3);
  assert.ok(full.state.calls.some(([k]) => k === 'values.append'));
});

test('meta asks Sheets for table column names, so Username and Pressed by are seen', async () => {
  const { sheets } = fakeSheets({ pressedBy: true, gmColumns: ['GM', 'Tier', 'Username'] });
  const meta = await new Hud(sheets, ID).meta();
  assert.equal(meta.pressedBy, true);
  assert.equal(meta.gmTable.username, true);
});

test('undoLast removes only that GM’s latest row', async () => {
  const { sheets, state } = fakeSheets({ responses: [
    ['Timestamp', 'GM', 'Which success?'],
    ['t1', 'Gm One', 'Alpha'],
    ['t2', 'Gm Two', 'Alpha'],
    ['t3', 'Gm One', 'Beta'],
    ['t4', 'Gm Two', 'Beta'],
  ] });
  const hud = new Hud(sheets, ID);
  assert.deepEqual(await hud.undoLast('Gm One'), ['t3', 'Gm One', 'Beta']);
  assert.deepEqual(state.responses.map((r) => r[0]), ['Timestamp', 't1', 't2', 't4']);
  const del = state.calls.find(([k]) => k === 'batchUpdate')[1].requestBody.requests[0].deleteDimension.range;
  assert.equal(del.sheetId, 101);
});

test('undoLast with nothing to undo changes nothing', async () => {
  const { sheets, state } = fakeSheets();
  assert.equal(await new Hud(sheets, ID).undoLast('Gm One'), null);
  assert.ok(!state.calls.some(([k]) => k === 'batchUpdate'));
});

test('check reports missing tabs and empty GM tables', async () => {
  assert.deepEqual(await new Hud(fakeSheets().sheets, ID).check(), []);
  assert.deepEqual(await new Hud(fakeSheets({ tabs: ['Config'] }).sheets, ID).check(), ['no Responses tab']);
  assert.deepEqual(await new Hud(fakeSheets({ config: [] }).sheets, ID).check(), ['no GMs in the Config GM table']);
});

test('setup is cached for a minute', async () => {
  const { sheets, state } = fakeSheets();
  let t = 0;
  const hud = new Hud(sheets, ID, { now: () => t });
  await hud.setup(); t = 59_000; await hud.setup();
  assert.equal(state.calls.filter(([k]) => k === 'values.batchGet').length, 1);
  t = 61_000; await hud.setup();
  assert.equal(state.calls.filter(([k]) => k === 'values.batchGet').length, 2);
});

test('setup reads the House GM, Staff and tiers from named ranges, skipping missing ones', async () => {
  const s = await new Hud(fakeSheets().sheets, ID).setup();
  assert.deepEqual([s.houseGm, s.staff, s.tiers], ['', ['Staffer'], ['1–2', '3–4']]);
  const bare = await new Hud(fakeSheets({ named: {} }).sheets, ID).setup();
  assert.deepEqual([bare.houseGm, bare.staff, bare.tiers, bare.gms.length], ['', [], [], 2]);
});

test('setup and initialize use the namespaced range names, preferring them over the old ones', async () => {
  const named = {
    'config.houseGm': { height: 1, values: ['diana'] },
    'config.staff':   { height: 2, values: ['New Staffer'] },
    'scenario.tiers': { height: 1, values: ['1-2, 3-4'] },
    staff:            { height: 2, values: ['Old Staffer'] },
  };
  const { sheets, state } = fakeSheets({ named });
  const hud = new Hud(sheets, ID);
  const s = await hud.setup();
  assert.deepEqual([s.houseGm, s.staff, s.tiers], ['diana', ['New Staffer'], ['1–2', '3–4']]);
  assert.deepEqual(await hud.setupProblems(), []);
  await hud.initialize({ houseGm: 'artemis' });
  await hud.setStaff(['A', 'B']);
  assert.deepEqual([state.named['config.houseGm'].values, state.named['config.staff'].values, state.named.staff.values],
    [['artemis'], ['A', 'B'], ['Old Staffer']]);
});

test('initialize sets title, zone and House GM, clears GMs and Staff, and writes no start time', async () => {
  const { sheets, state } = fakeSheets();
  const hud = new Hud(sheets, ID);
  await hud.initialize({ title: 'HUD (diana)', timeZone: 'America/Chicago', houseGm: 'diana' });
  assert.deepEqual([state.title, state.timeZone], ['HUD (diana)', 'America/Chicago']);
  assert.deepEqual([state.named.sessionStart.values, state.named.eventStart.values], [[], []]);
  const s = await hud.setup();
  assert.deepEqual([s.houseGm, s.staff, s.gms], ['diana', [], []]);
});

test('initialize leaves the sheet’s time zone alone when none is given', async () => {
  const { sheets, state } = fakeSheets();
  await new Hud(sheets, ID).initialize({ title: 'HUD (diana)', houseGm: 'diana' });
  assert.equal(state.timeZone, 'America/New_York');
  assert.deepEqual(state.calls.find(([k]) => k === 'batchUpdate')[1].requestBody.requests[0].updateSpreadsheetProperties.fields, 'title');
});

test('setTierGms replaces one tier and orders rows by tier', async () => {
  const { sheets } = fakeSheets();
  const hud = new Hud(sheets, ID);
  await hud.setTierGms('1–2', [{ name: 'A', username: 'a' }, { name: 'B', username: 'b' }]);
  assert.deepEqual((await hud.setup()).gms.map((g) => [g.name, g.tier]), [['A', '1–2'], ['B', '1–2'], ['Gm Two', '3–4']]);
  const four = ['C', 'D', 'E', 'F'].map((n) => ({ name: n, username: n.toLowerCase() }));
  await assert.rejects(hud.setTierGms('3–4', four), RangeError);
});

test('setTierGms fills the Username column when the GM table has one', async () => {
  const config = [['GM', 'Tier', 'Username', 'Successes'], ['Old', '3–4', 'old', 'Alpha']];
  const gmRange = { sheetId: 200, startRowIndex: 0, endRowIndex: 4, startColumnIndex: 0, endColumnIndex: 3 };
  const { sheets } = fakeSheets({ config, gmRange, gmColumns: ['GM', 'Tier', 'Username'] });
  const hud = new Hud(sheets, ID);
  await hud.setTierGms('1–2', [{ name: 'Diana P', username: 'moon_goddess' }]);
  assert.deepEqual((await hud.setup()).gms.map((g) => [g.name, g.tier, g.username]),
    [['Diana P', '1–2', 'moon_goddess'], ['Old', '3–4', 'old']]);
});

test('setupProblems names missing ranges and the GM table', async () => {
  assert.deepEqual(await new Hud(fakeSheets().sheets, ID).setupProblems(), []);
  const bad = await new Hud(fakeSheets({ named: {}, gmTable: false }).sheets, ID).setupProblems();
  assert.match(bad[0], /config\.houseGm, config\.staff, scenario\.tiers$/);
  assert.equal(bad[1], 'no GmSetup table');
});

test('share reports the addresses Google refused', async () => {
  const { sheets, drive, state } = fakeSheets();
  const failed = await new Hud(sheets, ID, { drive }).share(['a@example.com', 'b@refused.example']);
  assert.deepEqual([state.shared, failed], [['a@example.com'], ['b@refused.example']]);
});

test('publish reads the published link back when the update doesn’t return it', async () => {
  const fake = fakeSheets({ tabs: ['Config', 'Responses', 'Progress'] });
  fake.state.linkOnGet = true;
  const hud = new Hud(fake.sheets, 'sheet-id', { drive: fake.drive });
  assert.equal(await hud.publish(), `${PUBLISHED}?gid=102&single=true&widget=true&headers=false`);
});
