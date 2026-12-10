import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcrypt';
import { hashPassword, verifyPassword, isBcryptHash } from '../src/utils/passwordHash.js';

test('new hashes use the scrypt salt:key format and verify', async () => {
  const hash = await hashPassword('correct horse battery');
  assert.match(hash, /^[0-9a-f]+:[0-9a-f]+$/);
  assert.equal(await verifyPassword({ hash, password: 'correct horse battery' }), true);
  assert.equal(await verifyPassword({ hash, password: 'wrong' }), false);
});

test('bcrypt hashes from seed scripts / legacy register verify', async () => {
  const hash = await bcrypt.hash('eventa-demo-password', 4);
  assert.ok(isBcryptHash(hash));
  assert.equal(await verifyPassword({ hash, password: 'eventa-demo-password' }), true);
  assert.equal(await verifyPassword({ hash, password: 'nope' }), false);
});

test('malformed hashes fail closed instead of throwing', async () => {
  for (const hash of ['', 'plaintext', null, undefined, 42]) {
    assert.equal(await verifyPassword({ hash, password: 'x' }), false);
  }
});
