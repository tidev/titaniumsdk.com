import {
  COOKIE_PATH,
  openSession,
  SESSION_COOKIE,
  sessionSecret,
  type ClaSession,
} from './session.ts';
import { cookies } from 'next/headers';

/**
 * The parts of the CLA flow that need Next's request APIs. Kept apart from
 * the rest of `lib/cla`, which runs under `node --test` without Next.
 */

/** The signed-in person, or `null`. */
export async function currentSession(): Promise<ClaSession | null> {
  const secret = sessionSecret();
  if (!secret) return null;
  return openSession((await cookies()).get(SESSION_COOKIE)?.value, secret);
}

/**
 * The origin a request was made to, as the browser saw it.
 *
 * Behind a reverse proxy, which is how the site runs in production,
 * `request.url` names the container rather than the public host, so the
 * forwarded headers come first. Only used to build GitHub's `redirect_uri`,
 * which GitHub checks against the app's registered callback URLs, so a forged
 * header leads nowhere.
 */
export function requestOrigin(request: Request): string {
  const url = new URL(request.url);
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? url.host;
  const proto = request.headers.get('x-forwarded-proto') ?? url.protocol.replace(/:$/, '');
  return `${proto.split(',')[0].trim()}://${host.split(',')[0].trim()}`;
}

/** Where GitHub sends people back to. Must be registered on the OAuth app. */
export function callbackUrl(request: Request): string {
  return `${requestOrigin(request)}${COOKIE_PATH}/callback`;
}

/**
 * Options for both CLA cookies. `secure` everywhere but plain-HTTP localhost,
 * so local development works without a certificate.
 */
export function cookieOptions(request: Request, maxAgeSeconds: number) {
  return {
    httpOnly: true,
    secure: requestOrigin(request).startsWith('https:'),
    sameSite: 'lax' as const,
    path: COOKIE_PATH,
    maxAge: maxAgeSeconds,
  };
}
