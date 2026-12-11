import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleButton, handleCommand, shareSteps } from '../src/handlers.js';
import { Hud } from '../src/hud.js';
import { disableAll, gmPanel, panelGm, parseId, reportId, undoId } from '../src/panels.js';
import { PUBLISHED, fakeChannel, fakeInteraction, fakeSheets } from './fakes.js';

const ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcd';
const quiet = () => {};

function setup(opts) {
  const fake = fakeSheets(opts);
  const hud = new Hud(fake.sheets, ID, { now: () => new Date('2026-12-05T17:04:09Z'), drive: fake.drive });
  return { ...fake, deps: { hudFor: () => hud, log: quiet } };
}

test('button IDs round-trip and stay under Discord’s 100-character limit', () => {
  assert.deepEqual(parseId(reportId(ID, 3, 9)), { kind: 'report', sheet: ID, gm: 3, success: 9 });
  assert.deepEqual(parseId(undoId(ID, 3)), { kind: 'undo', sheet: ID, gm: 3 });
  assert.ok(reportId(ID, 99, 99).length <= 100);
  assert.equal(parseId('other:thing'), null);
});

test('gmPanel lays out ten successes in rows of five plus Undo', () => {
  const gm = { name: 'Gm One', tier: '1–2', successes: Array.from({ length: 10 }, (_, i) => `S${i}`) };
  const panel = gmPanel(ID, 0, gm);
  assert.equal(panel.content, '**Gm One** · Tier 1–2');
  assert.deepEqual(panel.components.map((r) => r.components.length), [5, 5, 1]);
  assert.ok(disableAll(panel.components).every((r) => r.components.every((c) => c.disabled)));
});

test('start posts a header and one panel per GM', async () => {
  const { deps } = setup();
  const i = fakeInteraction({ sub: 'start', hud: `https://docs.google.com/spreadsheets/d/${ID}/edit` });
  await handleCommand(i, deps);
  assert.equal(i.sent.length, 4);
  assert.match(i.sent[0].content, /Test HUD/);
  assert.equal(i.sent[2].content, '**Gm Two** · Tier 3–4');
  assert.match(i.sent[3].content, /GM HUD for this channel/);
  assert.equal(i.channel.pinned.length, 1);
  assert.equal(i.replies.at(-1), 'Posted panels for 2 GM(s).');
});

test('plain start uses the HUD pinned in the channel, and says so when there is none', async () => {
  const { deps } = setup();
  const first = fakeInteraction({ sub: 'start', hud: ID });
  await handleCommand(first, deps);
  const again = fakeInteraction({ sub: 'start' });
  again.channel = first.channel;
  await handleCommand(again, deps);
  assert.equal(again.replies.at(-1), 'Posted panels for 2 GM(s).');
  assert.equal(first.channel.pinned.length, 1);

  const fresh = fakeInteraction({ sub: 'start' });
  await handleCommand(fresh, deps);
  assert.match(fresh.replies.at(-1), /No HUD is linked to this channel/);
});

test('start says how to cope when the bot can’t pin', async () => {
  const { deps } = setup();
  const i = fakeInteraction({ sub: 'start', hud: ID });
  i.channel = fakeChannel(i.sent, { canPin: false });
  await handleCommand(i, deps);
  assert.match(i.replies.at(-1), /couldn’t pin/);
});

test('update edits kept panels, adds new GMs and closes removed ones', async () => {
  const fake = setup();
  const i = fakeInteraction({ sub: 'start', hud: ID });
  await handleCommand(i, fake.deps);
  // Gm Three replaces Gm One; Gm Two stays
  fake.state.config[1][5] = 'Gm Three';
  const u = fakeInteraction({ sub: 'update' });
  u.channel = i.channel;
  await handleCommand(u, fake.deps);
  assert.equal(u.replies.at(-1), 'Updated 1 panel(s), added 1, closed 1.');
  const panels = i.channel.history.filter((m) => /^(~~)?\*\*Gm/.test(m.content));
  const byName = Object.fromEntries(panels.map((m) => [m.content, m]));
  assert.ok(byName['**Gm Two** · Tier 3–4'].components[0].components[0].custom_id.startsWith(`ss:r:${ID}:`));
  assert.ok(byName['**Gm Three** · Tier 1–2']);
  assert.ok(byName['~~**Gm One**~~ (no longer in the HUD)'].components.every((r) => r.components.every((c) => c.disabled)));
});

