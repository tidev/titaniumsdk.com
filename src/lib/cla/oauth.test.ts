import { authorizeUrl, profileCompany, verifiedEmails } from './oauth.ts';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

describe('sign-in', () => {
  test('asks GitHub for the profile and email addresses, and nothing more', () => {
    const url = new URL(authorizeUrl({ clientId: 'id', clientSecret: 's' }, 'https://x/cb', 'st'));
    assert.equal(url.origin + url.pathname, 'https://github.com/login/oauth/authorize');
    assert.equal(url.searchParams.get('scope'), 'read:user user:email');
    assert.equal(url.searchParams.get('state'), 'st');
    assert.equal(url.searchParams.get('redirect_uri'), 'https://x/cb');
    assert.equal(url.searchParams.has('client_secret'), false);
  });

  test('offers verified, reachable addresses, primary first', () => {
    assert.deepEqual(
      verifiedEmails([
        { email: 'old@example.com', primary: false, verified: false },
        { email: 'work@example.com', primary: false, verified: true },
        { email: '1+mona@users.noreply.github.com', primary: false, verified: true },
        { email: 'me@example.com', primary: true, verified: true },
      ]),
      ['me@example.com', 'work@example.com']
    );
  });

  test('reads a company the way people write one', () => {
    assert.equal(profileCompany('@tidev '), 'tidev');
    assert.equal(profileCompany(null), '');
  });
});
