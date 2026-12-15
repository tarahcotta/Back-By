import test from 'node:test';
import assert from 'node:assert/strict';
import { databaseUrl } from '../server/store.js';

test('database address: plain name first, then a prefixed one from Vercel', () => {
  assert.equal(databaseUrl({ DATABASE_URL: 'a', DUE_BACK_DB_DATABASE_URL: 'b' }), 'a');
  assert.equal(databaseUrl({ DUE_BACK_DB_DATABASE_URL: 'b', DUE_BACK_DB_DATABASE_URL_UNPOOLED: 'c' }), 'b');
  assert.equal(databaseUrl({ TEST_DATABASE_URL: 't' }), '');
  assert.equal(databaseUrl({}), '');
});