test('start rejects non-links and non-HUD sheets without posting', async () => {
  const bad = fakeInteraction({ sub: 'start', hud: 'hello' });
  await handleCommand(bad, setup().deps);
  assert.equal(bad.sent.length, 0);

  const noResponses = fakeInteraction({ sub: 'start', hud: ID });
  await handleCommand(noResponses, setup({ tabs: ['Config'] }).deps);
  assert.equal(noResponses.sent.length, 0);
  assert.match(noResponses.replies.at(-1), /no Responses tab/);
});

const failing = (status) => () => ({ check: async () => { throw Object.assign(new Error(`HTTP ${status}`), { status }); } });

test('start on an unshared sheet links it and gives the bot’s address to share with', async () => {
  for (const status of [403, 404]) {
    const i = fakeInteraction({ sub: 'start', hud: ID });
    await handleCommand(i, { hudFor: failing(status), botEmail: 'bot@example.iam.gserviceaccount.com', log: quiet });
    const reply = i.replies.at(-1);
    assert.match(reply, new RegExp(`<https://docs\\.google\\.com/spreadsheets/d/${ID}/edit>`));
    assert.match(reply, /```\nbot@example\.iam\.gserviceaccount\.com\n```/);
    assert.match(reply, /\*\*Editor\*\*/);
  }
});

test('share steps fall back to asking an admin when the bot’s address is unknown', () => {
  assert.match(shareSteps(ID, null), /ask an admin/);
});

test('start on a Google outage doesn’t ask for sharing', async () => {
  const i = fakeInteraction({ sub: 'start', hud: ID });
  await handleCommand(i, { hudFor: failing(503), botEmail: 'bot@example.iam.gserviceaccount.com', log: quiet });
  assert.match(i.replies.at(-1), /couldn’t reach Google Sheets/);
});

test('a success button records a row and confirms privately', async () => {
  const { deps, state } = setup();
  const i = fakeInteraction({ customId: reportId(ID, 1, 1) });
  await handleButton(i, deps);
  assert.deepEqual(state.responses.at(-1), ['12/5/2026 12:04:09', 'Gm Two', 'Beta']);
  assert.match(i.replies.at(-1), /Recorded \*\*Beta\*\* for \*\*Gm Two\*\*/);
});

test('a stale button records nothing', async () => {
  const { deps, state } = setup();
  const i = fakeInteraction({ customId: reportId(ID, 1, 3) });
  await handleButton(i, deps);
  assert.equal(state.responses.length, 1);
  assert.match(i.replies.at(-1), /no longer matches/);
});

test('undo removes the GM’s last report', async () => {
  const { deps, state } = setup({ responses: [['Timestamp', 'GM', 'Which success?'], ['t1', 'Gm One', 'Alpha']] });
  const i = fakeInteraction({ customId: undoId(ID, 0) });
  await handleButton(i, deps);
  assert.equal(state.responses.length, 1);
  assert.match(i.replies.at(-1), /Removed \*\*Alpha\*\*/);
});

test('a GM can press their own panel by username, but not by display name or nickname', async () => {
  const { deps, state } = setup();
  const i = fakeInteraction({ customId: reportId(ID, 1, 0), who: { username: 'gm two', perms: 0n } });
  await handleButton(i, deps);
  assert.deepEqual(state.responses.at(-1).slice(1), ['Gm Two', 'Alpha']);
  for (const who of [{ globalName: 'Gm Two' }, { nick: 'Gm Two' }]) {
    const j = fakeInteraction({ customId: reportId(ID, 1, 0), who: { ...who, perms: 0n } });
    await handleButton(j, deps);
    assert.match(j.replies.at(-1), /This panel is for/, JSON.stringify(who));
  }
});

test('with a Username column, presses check it and record who pressed', async () => {
  const config = [
    ['GM', 'Tier', 'Username', 'Successes'],
    ['Diana P', '1–2', 'moon_goddess', 'Alpha'],
  ];
  const { deps, state } = setup({ config, pressedBy: true });
  const owner = fakeInteraction({ customId: reportId(ID, 0, 0), who: { username: 'moon_goddess', perms: 0n } });
  await handleButton(owner, deps);
  assert.deepEqual(state.responses.at(-1).slice(1), ['Diana P', 'Alpha', 'moon_goddess']);
  const lookalike = fakeInteraction({ customId: reportId(ID, 0, 0), who: { username: 'diana p', perms: 0n } });
  await handleButton(lookalike, deps);
  assert.match(lookalike.replies.at(-1), /This panel is for \*\*Diana P\*\*/);
  const staff = fakeInteraction({ customId: reportId(ID, 0, 0), who: { username: 'staffer', perms: 0n } });
  await handleButton(staff, deps);
  assert.deepEqual(state.responses.at(-1).slice(1), ['Diana P', 'Alpha', 'staffer']);
});

