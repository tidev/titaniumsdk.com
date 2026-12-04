import { fakeGitHub, json, notFound } from './fake-github.test-helper.ts';
import {
  AlreadySigned,
  commitSignature,
  normalizeLogin,
  type SignatureRecord,
  signersIn,
} from './store.ts';
import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';

const GIT = '/repos/tidev/cla-signatures/git';
const RECORD_PATH = '/repos/tidev/cla-signatures/contents/signers/o/octocat.json';

const record: SignatureRecord = {
  login: 'octocat',
  githubId: 583231,
  name: 'Mona Lisa Octocat',
  title: '',
  company: 'GitHub',
  email: 'mona@example.com',
  signatureKind: 'type',
  claVersion: '1.2',
  signedAt: '2026-12-04T09:30:00.000Z',
  pdfSha256: 'abc',
  source: 'titaniumsdk.com',
};
const pdf = new TextEncoder().encode('%PDF-1.7 test');

/** A repository whose `main` moves to `heads` in turn, one per read of the ref. */
function repo({ heads = ['head1'], refuse = 0, recordAt = new Set<string>() } = {}) {
  let reads = 0;
  let refused = 0;
  const trees: unknown[] = [];
  const commits: unknown[] = [];
  const updates: unknown[] = [];
  const github = fakeGitHub({
    [`POST ${GIT}/blobs`]: (body) =>
      json({
        sha: (body as { encoding: string }).encoding === 'base64' ? 'pdf-blob' : 'json-blob',
      }),
    [`GET ${GIT}/ref/heads/main`]: () =>
      json({ object: { sha: heads[Math.min(reads++, heads.length - 1)] } }),
    [`GET ${RECORD_PATH}`]: (_, url) =>
      recordAt.has(url.searchParams.get('ref')!) ? new Response('{}') : notFound(),
    'GET /repos/tidev/cla-signatures/branches/main': () => json({}),
    [`GET ${GIT}/commits/head1`]: () => json({ tree: { sha: 'tree1' } }),
    [`GET ${GIT}/commits/head2`]: () => json({ tree: { sha: 'tree2' } }),
    [`POST ${GIT}/trees`]: (body) => (trees.push(body), json({ sha: `newtree${trees.length}` })),
    [`POST ${GIT}/commits`]: (body) => (
      commits.push(body),
      json({ sha: `commit${commits.length}` })
    ),
    [`PATCH ${GIT}/refs/heads/main`]: (body) => {
      updates.push(body);
      return refused++ < refuse ? json({ message: 'Update is not a fast forward' }, 422) : json({});
    },
  });
  return { github, trees, commits, updates };
}

describe('commitSignature', () => {
  let github: ReturnType<typeof fakeGitHub> | undefined;
  afterEach(() => github?.restore());

  test('commits the PDF and the record together, as one commit on the head', async () => {
    const r = repo();
    github = r.github;
    assert.equal(await commitSignature(record, pdf), 'commit1');
    assert.deepEqual(r.trees, [
      {
        base_tree: 'tree1',
        tree: [
          { path: 'signers/o/octocat.pdf', mode: '100644', type: 'blob', sha: 'pdf-blob' },
          { path: 'signers/o/octocat.json', mode: '100644', type: 'blob', sha: 'json-blob' },
        ],
      },
    ]);
    assert.equal(r.commits.length, 1);
    assert.deepEqual((r.commits[0] as { parents: string[] }).parents, ['head1']);
    assert.deepEqual(r.updates, [{ sha: 'commit1', force: false }]);
  });

  test('starts again from the new head when something else lands first', async () => {
    const r = repo({ heads: ['head1', 'head2'], refuse: 1 });
    github = r.github;
    assert.equal(await commitSignature(record, pdf), 'commit2');
    assert.deepEqual((r.commits[1] as { parents: string[] }).parents, ['head2']);
    assert.equal((r.trees[1] as { base_tree: string }).base_tree, 'tree2');
  });

  // Two tabs submitting at once: the loser's retry finds the winner's record.
  test('refuses to sign twice when the race was lost to the same person', async () => {
    const r = repo({ heads: ['head1', 'head2'], refuse: 1, recordAt: new Set(['head2']) });
    github = r.github;
    await assert.rejects(commitSignature(record, pdf), AlreadySigned);
    assert.equal(r.updates.length, 1);
  });

  test('refuses when the record is already there', async () => {
    const r = repo({ recordAt: new Set(['head1']) });
    github = r.github;
    await assert.rejects(commitSignature(record, pdf), AlreadySigned);
    assert.equal(r.commits.length, 0);
  });
});

describe('normalizeLogin', () => {
  test('lowercases and trims', () => {
    assert.equal(normalizeLogin(' Hansemannn '), 'hansemannn');
  });
  test('rejects anything that could leave the signers folder', () => {
    for (const name of ['', '-x', 'a.b', 'a/b', '..', 'x'.repeat(40)]) {
      assert.equal(normalizeLogin(name), null, name);
    }
  });
});

describe('signersIn', () => {
  test('picks the logins out of the record paths, and nothing else', () => {
    const logins = signersIn([
      '.gitattributes',
      'README.md',
      'signers/a/abentley8.json',
      'signers/a/abentley8.pdf',
      'signers/m/m1ga.json',
      'signers/x/m1ga.json',
      'signers/M/Mixed.json',
      'signers/o/octocat.json.bak',
      'other/o/octocat.json',
    ]);
    assert.deepEqual([...logins].sort(), ['abentley8', 'm1ga']);
  });
});
