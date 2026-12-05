import { clearCheckCache, hasSignedCLA, rememberSigner } from './check.ts';
import { fakeGitHub, json, notFound } from './fake-github.test-helper.ts';
import { GitHubUnavailable } from './github.ts';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';

const TREE = 'GET /repos/tidev/cla-signatures/git/trees/main';
const RECORD = 'GET /repos/tidev/cla-signatures/contents/signers/m/m1ga.json';

/** The repository's file list, as GitHub's recursive tree gives it. */
function tree(paths: string[], { etag = `"${paths.join()}"`, truncated = false } = {}) {
  return Response.json(
    {
      tree: [{ path: 'signers', type: 'tree' }, ...paths.map((path) => ({ path, type: 'blob' }))],
      truncated,
    },
    { headers: { etag } }
  );
}

/** A repository whose signers are whatever `files` holds when it's asked. */
function repo(files: string[]) {
  return fakeGitHub({
    [TREE]: (_, url, headers) => {
      assert.equal(url.searchParams.get('recursive'), '1');
      const response = tree(files);
      return headers.get('if-none-match') === response.headers.get('etag')
        ? new Response(null, { status: 304 })
        : response;
    },
  });
}

describe('hasSignedCLA', () => {
  let github: ReturnType<typeof fakeGitHub> | undefined;
  beforeEach(() => {
    clearCheckCache();
    mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 4) });
  });
  afterEach(() => {
    github?.restore();
    mock.timers.reset();
  });

  test('knows a signer from their record, whatever the case', async () => {
    github = repo(['README.md', 'signers/m/m1ga.json', 'signers/m/m1ga.pdf']);
    assert.equal(await hasSignedCLA(' M1ga '), true);
  });

  test('says no when there is no record', async () => {
    github = repo(['signers/m/m1ga.pdf', 'signers/o/octocat.json', 'signers/x/m1ga.json']);
    assert.equal(await hasSignedCLA('m1ga'), false);
  });

  // The check is public. A request per name would let anybody spend the
  // token's hourly allowance by asking about made-up names.
  test('answers any number of names from one read of the list', async () => {
    github = repo(['signers/m/m1ga.json']);
    for (let i = 0; i < 100; i++) await hasSignedCLA(`nobody-${i}`);
    assert.equal(await hasSignedCLA('m1ga'), true);
    assert.equal(github.calls.length, 1);
  });

  test('re-reads a list over ten seconds old before saying no', async () => {
    const files: string[] = [];
    github = repo(files);
    assert.equal(await hasSignedCLA('m1ga'), false);
    files.push('signers/m/m1ga.json');
    mock.timers.tick(5_000);
    assert.equal(await hasSignedCLA('m1ga'), false, 'not yet');
    mock.timers.tick(5_000);
    assert.equal(await hasSignedCLA('m1ga'), true, 'signed elsewhere, found on the re-read');
    assert.equal(github.calls.length, 2);
  });

  test('says yes from a list up to a minute old, and re-reads after that', async () => {
    const files = ['signers/m/m1ga.json'];
    github = repo(files);
    assert.equal(await hasSignedCLA('m1ga'), true);
    files.length = 0;
    mock.timers.tick(59_000);
    assert.equal(await hasSignedCLA('m1ga'), true);
    assert.equal(github.calls.length, 1);
    mock.timers.tick(1_000);
    assert.equal(await hasSignedCLA('m1ga'), false, 'the record was removed');
  });

  test('re-reads with the last ETag, and keeps the list when nothing changed', async () => {
    const seen: (string | null)[] = [];
    github = fakeGitHub({
      [TREE]: (_, _url, headers) => {
        seen.push(headers.get('if-none-match'));
        return seen.length === 1
          ? tree(['signers/m/m1ga.json'], { etag: 'W/"one"' })
          : new Response(null, { status: 304 });
      },
    });
    assert.equal(await hasSignedCLA('m1ga'), true);
    mock.timers.tick(60_000);
    assert.equal(await hasSignedCLA('m1ga'), true);
    assert.deepEqual(seen, [null, 'W/"one"']);
  });

  test('reads once for checks that arrive together', async () => {
    github = repo(['signers/m/m1ga.json']);
    const answers = await Promise.all(['m1ga', 'octocat', 'm1ga'].map(hasSignedCLA));
    assert.deepEqual(answers, [true, false, true]);
    assert.equal(github.calls.length, 1);
  });

  test('counts somebody who signed on this server straight away', async () => {
    github = repo([]);
    assert.equal(await hasSignedCLA('m1ga'), false);
    rememberSigner('M1ga');
    assert.equal(await hasSignedCLA('m1ga'), true);
    assert.equal(github.calls.length, 1);
  });

  test('looks up a name an incomplete list does not show', async () => {
    github = fakeGitHub({
      [TREE]: () => tree(['signers/o/octocat.json'], { truncated: true }),
      [RECORD]: () => new Response('{"login":"m1ga"}'),
    });
    assert.equal(await hasSignedCLA('octocat'), true);
    assert.equal(await hasSignedCLA('m1ga'), true);
    assert.deepEqual(github.calls, [TREE, RECORD]);
  });

  test('answers names that cannot be logins without asking GitHub', async () => {
    github = fakeGitHub({});
    for (const name of ['', 'a/b', '../x', 'dependabot[bot]', 'x'.repeat(40)]) {
      assert.equal(await hasSignedCLA(name), false, name);
    }
    assert.deepEqual(github.calls, []);
  });

  test('throws, rather than saying no, when GitHub is down', async () => {
    github = fakeGitHub({ [TREE]: () => json({}, 502) });
    await assert.rejects(hasSignedCLA('m1ga'), GitHubUnavailable);
  });

  test('throws when GitHub cannot be reached at all', async () => {
    github = fakeGitHub({
      [TREE]: () => {
        throw new TypeError('fetch failed');
      },
    });
    await assert.rejects(hasSignedCLA('m1ga'), GitHubUnavailable);
  });

  test('keeps saying yes to known signers while GitHub is down', async () => {
    let down = false;
    github = fakeGitHub({
      [TREE]: () => (down ? json({}, 403) : tree(['signers/m/m1ga.json'])),
    });
    assert.equal(await hasSignedCLA('m1ga'), true);
    down = true;
    mock.timers.tick(60_000);
    assert.equal(await hasSignedCLA('m1ga'), true);
    await assert.rejects(hasSignedCLA('octocat'), GitHubUnavailable);
  });

  test('waits ten seconds after a failed read before asking again', async () => {
    github = fakeGitHub({ [TREE]: () => json({}, 429) });
    for (let i = 0; i < 20; i++) await assert.rejects(hasSignedCLA(`a${i}`), GitHubUnavailable);
    assert.equal(github.calls.length, 1);
    mock.timers.tick(10_000);
    await assert.rejects(hasSignedCLA('m1ga'), GitHubUnavailable);
    assert.equal(github.calls.length, 2);
  });

  // A private repository the token can't see is a 404, and so is a branch
  // that isn't there. Taking either as "not signed" would fail every pull
  // request in the org as unsigned.
  test('throws when the token cannot see the repository, or the branch is missing', async () => {
    github = fakeGitHub({ [TREE]: notFound });
    await assert.rejects(hasSignedCLA('m1ga'), GitHubUnavailable);
  });

  test('throws when no credentials are configured', async () => {
    github = fakeGitHub({});
    delete process.env.CLA_GITHUB_TOKEN;
    await assert.rejects(hasSignedCLA('m1ga'), GitHubUnavailable);
  });
});
