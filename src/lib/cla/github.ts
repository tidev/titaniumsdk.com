import { createPrivateKey, sign } from 'node:crypto';

/**
 * The site's access to `tidev/cla-signatures`, the private repository that
 * holds every signed CLA (TI-103).
 *
 * Two ways to authenticate, checked in this order:
 *
 * 1. `CLA_GITHUB_TOKEN`: any token with Contents read and write on the
 *    repository. A fine-grained personal access token scoped to that one
 *    repository is the simplest thing that works, and `gh auth token` is
 *    convenient for local development.
 * 2. `CLA_GITHUB_APP_ID` and `CLA_GITHUB_APP_PRIVATE_KEY`: a GitHub App owned
 *    by the tidev org and installed on that one repository. The better choice
 *    for production, because it doesn't depend on any one person's account and
 *    its tokens last an hour.
 *
 * Every failure to get an answer out of GitHub throws `GitHubUnavailable`, so
 * callers can tell "GitHub said no" from "we couldn't ask". The CLA check
 * depends on that difference: the first is `{ signed: false }`, the second is
 * a 503.
 */

const API = 'https://api.github.com';

/** GitHub couldn't be reached, refused our credentials, or isn't configured. */
export class GitHubUnavailable extends Error {
  override name = 'GitHubUnavailable';
}

/** Where the signatures live. Overridable so a test run can write to a branch. */
export function signaturesRepo(): { owner: string; repo: string; branch: string } {
  const full = process.env.CLA_SIGNATURES_REPO || 'tidev/cla-signatures';
  const [owner, repo] = full.split('/');
  if (!owner || !repo)
    throw new GitHubUnavailable(`CLA_SIGNATURES_REPO is not owner/name: ${full}`);
  return { owner, repo, branch: process.env.CLA_SIGNATURES_BRANCH || 'main' };
}

let installationToken: { token: string; expiresAt: number } | undefined;

/** Forgets the cached installation token. For tests. */
export function resetGitHubAuth() {
  installationToken = undefined;
  repoReachableUntil = 0;
}

async function repoToken(): Promise<string> {
  const token = process.env.CLA_GITHUB_TOKEN;
  if (token) return token;

  const appId = process.env.CLA_GITHUB_APP_ID;
  const key = process.env.CLA_GITHUB_APP_PRIVATE_KEY;
  if (!appId || !key) {
    throw new GitHubUnavailable(
      'No credentials for the signatures repository: set CLA_GITHUB_TOKEN, or CLA_GITHUB_APP_ID and CLA_GITHUB_APP_PRIVATE_KEY'
    );
  }

  // Renew five minutes early, so a token never expires mid-request.
  if (installationToken && installationToken.expiresAt - Date.now() > 5 * 60_000) {
    return installationToken.token;
  }

  const jwt = appJwt(appId, key);
  const { owner, repo } = signaturesRepo();
  const installation = await request<{ id: number }>(`/repos/${owner}/${repo}/installation`, {
    auth: `Bearer ${jwt}`,
  });
  // Asks for no more than this one repository and its contents, whatever else
  // the app has been granted.
  const issued = await request<{ token: string; expires_at: string }>(
    `/app/installations/${installation.id}/access_tokens`,
    {
      auth: `Bearer ${jwt}`,
      method: 'POST',
      body: { repositories: [repo], permissions: { contents: 'write' } },
    }
  );
  installationToken = { token: issued.token, expiresAt: Date.parse(issued.expires_at) };
  return issued.token;
}

/**
 * A GitHub App's JSON Web Token, which it trades for an installation token.
 *
 * Signed here with `node:crypto` rather than a JWT library: it's one RS256
 * signature over two small JSON objects. `iat` is backdated a minute for clock
 * drift, and the token lasts nine, under GitHub's ten-minute limit.
 */
