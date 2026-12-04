import type { ClaSession } from './session.ts';
import { SESSION_TTL } from './session.ts';

/**
 * Signing in with GitHub, by hand (TI-105).
 *
 * The standard web flow: send the person to GitHub with a random `state`,
 * get a code back, trade it for a token, and read who they are. About a
 * hundred lines with no dependency, which was smaller than adopting an auth
 * library for one page.
 *
 * Works with an OAuth app or with a GitHub App's own sign-in; the endpoints
 * are the same. An OAuth app takes the scopes below. A GitHub App ignores them
 * and needs the "Email addresses: read" account permission instead.
 */

const SCOPES = 'read:user user:email';

export interface OAuthApp {
  clientId: string;
  clientSecret: string;
}

/** The OAuth app's credentials, or `null` when signing in isn't set up. */
export function oauthApp(): OAuthApp | null {
  const clientId = process.env.CLA_GITHUB_CLIENT_ID;
  const clientSecret = process.env.CLA_GITHUB_CLIENT_SECRET;
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

export function authorizeUrl(app: OAuthApp, redirectUri: string, state: string): string {
  const params = new URLSearchParams({
    client_id: app.clientId,
    redirect_uri: redirectUri,
    scope: SCOPES,
    state,
    allow_signup: 'true',
  });
  return `https://github.com/login/oauth/authorize?${params}`;
}

/** Trades the code GitHub sent back for an access token. */
export async function exchangeCode(
  app: OAuthApp,
  code: string,
  redirectUri: string
): Promise<string> {
  const res = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: app.clientId,
      client_secret: app.clientSecret,
      code,
      redirect_uri: redirectUri,
    }),
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  });
  // GitHub reports a bad code as a 200 with an `error` field.
  const body = (await res.json().catch(() => ({}))) as { access_token?: string; error?: string };
  if (!res.ok || !body.access_token) {
    throw new Error(`GitHub refused the code: ${body.error ?? res.status}`);
  }
  return body.access_token;
}

interface GitHubUser {
  login: string;
  id: number;
  name: string | null;
  company: string | null;
}

interface GitHubEmail {
  email: string;
  primary: boolean;
  verified: boolean;
}

async function api<T>(path: string, token: string): Promise<T> {
  const res = await fetch(`https://api.github.com${path}`, {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'titaniumsdk.com',
    },
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`GitHub answered ${res.status} for ${path}`);
  return (await res.json()) as T;
}

/** Who the token belongs to, as the session the CLA pages carry. */
export async function readProfile(token: string, now = Date.now()): Promise<ClaSession> {
  const [user, emails] = await Promise.all([
    api<GitHubUser>('/user', token),
    api<GitHubEmail[]>('/user/emails', token),
  ]);
  return {
    login: user.login.toLowerCase(),
    githubId: user.id,
    name: user.name?.trim() ?? '',
    company: profileCompany(user.company),
    emails: verifiedEmails(emails),
    exp: now + SESSION_TTL,
  };
}

/**
 * The addresses someone can sign with: verified by GitHub, primary first.
 *
 * GitHub's `noreply` addresses are verified too, but nobody can be reached at
 * one, and the point of the email on an agreement is to reach its signer.
 */
export function verifiedEmails(emails: GitHubEmail[]): string[] {
  return emails
    .filter((e) => e.verified && !/@users\.noreply\.github\.com$/i.test(e.email))
    .sort((a, b) => Number(b.primary) - Number(a.primary))
    .map((e) => e.email);
}

/**
 * The company from a GitHub profile, as a person would write it.
 *
 * People often put their employer's GitHub org there, `@tidev`, which GitHub
 * links. On an agreement it's just a name.
 */
export function profileCompany(company: string | null): string {
  return (company ?? '').trim().replace(/^@/, '');
}
