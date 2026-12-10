import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SCOPES, authOptions } from '../src/google.js';

const EMAIL = 'bot@example.iam.gserviceaccount.com';
const PEM = '-----BEGIN PRIVATE KEY-----\nAAAA\nBBBB\n-----END PRIVATE KEY-----\n';

test('with nothing set, auth falls back to the default credential lookup', () => {
  assert.deepEqual(authOptions({}), { scopes: SCOPES });
  assert.deepEqual(authOptions({ GOOGLE_SA_KEY: '  ' }), { scopes: SCOPES });
});

test('email plus private key, with real line breaks or \\n escapes', () => {
  const expected = { scopes: SCOPES, credentials: { client_email: EMAIL, private_key: PEM.trim() } };
  assert.deepEqual(authOptions({ GOOGLE_SA_EMAIL: EMAIL, GOOGLE_SA_PRIVATE_KEY: PEM }), expected);
  assert.deepEqual(authOptions({ GOOGLE_SA_EMAIL: EMAIL, GOOGLE_SA_PRIVATE_KEY: PEM.replace(/\n/g, '\\n') }), expected);
});

test('email and private key must come together', () => {
  assert.throws(() => authOptions({ GOOGLE_SA_EMAIL: EMAIL }), /Set both/);
  assert.throws(() => authOptions({ GOOGLE_SA_PRIVATE_KEY: PEM }), /Set both/);
});

test('a private key that isn’t PEM fails without echoing it', () => {
  assert.throws(
    () => authOptions({ GOOGLE_SA_EMAIL: EMAIL, GOOGLE_SA_PRIVATE_KEY: 'hunter2' }),
    (err) => err.message === 'GOOGLE_SA_PRIVATE_KEY is not a PEM private key.',
  );
});

test('the split form wins over inline JSON', () => {
  const opts = authOptions({ GOOGLE_SA_EMAIL: EMAIL, GOOGLE_SA_PRIVATE_KEY: PEM, GOOGLE_SA_KEY: '{nope' });
  assert.equal(opts.credentials.client_email, EMAIL);
});

test('GOOGLE_SA_KEY supplies a whole key file inline', () => {
  const key = { client_email: EMAIL, private_key: 'k' };
  assert.deepEqual(authOptions({ GOOGLE_SA_KEY: JSON.stringify(key) }), { scopes: SCOPES, credentials: key });
});

test('a malformed GOOGLE_SA_KEY fails loudly without echoing it', () => {
  assert.throws(() => authOptions({ GOOGLE_SA_KEY: '{nope' }), (err) => err.message === 'GOOGLE_SA_KEY is not valid JSON.');
  assert.throws(() => authOptions({ GOOGLE_SA_KEY: '{"client_email":"x"}' }), /missing client_email or private_key/);
});
