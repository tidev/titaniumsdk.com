import { clearCheckCache, hasSignedCLA } from './check.ts';
import { fakeGitHub, json, notFound } from './fake-github.test-helper.ts';
import { GitHubUnavailable } from './github.ts';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';

const RECORD = 'GET /repos/tidev/cla-signatures/contents/signers/m/m1ga.json';
const REPO = 'GET /repos/tidev/cla-signatures/branches/main';

describe('hasSignedCLA', () => {
  let github: ReturnType<typeof fakeGitHub> | undefined;
  beforeEach(() => clearCheckCache());
  afterEach(() => github?.restore());

  test('knows a signer from their record, whatever the case', async () => {
    github = fakeGitHub({ [RECORD]: () => new Response('{"login":"m1ga"}') });
    assert.equal(await hasSignedCLA(' M1ga '), true);
  });

  test('says no when there is no record', async () => {
    github = fakeGitHub({ [RECORD]: notFound, [REPO]: () => json({ private: true }) });
    assert.equal(await hasSignedCLA('m1ga'), false);
  });

  test('remembers a yes, and never a no', async () => {
    let signed = false;
    github = fakeGitHub({
      [RECORD]: () => (signed ? new Response('{}') : notFound()),
      [REPO]: () => json({}),
    });
    assert.equal(await hasSignedCLA('m1ga'), false);
    signed = true;
    assert.equal(await hasSignedCLA('m1ga'), true);
    signed = false;
    assert.equal(await hasSignedCLA('m1ga'), true, 'a yes is remembered');
    assert.equal(github.calls.filter((c) => c === RECORD).length, 2);
  });

  test('answers names that cannot be logins without asking GitHub', async () => {
    github = fakeGitHub({});
    for (const name of ['', 'a/b', '../x', 'dependabot[bot]', 'x'.repeat(40)]) {
      assert.equal(await hasSignedCLA(name), false, name);
    }
    assert.deepEqual(github.calls, []);
  });

  test('throws, rather than saying no, when GitHub is down', async () => {
    github = fakeGitHub({ [RECORD]: () => json({}, 502) });
    await assert.rejects(hasSignedCLA('m1ga'), GitHubUnavailable);
  });

  test('throws when GitHub cannot be reached at all', async () => {
    github = fakeGitHub({
      [RECORD]: () => {
        throw new TypeError('fetch failed');
      },
    });
    await assert.rejects(hasSignedCLA('m1ga'), GitHubUnavailable);
  });

  // A private repository the token can't see is a 404 too, and so is a branch
  // that isn't there. Taking either as "not signed" would fail every pull
  // request in the org as unsigned.
  test('throws when the token cannot see the repository, or the branch is missing', async () => {
    github = fakeGitHub({ [RECORD]: notFound, [REPO]: notFound });
    await assert.rejects(hasSignedCLA('m1ga'), GitHubUnavailable);
  });

  test('throws when no credentials are configured', async () => {
    github = fakeGitHub({});
    delete process.env.CLA_GITHUB_TOKEN;
    await assert.rejects(hasSignedCLA('m1ga'), GitHubUnavailable);
  });
});
