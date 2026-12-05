import { GitHubUnavailable } from '@/lib/cla/github';
import { currentSession } from '@/lib/cla/server';
import { readSignedPdf } from '@/lib/cla/store';

/**
 * `GET /contribute/cla/download`: the signed-in person's own signed CLA
 * (TI-106).
 *
 * There is no way to name anybody else. The login comes from the session, not
 * from the URL.
 */
export async function GET() {
  const session = await currentSession();
  if (!session) return text('Sign in with GitHub on the CLA page to download your agreement.', 401);

  let pdf;
  try {
    pdf = await readSignedPdf(session.login);
  } catch (err) {
    if (!(err instanceof GitHubUnavailable)) throw err;
    console.error('cla: download failed', err);
    return text(
      'We could not reach the signed agreements just now. Try again in a few minutes.',
      503
    );
  }
  if (!pdf) return text('There is no signed CLA on file for this GitHub account.', 404);

  return new Response(pdf as Uint8Array<ArrayBuffer>, {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="TiDev-CLA-${session.login}.pdf"`,
      'Cache-Control': 'private, no-store',
    },
  });
}

function text(message: string, status: number) {
  return new Response(message, {
    status,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}
