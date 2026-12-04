import type { Signature } from './pdf.ts';
import type { ClaSession } from './session.ts';
import { z } from 'zod';

/**
 * What the signing form sends, checked before anything is rendered or stored
 * (TI-106).
 *
 * Every rule a person can break comes back as a sentence they can act on, and
 * names the field, so the form can put it next to the right input.
 */

/** A drawn signature's PNG, at most this many bytes once decoded. */
export const MAX_SIGNATURE_BYTES = 256 * 1024;

const text = (max: number) =>
  z
    .string()
    .transform((value) => value.normalize('NFC').trim().replace(/\s+/g, ' '))
    .refine((value) => value.length <= max, `Keep it to ${max} characters.`)
    .refine((value) => !/\p{Cc}/u.test(value), 'Remove the control characters.');

const body = z.object({
  name: text(100).refine((value) => value.length > 0, 'Enter your full name.'),
  title: text(100).default(''),
  company: text(100).default(''),
  email: z.string(),
  signature: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('draw'), png: z.string() }),
    z.object({
      kind: z.literal('type'),
      text: text(100).refine((value) => value.length > 0, 'Type your signature.'),
    }),
  ]),
  agree: z.literal(true, 'Tick the box to confirm you agree to the CLA.'),
});

export interface SignDetails {
  name: string;
  title: string;
  company: string;
  email: string;
  signature: Signature;
}

export type Parsed = { ok: true; value: SignDetails } | { ok: false; field: string; error: string };

export function parseSignRequest(input: unknown, session: ClaSession): Parsed {
  const result = body.safeParse(input);
  if (!result.success) {
    const issue = result.error.issues[0];
    const field = String(issue.path[0] ?? 'form');
    // Zod's own wording for a missing or mistyped field is for programmers. The
    // form always sends every field, so seeing one means a client we didn't write.
    const error =
      issue.code === 'custom' || field === 'agree' ? issue.message : `Check the ${field} field.`;
    return { ok: false, field, error };
  }

  const { name, title, company, email, signature } = result.data;

  // Only an address GitHub has verified for this account. The session holds
  // them as GitHub reported them; match case-insensitively and keep GitHub's.
  const verified = session.emails.find((e) => e.toLowerCase() === email.trim().toLowerCase());
  if (!verified) {
    return {
      ok: false,
      field: 'email',
      error: 'Choose one of the email addresses GitHub has verified for you.',
    };
  }

  if (signature.kind === 'type') {
    return { ok: true, value: { name, title, company, email: verified, signature } };
  }

  const png = decodePng(signature.png);
  if (typeof png === 'string') return { ok: false, field: 'signature', error: png };
  return {
    ok: true,
    value: { name, title, company, email: verified, signature: { kind: 'draw', png } },
  };
}

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/**
 * A drawn signature's bytes, or why they won't do.
 *
 * Accepts base64 with or without a `data:image/png;base64,` prefix, which is
 * what `canvas.toDataURL()` gives. Checks the PNG signature and the size in
 * its header here; pdf-lib checks the rest when it embeds it.
 */
export function decodePng(data: string): Uint8Array | string {
  const base64 = data.replace(/^data:image\/png;base64,/, '');
  if (!/^[A-Za-z\d+/]*={0,2}$/.test(base64)) return 'The signature is not a PNG image.';
  if ((base64.length * 3) / 4 > MAX_SIGNATURE_BYTES)
    return 'The signature image is too large. Clear it and draw it again.';

  const bytes = new Uint8Array(Buffer.from(base64, 'base64'));
  if (bytes.length < 33 || PNG_MAGIC.some((b, i) => bytes[i] !== b))
    return 'The signature is not a PNG image.';

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  if (width < 8 || height < 4) return 'Draw your signature before signing.';
  if (width > 4000 || height > 2000)
    return 'The signature image is too large. Clear it and draw it again.';
  return bytes;
}