test('anyone else is refused, and nothing is recorded or undone', async () => {
  const { deps, state } = setup({ responses: [['Timestamp', 'GM', 'Which success?'], ['t1', 'Gm Two', 'Alpha']] });
  for (const customId of [reportId(ID, 1, 0), undoId(ID, 1)]) {
    const i = fakeInteraction({ customId, who: { username: 'gm one', perms: 0n } });
    await handleButton(i, deps);
    assert.match(i.replies.at(-1), /This panel is for \*\*Gm Two\*\*/);
  }
  assert.equal(state.responses.length, 2);
});

test('Staff can press any panel', async () => {
  const { deps, state } = setup();
  const i = fakeInteraction({ customId: reportId(ID, 1, 0), who: { username: 'staffer', perms: 0n } });
  await handleButton(i, deps);
  assert.equal(state.responses.length, 2);
});

test('only organizers can start a HUD', async () => {
  const { deps } = setup();
  const i = fakeInteraction({ sub: 'start', hud: ID, who: { username: 'gm one', perms: 0n } });
  await handleCommand(i, deps);
  assert.equal(i.sent.length, 0);
  assert.match(i.replies.at(-1), /Only this HUD’s House GM or Staff/);
});

test('buttons that aren’t ours are ignored', async () => {
  assert.equal(await handleButton(fakeInteraction({ customId: 'other:x' }), setup().deps), false);
});

test('stop disables only our live panels', async () => {
  const edits = [];
  const panel = (author, disabled = false) => ({
    author:     { id: author },
    components: gmPanel(ID, 0, { name: 'Gm One', tier: '', successes: ['Alpha'] }, { disabled }).components,
    edit:       async (m) => edits.push([author, m]),
  });
  const i = fakeInteraction({ sub: 'stop' });
  i.channel.messages.fetch = async () => new Map([[1, panel('bot')], [2, panel('bot', true)], [3, panel('someone')]]);
  await handleCommand(i, setup().deps);
  assert.equal(edits.length, 1);
  assert.ok(edits[0][1].components.every((r) => r.components.every((c) => c.disabled)));
  assert.equal(i.replies.at(-1), 'Closed 1 panel(s).');

  edits.length = 0;
  const outsider = fakeInteraction({ sub: 'stop', who: { username: 'gm one', perms: 0n } });
  outsider.channel.messages.fetch = i.channel.messages.fetch;
  await handleCommand(outsider, setup().deps);
  assert.equal(edits.length, 0);
  assert.match(outsider.replies.at(-1), /Only the HUD’s House GM or Staff/);
});

// A press as Discord delivers it: the panel's text and the pressed button's label
function pressOn(gm, label, customId) {
  const i = fakeInteraction({ customId });
  i.message = { content: gmPanel(ID, 0, { name: gm, tier: '1–2', successes: [] }).content };
  i.component = { label };
  return i;
}

test('a press follows the panel’s GM and button label when the sheet is reordered', async () => {
  // Panels were posted with Gm One at 0 and Alpha, Beta, Gamma; the sheet now lists Gm Two first
  // and Gamma, Beta, Alpha
  const config = [
    ['GM', 'Tier', 'Successes'],
    ['Gm Two', '3–4', 'Gamma'],
    ['Gm One', '1–2', 'Beta'],
    ['', '', 'Alpha'],
  ];
  const { deps, state } = setup({ config });
  await handleButton(pressOn('Gm One', 'Alpha', reportId(ID, 0, 0)), deps);
  assert.deepEqual(state.responses.at(-1).slice(1), ['Gm One', 'Alpha']);
});

test('a press for a GM or success no longer in the sheet records nothing', async () => {
  const { deps, state } = setup();
  const gone = pressOn('Gm Three', 'Alpha', reportId(ID, 0, 0));
  await handleButton(gone, deps);
  assert.match(gone.replies.at(-1), /panel no longer matches/);
  const renamed = pressOn('Gm One', 'Delta', reportId(ID, 0, 0));
  await handleButton(renamed, deps);
  assert.match(renamed.replies.at(-1), /button no longer matches/);
  assert.equal(state.responses.length, 1);
});

test('panelGm reads the name from a panel, with or without a tier', () => {
  assert.equal(panelGm('**Gm One** · Tier 1–2'), 'Gm One');
  assert.equal(panelGm('**Gm One**'), 'Gm One');
  assert.equal(panelGm('## Test HUD'), null);
});

