import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * The CLA pages' sign-in session (TI-105).
 *
 * Everything the signing flow needs to know about the person, captured from
 * GitHub once at sign-in and carried in one signed, httpOnly cookie. Nothing
 * is stored on the server, and GitHub's access token is thrown away as soon as
 * it has been used: the site never acts on anybody's behalf.
 *
 * Signed, not encrypted. The only person who can read the cookie is the one it
 * describes, and it holds nothing they didn't just give us.
 */

export interface ClaSession {
  login: string;
  githubId: number;
  /** The name on their GitHub profile, to prefill the form. May be empty. */
  name: string;
  /** The company on their GitHub profile, to prefill the form. May be empty. */
  company: string;
  /** Their verified email addresses, primary first. */
  emails: string[];
  /** Expiry, in milliseconds since the epoch. */
  exp: number;
}

export const SESSION_COOKIE = 'cla_session';
export const STATE_COOKIE = 'cla_oauth_state';

/** Every CLA route lives under here, and the cookies go no further. */
export const COOKIE_PATH = '/contribute/cla';

/** Eight hours: a working day, and well inside the ticket's one-day limit. */
export const SESSION_TTL = 8 * 60 * 60_000;

/**
 * The key both cookies are signed with, or `null` when signing in isn't set
 * up. At least 32 characters, so a short placeholder can't slip through.
 */
export function sessionSecret(): string | null {
  const secret = process.env.CLA_SESSION_SECRET;
  return secret && secret.length >= 32 ? secret : null;
}

function mac(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload).digest('base64url');
}

/** `payload.signature`, both base64url. */
export function sealSession(session: ClaSession, secret: string): string {
  const payload = Buffer.from(JSON.stringify(session)).toString('base64url');
  return `${payload}.${mac(payload, secret)}`;
}

/** The session in a cookie value, or `null` if it is forged, malformed or expired. */
export function openSession(
  value: string | undefined,
  secret: string,
  now = Date.now()
): ClaSession | null {
  if (!value) return null;
  const [payload, signature, ...rest] = value.split('.');
  if (!payload || !signature || rest.length) return null;

  const expected = Buffer.from(mac(payload, secret));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;

  try {
    const session = JSON.parse(Buffer.from(payload, 'base64url').toString()) as ClaSession;
    if (typeof session.exp !== 'number' || session.exp <= now) return null;
    if (typeof session.login !== 'string' || !Array.isArray(session.emails)) return null;
    return session;
  } catch {
    return null;
  }
}
