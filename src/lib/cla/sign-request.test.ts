import type { ClaSession } from './session.ts';
import { decodePng, parseSignRequest } from './sign-request.ts';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const session: ClaSession = {
  login: 'octocat',
  githubId: 1,
  name: '',
  company: '',
  emails: ['Mona@Example.com', 'work@example.com'],
  exp: Date.now() + 60_000,
};

const valid = {
  name: '  Mona   Lisa ',
  title: '',
  company: 'GitHub',
  email: 'mona@example.com',
  signature: { kind: 'type', text: 'Mona Lisa' },
  agree: true,
};

/** The smallest PNG header that passes the checks: the signature, then IHDR. */
function png(width: number, height: number) {
  const bytes = Buffer.alloc(64);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes);
  bytes.write('IHDR', 12);
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return `data:image/png;base64,${bytes.toString('base64')}`;
}

describe('parseSignRequest', () => {
  test('accepts a typed signature, tidying the text', () => {
    const parsed = parseSignRequest(valid, session);
    assert.ok(parsed.ok);
    assert.equal(parsed.value.name, 'Mona Lisa');
    // GitHub's spelling of the address, not the form's.
    assert.equal(parsed.value.email, 'Mona@Example.com');
    assert.deepEqual(parsed.value.signature, { kind: 'type', text: 'Mona Lisa' });
  });

  test('normalizes to NFC, so the PDF font finds one glyph per letter', () => {
    const parsed = parseSignRequest({ ...valid, name: 'Zoe\u0308' }, session);
    assert.ok(parsed.ok);
    assert.equal(parsed.value.name, 'Zoë');
  });

  test('refuses an address GitHub has not verified for this account', () => {
    assert.deepEqual(parseSignRequest({ ...valid, email: 'someone@else.com' }, session), {
      ok: false,
      field: 'email',
      error: 'Choose one of the email addresses GitHub has verified for you.',
    });
  });

  test('requires agreement, a name and a signature', () => {
    for (const [change, field] of [
      [{ agree: false }, 'agree'],
      [{ name: '   ' }, 'name'],
      [{ signature: { kind: 'type', text: '' } }, 'signature'],
    ] as const) {
      const parsed = parseSignRequest({ ...valid, ...change }, session);
      assert.equal(parsed.ok, false);
      assert.equal(!parsed.ok && parsed.field, field);
    }
  });

  test('refuses control characters and overlong fields', () => {
    assert.equal(parseSignRequest({ ...valid, title: 'a\u0007b' }, session).ok, false);
    assert.equal(parseSignRequest({ ...valid, company: 'x'.repeat(101) }, session).ok, false);
  });

  test('accepts a drawn signature as PNG bytes', () => {
    const parsed = parseSignRequest(
      { ...valid, signature: { kind: 'draw', png: png(400, 100) } },
      session
    );
    assert.ok(parsed.ok);
    assert.equal(parsed.value.signature.kind, 'draw');
  });
});

describe('decodePng', () => {
  test('refuses anything that is not a PNG of a sensible size', () => {
    assert.equal(typeof decodePng('not base64!'), 'string');
    assert.equal(typeof decodePng(Buffer.from('GIF89a'.padEnd(40)).toString('base64')), 'string');
    assert.equal(typeof decodePng(png(2, 2)), 'string');
    assert.equal(typeof decodePng(png(9000, 100)), 'string');
    assert.equal(typeof decodePng('A'.repeat(400 * 1024)), 'string');
    assert.ok(decodePng(png(400, 100)) instanceof Uint8Array);
  });
});