export function appJwt(appId: string, privateKeyPem: string, now = Date.now()): string {
  // Environment variables often carry a PEM with its newlines escaped.
  const key = createPrivateKey(privateKeyPem.replace(/\\n/g, '\n'));
  const seconds = Math.floor(now / 1000);
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const unsigned = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({ iat: seconds - 60, exp: seconds + 540, iss: appId })}`;
  const signature = sign('RSA-SHA256', Buffer.from(unsigned), key).toString('base64url');
  return `${unsigned}.${signature}`;
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  /** The whole Authorization header. Defaults to the repository token. */
  auth?: string;
  accept?: string;
  /** Any further request headers. */
  headers?: Record<string, string>;
  /** Statuses to hand back as `null` instead of throwing. */
  allow?: number[];
}

/** A response GitHub gave that we didn't expect: the request reached it. */
export class GitHubError extends Error {
  override name = 'GitHubError';
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function send(path: string, options: RequestOptions): Promise<Response> {
  const auth = options.auth ?? `Bearer ${await repoToken()}`;
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, {
      method: options.method ?? 'GET',
      headers: {
        Accept: options.accept ?? 'application/vnd.github+json',
        Authorization: auth,
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'titaniumsdk.com',
        ...options.headers,
        ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
  } catch (err) {
    throw new GitHubUnavailable(`GitHub request failed: ${(err as Error).message}`, { cause: err });
  }

  // Bad credentials, a missing installation, rate limits and GitHub's own
  // errors all mean the same thing to a caller: no answer.
  if (res.status === 401 || res.status === 403 || res.status === 429 || res.status >= 500) {
    throw new GitHubUnavailable(
      `GitHub answered ${res.status} for ${options.method ?? 'GET'} ${path}`
    );
  }
  return res;
}

/** A JSON request against the API. Throws on anything but 2xx or `allow`. */
export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const res = await send(path, options);
  if (options.allow?.includes(res.status)) return null as T;
  if (!res.ok) {
    throw new GitHubError(
      res.status,
      `GitHub answered ${res.status} for ${options.method ?? 'GET'} ${path}: ${await res.text()}`
    );
  }
  return (await res.json()) as T;
}

/**
 * A file's raw bytes from the signatures repository, or `null` if there is no
 * such file.
 */
export async function readFile(path: string, ref?: string): Promise<Uint8Array | null> {
  const { owner, repo, branch } = signaturesRepo();
  const res = await send(
    `/repos/${owner}/${repo}/contents/${path}?ref=${encodeURIComponent(ref ?? branch)}`,
    { accept: 'application/vnd.github.raw+json' }
  );
  if (res.status === 404) {
    await assertRepoReachable();
    return null;
  }
  if (!res.ok) throw new GitHubError(res.status, `GitHub answered ${res.status} reading ${path}`);
  return new Uint8Array(await res.arrayBuffer());
}

/** Every file on the signatures branch, as `listFiles` reads it. */
export interface FileList {
  paths: string[];
  /** Hand it back to `listFiles`, which answers `null` while nothing has changed. */
  etag: string | null;
  /** GitHub's own flag: a tree over 100,000 entries or 7 MB comes back incomplete. */
  truncated: boolean;
}

/**
 * The path of every file on the signatures branch, from one request: the
 * branch's tree, read recursively.
 *
 * Sends `etag`, if given, as `If-None-Match`, and answers `null` when nothing
 * has changed since. GitHub doesn't count a 304 against the rate limit, so
 * asking often costs nothing until somebody signs.
 *
 * There is no "not found" answer here: a 404 means the token can't see the
 * repository or the branch isn't there, and that is an outage.
 */
export async function listFiles(etag?: string): Promise<FileList | null> {
  const { owner, repo, branch } = signaturesRepo();
  const path = `/repos/${owner}/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`;
  const res = await send(path, { headers: etag ? { 'If-None-Match': etag } : undefined });
  if (res.status === 304) return null;
  if (res.status === 404) {
    throw new GitHubUnavailable(
      `${owner}/${repo}@${branch} is not visible to the configured token, or the branch does not exist`
    );
  }
  if (!res.ok) throw new GitHubError(res.status, `GitHub answered ${res.status} for GET ${path}`);
  const tree = (await res.json()) as { tree: { path: string; type: string }[]; truncated: boolean };
  return {
    paths: tree.tree.filter((entry) => entry.type === 'blob').map((entry) => entry.path),
    etag: res.headers.get('etag'),
    truncated: tree.truncated,
  };
}

let repoReachableUntil = 0;

/**
 * Throws unless the token can see the repository, and the branch is there.
 *
 * GitHub answers 404 alike for a file that isn't there, for a private
 * repository the token can't see, and for a branch that doesn't exist. Without
 * this, a token that lost its access, or a misspelt `CLA_SIGNATURES_BRANCH`,
 * would turn every CLA check into `{ signed: false }`, and every pull request
 * across the org would fail as unsigned instead of as an outage. Asking for
 * the branch covers both, since it 404s too if the repository is out of
 * sight. Checked on the first miss, and then every ten minutes.
 */
async function assertRepoReachable() {
  if (Date.now() < repoReachableUntil) return;
  const { owner, repo, branch } = signaturesRepo();
  const found = await request<object | null>(
    `/repos/${owner}/${repo}/branches/${encodeURIComponent(branch)}`,
    { allow: [404] }
  );
  if (!found) {
    throw new GitHubUnavailable(
      `${owner}/${repo}@${branch} is not visible to the configured token, or the branch does not exist`
    );
  }
  repoReachableUntil = Date.now() + 10 * 60_000;
}