test('start publish:True publishes and pins the Progress link; plain start doesn’t publish', async () => {
  const { deps, state } = setup({ tabs: ['Config', 'Responses', 'Progress'] });
  const plain = fakeInteraction({ sub: 'start', hud: ID });
  await handleCommand(plain, deps);
  assert.deepEqual(state.published, []);

  const i = fakeInteraction({ sub: 'start', hud: ID, options: { publish: true } });
  await handleCommand(i, deps);
  assert.deepEqual(state.published.map((r) => r.requestBody), [{ published: true, publishAuto: true, publishedOutsideDomain: true }]);
  const link = `${PUBLISHED}?gid=102&single=true&widget=true&headers=false`;
  assert.ok(i.channel.pinned.some((m) => m.content.includes(`Follow along`) && m.content.includes(link)));
  const reply = i.replies.at(-1);
  assert.match(reply, /follow along at .*single=true.*, pinned here\./);
  assert.match(reply, /limit the publish to Progress[\s\S]*Publish to web[\s\S]*Uncheck everything except \*\*Progress\*\*/);
  assert.ok(reply.includes(`/spreadsheets/d/${ID}/edit`));
  assert.ok(!i.channel.pinned.some((m) => /Uncheck/.test(m.content)));  // instructions stay private
});

test('start publish:True still posts panels when publishing fails or there’s no Progress tab', async () => {
  const failing = setup({ tabs: ['Config', 'Responses', 'Progress'] });
  failing.state.publishFails = true;
  const i = fakeInteraction({ sub: 'start', hud: ID, options: { publish: true } });
  await handleCommand(i, failing.deps);
  assert.match(i.replies.at(-1), /Posted panels for 2 GM\(s\)\.\nI couldn’t publish the HUD/);

  const none = fakeInteraction({ sub: 'start', hud: ID, options: { publish: true } });
  await handleCommand(none, setup().deps);
  assert.match(none.replies.at(-1), /no Progress tab, so I didn’t publish/);
});

test('stop unpublishes by default and unpins the Progress link; unpublish:False leaves it up', async () => {
  const { deps, state } = setup({ tabs: ['Config', 'Responses', 'Progress'] });
  const start = fakeInteraction({ sub: 'start', hud: ID, options: { publish: true } });
  await handleCommand(start, deps);

  const keep = fakeInteraction({ sub: 'stop', options: { unpublish: false } });
  keep.channel = start.channel;
  await handleCommand(keep, deps);
  assert.equal(state.published.length, 1);
  assert.equal(start.channel.pinned.filter((m) => /Follow along/.test(m.content)).length, 1);

  const stop = fakeInteraction({ sub: 'stop' });
  stop.channel = start.channel;
  await handleCommand(stop, deps);
  assert.deepEqual(state.published.at(-1).requestBody, { published: false });
  assert.equal(start.channel.pinned.filter((m) => /Follow along/.test(m.content)).length, 0);
  assert.match(stop.replies.at(-1), /Unpublished the HUD\./);
});

test('plain stop with no linked HUD says nothing about publishing; unpublish:True does', async () => {
  const { deps } = setup();
  const plain = fakeInteraction({ sub: 'stop' });
  await handleCommand(plain, deps);
  assert.equal(plain.replies.at(-1), 'No open panels in this channel.');
  const asked = fakeInteraction({ sub: 'stop', options: { unpublish: true } });
  await handleCommand(asked, deps);
  assert.match(asked.replies.at(-1), /nothing to unpublish/);
});

test('update publish:True publishes, publish:False unpublishes, and no option leaves publishing alone', async () => {
  const { deps, state } = setup({ tabs: ['Config', 'Responses', 'Progress'] });
  const start = fakeInteraction({ sub: 'start', hud: ID });
  await handleCommand(start, deps);
  const update = async (options) => {
    const i = fakeInteraction({ sub: 'update', options });
    i.channel = start.channel;
    await handleCommand(i, deps);
    return i.replies.at(-1);
  };
  const progressPins = () => start.channel.pinned.filter((m) => /Follow along/.test(m.content)).length;

  assert.doesNotMatch(await update({}), /publish/i);
  assert.equal(state.published.length, 0);

  assert.match(await update({ publish: true }), /Updated 2 panel\(s\)[\s\S]*pinned here/);
  assert.deepEqual(state.published.at(-1).requestBody, { published: true, publishAuto: true, publishedOutsideDomain: true });
  assert.equal(progressPins(), 1);

  assert.match(await update({ publish: false }), /Unpublished the HUD\./);
  assert.deepEqual(state.published.at(-1).requestBody, { published: false });
  assert.equal(progressPins(), 0);
});
