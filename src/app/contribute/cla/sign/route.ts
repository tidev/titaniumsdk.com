import { rememberSigner } from '@/lib/cla/check';
import { agreementDate } from '@/lib/cla/date';
import { GitHubUnavailable } from '@/lib/cla/github';
import { renderSignedCla, unsupportedCharacters } from '@/lib/cla/pdf';
import { currentSession, requestOrigin } from '@/lib/cla/server';
import { parseSignRequest } from '@/lib/cla/sign-request';
import {
  AlreadySigned,
  CLA_VERSION,
  commitSignature,
  findRecord,
  type SignatureRecord,
} from '@/lib/cla/store';
import { createHash } from 'node:crypto';

/**
 * `POST /contribute/cla/sign`: signs the CLA (TI-106).
 *
 * Takes the form as JSON, renders the signed PDF, and commits it with its
 * record to `tidev/cla-signatures` in one commit. Answers with the record's
 * date, or with `{ error, field }` for the form to show.
 *
 * Who is signing comes from the session alone. The body can't name anyone.
 */

/** A drawn signature at its limit is about 340 KB of base64. The rest is small. */
const MAX_BODY = 400 * 1024;

export async function POST(request: Request) {
  const session = await currentSession();
  if (!session) return fail(401, 'Your session has ended. Sign in with GitHub again.');

  // A cross-site form post doesn't carry the SameSite=Lax session cookie, so it
  // stops above. This catches anything that gets one sent anyway.
  const origin = request.headers.get('origin');
  if (origin && origin !== requestOrigin(request)) return fail(403, 'Sign from the CLA page.');

  const length = Number(request.headers.get('content-length') ?? 0);
  if (length > MAX_BODY)
    return fail(413, 'The signature image is too large. Clear it and draw it again.', 'signature');
  const raw = await request.text();
  if (raw.length > MAX_BODY)
    return fail(413, 'The signature image is too large. Clear it and draw it again.', 'signature');

  let input: unknown;
  try {
    input = JSON.parse(raw);
  } catch {
    return fail(400, 'The form could not be read. Reload the page and try again.');
  }

  const parsed = parseSignRequest(input, session);
  if (!parsed.ok) return fail(400, parsed.error, parsed.field);
  const details = parsed.value;

  for (const [field, value, font, label] of [
    ['name', details.name, 'body', 'your name'],
    ['title', details.title, 'body', 'your title'],
    ['company', details.company, 'body', 'your company'],
    ...(details.signature.kind === 'type'
      ? [['signature', details.signature.text, 'signature', 'a typed signature'] as const]
      : []),
  ] as const) {
    const missing = await unsupportedCharacters(value, font);
    if (missing.length) {
      const advice =
        field === 'signature'
          ? 'Type it in Latin letters, or draw it instead.'
          : 'Write it in Latin, Greek or Cyrillic letters.';
      return fail(
        400,
        `The agreement's font can't show ${missing.join(' ')} in ${label}. ${advice}`,
        field
      );
    }
  }

  try {
    if (await findRecord(session.login)) {
      return fail(409, 'You have already signed the CLA.');
    }

    const signedAt = new Date();
    const pdf = await renderSignedCla({ login: session.login, ...details, signedAt });
    const record: SignatureRecord = {
      login: session.login,
      githubId: session.githubId,
      name: details.name,
      title: details.title,
      company: details.company,
      email: details.email,
      signatureKind: details.signature.kind,
      claVersion: CLA_VERSION,
      signedAt: signedAt.toISOString(),
      pdfSha256: createHash('sha256').update(pdf).digest('hex'),
      source: 'titaniumsdk.com',
    };
    await commitSignature(record, pdf);
    rememberSigner(record.login);

    return Response.json(
      { signedAt: record.signedAt, date: agreementDate(signedAt), claVersion: CLA_VERSION },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    if (err instanceof AlreadySigned) return fail(409, 'You have already signed the CLA.');
    console.error(`cla: signing failed for ${session.login}`, err);
    if (err instanceof GitHubUnavailable) {
      return fail(
        503,
        'We could not save your signature just now. Nothing was signed. Try again in a few minutes.'
      );
    }
    // pdf-lib rejects a PNG it can't decode, which only a hand-made request sends.
    return fail(
      500,
      'Something went wrong, and nothing was signed. Try again, or ask in the community Slack.'
    );
  }
}

function fail(status: number, error: string, field = 'form') {
  return Response.json({ error, field }, { status, headers: { 'Cache-Control': 'no-store' } });
}
