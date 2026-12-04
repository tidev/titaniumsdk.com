import { authorizeUrl, oauthApp } from '@/lib/cla/oauth';
import { callbackUrl, cookieOptions } from '@/lib/cla/server';
import { sessionSecret, STATE_COOKIE } from '@/lib/cla/session';
import { NextResponse } from 'next/server';
import { randomBytes } from 'node:crypto';

/**
 * `GET /contribute/cla/sign-in`: off to GitHub to sign in (TI-105).
 *
 * Sets a random `state` in a short-lived cookie and sends the same value to
 * GitHub, which hands it back to `./callback`. A callback whose `state`
 * doesn't match the cookie didn't start here, and is refused.
 */
export async function GET(request: Request) {
  const app = oauthApp();
  if (!app || !sessionSecret()) {
    return new Response('Signing in with GitHub is not set up on this server.', { status: 503 });
  }

  const state = randomBytes(24).toString('base64url');
  const res = NextResponse.redirect(authorizeUrl(app, callbackUrl(request), state));
  res.cookies.set(STATE_COOKIE, state, cookieOptions(request, 10 * 60));
  res.headers.set('Cache-Control', 'no-store');
  return res;
}
