import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isGm, isOrganizer } from '../src/access.js';
import { fakeInteraction } from './fakes.js';

const ADMIN = 1n << 3n;
const MANAGE = 1n << 5n;
const as = (who) => fakeInteraction({ who: { perms: 0n, ...who } });

test('isGm matches the username to the GM’s Username, else the GM name, ignoring case and space', () => {
  assert.ok(isGm(as({ username: 'logsig' }), { name: 'Logan S', username: ' LogSig ' }));
  assert.ok(!isGm(as({ username: 'logansig' }), { name: 'Logan S', username: 'logsig' }));
  assert.ok(isGm(as({ username: 'logsig' }), { name: 'LogSig', username: '' }));
  assert.ok(!isGm(as({ username: 'logsig' }), { name: '', username: '' }));
});

test('display names and nicknames never count', () => {
  assert.ok(!isGm(as({ username: 'x', globalName: 'Logan S', nick: 'logsig' }), { name: 'Logan S', username: 'logsig' }));
  assert.ok(!isOrganizer(as({ username: 'x', nick: 'diana' }), { houseGm: 'diana' }));
});

test('organizers are the House GM, Staff, or a server administrator', () => {
  const roster = { houseGm: 'Diana', staff: ['Selene', ' ORION '] };
  assert.ok(isOrganizer(as({ username: 'diana' }), roster));
  assert.ok(isOrganizer(as({ username: 'orion' }), roster));
  assert.ok(isOrganizer(as({ perms: ADMIN }), roster));
  assert.ok(!isOrganizer(as({ username: 'someone', perms: MANAGE }), roster));
});

test('an empty roster leaves only administrators', () => {
  assert.ok(!isOrganizer(as({ username: 'someone' }), { houseGm: '', staff: [] }));
  assert.ok(!isOrganizer(as({ username: '' }), {}));
  assert.ok(isOrganizer(as({ perms: ADMIN }), {}));
});
