import { openSession, sealSession, type ClaSession } from './session.ts';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const secret = 'x'.repeat(32);
const session: ClaSession = {
  login: 'octocat',
  githubId: 1,
  name: 'Mona',
  company: '',
  emails: ['mona@example.com'],
  exp: Date.now() + 60_000,
};

describe('session cookie', () => {
  test('round-trips', () => {
    assert.deepEqual(openSession(sealSession(session, secret), secret), session);
  });

  test('rejects a cookie signed with another key', () => {
    assert.equal(openSession(sealSession(session, 'y'.repeat(32)), secret), null);
  });

  test('rejects a cookie whose contents were changed', () => {
    const [, mac] = sealSession(session, secret).split('.');
    const forged = Buffer.from(JSON.stringify({ ...session, login: 'admin' })).toString(
      'base64url'
    );
    assert.equal(openSession(`${forged}.${mac}`, secret), null);
  });

  test('rejects an expired cookie', () => {
    const value = sealSession(session, secret);
    assert.equal(openSession(value, secret, session.exp), null);
  });

  test('rejects garbage', () => {
    for (const value of [undefined, '', 'a', 'a.b', 'a.b.c']) {
      assert.equal(openSession(value, secret), null, String(value));
    }
  });
});
