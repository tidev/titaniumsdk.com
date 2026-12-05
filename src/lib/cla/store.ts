import { GitHubError, GitHubUnavailable, readFile, request, signaturesRepo } from './github.ts';

/**
 * Signed CLAs, as stored in `tidev/cla-signatures`.
 *
 * One record and one PDF per signer, at `signers/<first letter>/<login>.json`
 * and `.pdf`. That repository's README documents the record for people; the
 * type below is the same thing for code.
 */

/** The version of the agreement on offer, and the template it's rendered from. */
export const CLA_VERSION = '1.2';

export interface SignatureRecord {
  /** GitHub login, lowercased. Matches the file name. */
  login: string;
  /** GitHub's numeric user id, which survives a rename. */
  githubId: number;
  name: string;
  title: string;
  company: string;
  email: string;
  signatureKind: 'draw' | 'type' | 'legacy';
  claVersion: string;
  /** ISO 8601. A full timestamp, or a date alone for legacy records. */
  signedAt: string;
  /** Hex SHA-256 of the PDF stored beside the record. */
  pdfSha256: string;
  source: 'titaniumsdk.com' | 'tidev-www';
  legacy?: { username: string; date: string };
}

/**
 * A GitHub login, trimmed and lowercased, or `null` if it can't be one.
 *
 * GitHub logins are letters, digits and hyphens, up to 39 characters, and
 * case-insensitive. Anything else is answered without asking GitHub, which
 * also keeps slashes and dots out of the repository paths built from it.
 * Looser than GitHub's current rules about hyphens, because some old accounts
 * predate them.
 */
export function normalizeLogin(raw: string): string | null {
  const login = raw.trim().toLowerCase();
  return /^[a-z\d][a-z\d-]{0,38}$/.test(login) ? login : null;
}

function signerPath(login: string, ext: 'json' | 'pdf'): string {
  return `signers/${login[0]}/${login}.${ext}`;
}

/**
 * The logins with a record, picked out of the signatures repository's file
 * list. Anything not at a record's path, as `signerPath` builds it, is
 * ignored.
 */
export function signersIn(paths: string[]): Set<string> {
  const logins = new Set<string>();
  for (const path of paths) {
    const match = /^signers\/([a-z\d])\/(([a-z\d])[a-z\d-]{0,38})\.json$/.exec(path);
    if (match && match[1] === match[3]) logins.add(match[2]);
  }
  return logins;
}

/** The signer's record, or `null` if they haven't signed. */
export async function findRecord(login: string, ref?: string): Promise<SignatureRecord | null> {
  const bytes = await readFile(signerPath(login, 'json'), ref);
  if (!bytes) return null;
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as SignatureRecord;
  } catch (err) {
    // A record someone broke by hand is still a signature. Say so in the logs
    // and answer from what we can tell: the file is there.
    console.error(`cla: ${signerPath(login, 'json')} is not valid JSON`, err);
    return { login, claVersion: CLA_VERSION } as SignatureRecord;
  }
}

/** The signer's PDF, or `null` if there isn't one. */
export async function readSignedPdf(login: string): Promise<Uint8Array | null> {
  return readFile(signerPath(login, 'pdf'));
}

/** The login already has a record. */
export class AlreadySigned extends Error {
  override name = 'AlreadySigned';
}

/**
 * Commits a signer's PDF and record to the signatures repository, together.
 *
 * Built from the git data API rather than the contents API, which makes one
 * commit per file: blobs, a tree, a commit, and then a ref update that isn't
 * forced. If anything else lands on the branch in between, the ref update is
 * refused, and this starts again from the new head. That is also what stops
 * two tabs signing twice: whichever loses the race finds the winner's record
 * on its next pass and throws `AlreadySigned`.
 */
export async function commitSignature(record: SignatureRecord, pdf: Uint8Array): Promise<string> {
  const { owner, repo, branch } = signaturesRepo();
  const base = `/repos/${owner}/${repo}/git`;

  const [pdfBlob, recordBlob] = await Promise.all([
    request<{ sha: string }>(`${base}/blobs`, {
      method: 'POST',
      body: { content: Buffer.from(pdf).toString('base64'), encoding: 'base64' },
    }),
    request<{ sha: string }>(`${base}/blobs`, {
      method: 'POST',
      body: { content: `${JSON.stringify(record, null, 2)}\n`, encoding: 'utf-8' },
    }),
  ]);

  for (let attempt = 0; attempt < 3; attempt++) {
    const head = await request<{ object: { sha: string } }>(`${base}/ref/heads/${branch}`);
    const parent = head.object.sha;

    if (await findRecord(record.login, parent)) {
      throw new AlreadySigned(`${record.login} has already signed`);
    }

    const parentCommit = await request<{ tree: { sha: string } }>(`${base}/commits/${parent}`);
    const tree = await request<{ sha: string }>(`${base}/trees`, {
      method: 'POST',
      body: {
        base_tree: parentCommit.tree.sha,
        tree: [
          { path: signerPath(record.login, 'pdf'), mode: '100644', type: 'blob', sha: pdfBlob.sha },
          {
            path: signerPath(record.login, 'json'),
            mode: '100644',
            type: 'blob',
            sha: recordBlob.sha,
          },
        ],
      },
    });
    const commit = await request<{ sha: string }>(`${base}/commits`, {
      method: 'POST',
      body: {
        message: `Sign the CLA: ${record.login}\n\nSigned on titaniumsdk.com, CLA version ${record.claVersion}.`,
        tree: tree.sha,
        parents: [parent],
      },
    });

    try {
      await request(`${base}/refs/heads/${branch}`, {
        method: 'PATCH',
        body: { sha: commit.sha, force: false },
      });
      return commit.sha;
    } catch (err) {
      // 422: not a fast-forward. Something else landed first; go again.
      if (err instanceof GitHubError && err.status === 422) continue;
      throw err;
    }
  }

  throw new GitHubUnavailable('The signatures repository kept changing under us. Try again.');
}
