import { appJwt } from './github.ts';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { describe, test } from 'node:test';

describe('appJwt', () => {
  test('is an RS256 token GitHub will accept for the app', () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    // As it usually arrives in an environment variable: one line, newlines escaped.
    const pem = privateKey
      .export({ type: 'pkcs1', format: 'pem' })
      .toString()
      .replace(/\n/g, '\\n');
    const now = Date.UTC(2026, 11, 4);
    const [header, payload, signature] = appJwt('12345', pem, now).split('.');

    assert.deepEqual(JSON.parse(Buffer.from(header, 'base64url').toString()), {
      alg: 'RS256',
      typ: 'JWT',
    });
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
    assert.equal(claims.iss, '12345');
    assert.equal(claims.iat, now / 1000 - 60);
    assert.ok(claims.exp - now / 1000 <= 600, 'GitHub refuses tokens over ten minutes');
    assert.ok(
      verify(
        'RSA-SHA256',
        Buffer.from(`${header}.${payload}`),
        publicKey,
        Buffer.from(signature, 'base64url')
      )
    );
  });
});
