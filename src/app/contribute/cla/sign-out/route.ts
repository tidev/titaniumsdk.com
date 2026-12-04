import { requestOrigin } from '@/lib/cla/server';
import { COOKIE_PATH, SESSION_COOKIE } from '@/lib/cla/session';
import { NextResponse } from 'next/server';

/**
 * `POST /contribute/cla/sign-out`: forgets the session and returns to the page
 * (TI-105). A POST, from a form, so a link or a prefetch can't sign anybody out.
 */
export async function POST(request: Request) {
  const res = NextResponse.redirect(new URL(COOKIE_PATH, requestOrigin(request)), 303);
  res.cookies.delete({ name: SESSION_COOKIE, path: COOKIE_PATH });
  return res;
}
