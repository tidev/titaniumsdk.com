import { hasSignedCLA } from '@/lib/cla/check';

/**
 * `GET /contribute/cla/check/<username>`: `{ "signed": true | false }`.
 *
 * The CLA status check every TiDev repository runs on its pull requests
 * (`tidev/tidev-cla-action`). The contract is the one tidev.io served at
 * `/api/cla/check/<username>`: a 200, with the answer in the body. The action
 * treats any other status as an outage, not as "not signed", so an unknown
 * name is a 200 with `false` rather than a 404.
 *
 * When the signatures repository can't be asked, this answers 503. Telling
 * somebody who signed that they haven't would be worse than an outage.
 *
 * Not under `/api`, which is where tidev.io had it: `next.config.ts` explains
 * why no route handler may live there in this repo.
 *
 * Never cached by HTTP. `hasSignedCLA` keeps its own list of signers, and
 * re-reads it before saying no. Nothing else may remember a "no": somebody who
 * has just signed would keep failing.
 */
export async function GET(_req: Request, ctx: RouteContext<'/contribute/cla/check/[username]'>) {
  const { username } = await ctx.params;
  const headers = { 'Cache-Control': 'no-store' };
  try {
    return Response.json({ signed: await hasSignedCLA(username) }, { headers });
  } catch (err) {
    console.error(`cla: check for ${username} failed`, err);
    return Response.json(
      { error: 'The CLA records could not be reached.' },
      { status: 503, headers }
    );
  }
}
