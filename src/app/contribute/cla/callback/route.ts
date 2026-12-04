import { exchangeCode, oauthApp, readProfile } from '@/lib/cla/oauth';
import { callbackUrl, cookieOptions, requestOrigin } from '@/lib/cla/server';
import {
  COOKIE_PATH,
  SESSION_COOKIE,
  SESSION_TTL,
  sealSession,
  sessionSecret,
  STATE_COOKIE,
} from '@/lib/cla/session';
import { NextResponse, type NextRequest } from 'next/server';
import { timingSafeEqual } from 'node:crypto';

/**
 * `GET /contribute/cla/callback`: where GitHub sends people back (TI-105).
 *
 * Checks `state`, trades the code for a token, reads the profile and verified
 * email addresses, and puts them in the session cookie. The token is dropped
 * here. Then back to the CLA page, at the form.
 *
 * Any failure lands on the page with `?signin=failed`, which says so, rather
 * than on an error page with nowhere to go.
 */
export async function GET(request: NextRequest) {
  const page = new URL(COOKIE_PATH, requestOrigin(request));
  const app = oauthApp();
  const secret = sessionSecret();
  const code = request.nextUrl.searchParams.get('code');
  const state = request.nextUrl.searchParams.get('state') ?? '';
  const expected = request.cookies.get(STATE_COOKIE)?.value ?? '';

  const fail = (reason: string) => {
    console.warn(`cla: sign-in failed: ${reason}`);
    page.searchParams.set('signin', 'failed');
    const res = NextResponse.redirect(page, 303);
    res.cookies.delete({ name: STATE_COOKIE, path: COOKIE_PATH });
    return res;
  };

  if (!app || !secret) return fail('not configured');
  // Someone who pressed Cancel on GitHub's page comes back with an error and no code.
  if (!code) return fail(request.nextUrl.searchParams.get('error') ?? 'no code');
  if (
    !expected ||
    state.length !== expected.length ||
    !timingSafeEqual(Buffer.from(state), Buffer.from(expected))
  ) {
    return fail('state mismatch');
  }

  let session;
  try {
    session = await readProfile(await exchangeCode(app, code, callbackUrl(request)));
  } catch (err) {
    return fail((err as Error).message);
  }

  page.hash = 'sign';
  const res = NextResponse.redirect(page, 303);
  res.cookies.delete({ name: STATE_COOKIE, path: COOKIE_PATH });
  res.cookies.set(
    SESSION_COOKIE,
    sealSession(session, secret),
    cookieOptions(request, SESSION_TTL / 1000)
  );
  res.headers.set('Cache-Control', 'no-store');
  return res;
}
