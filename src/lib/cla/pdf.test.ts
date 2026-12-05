import { COUNTERSIGNER, renderSignedCla, unsupportedCharacters } from './pdf.ts';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, test } from 'node:test';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

/** Every line of text on the signature page, as a reader would extract it. */
async function signaturePageText(bytes: Uint8Array): Promise<string> {
  const doc = await getDocument({
    data: bytes,
    // The template's own fonts are standard ones, which pdf.js loads from here in Node.
    standardFontDataUrl: 'node_modules/pdfjs-dist/standard_fonts/',
    // Quiet about the TrueType hinting it doesn't run. Text extraction doesn't need it.
    verbosity: 0,
  }).promise;
  const page = await doc.getPage(doc.numPages);
  const content = await page.getTextContent();
  return content.items.map((item) => ('str' in item ? item.str : '')).join('\n');
}

const signer = {
  login: 'octocat',
  name: 'Łukasz Żółć-Müller',
  title: 'Инженер',
  company: 'Ωmega',
  email: 'lukasz@example.com',
  signedAt: new Date('2026-12-04T23:30:00Z'),
};

describe('renderSignedCla', () => {
  test('fills in both signature blocks, in any Latin, Greek or Cyrillic name', async () => {
    const pdf = await renderSignedCla({
      ...signer,
      signature: { kind: 'type', text: 'Łukasz Müller' },
    });
    const text = await signaturePageText(pdf);
    for (const expected of [
      signer.name,
      signer.title,
      signer.company,
      signer.email,
      signer.login,
      'Łukasz Müller',
      COUNTERSIGNER.name,
      COUNTERSIGNER.email,
      // In UTC, whatever the server's time zone.
      '4 December 2026',
    ]) {
      assert.ok(text.includes(expected), `missing ${expected}`);
    }
  });

  test('stamps a drawn signature', async () => {
    const png = await readFile('src/lib/cla/assets/countersignature.png');
    const pdf = await renderSignedCla({ ...signer, signature: { kind: 'draw', png } });
    assert.ok(pdf.length > 1000);
  });
});

describe('unsupportedCharacters', () => {
  test('names the characters the fonts cannot draw', async () => {
    assert.deepEqual(await unsupportedCharacters('Łukasz Ωμέγα Привет', 'body'), []);
    assert.deepEqual(await unsupportedCharacters('李 小龙', 'body'), ['李', '小', '龙']);
    assert.deepEqual(await unsupportedCharacters('Ωμ', 'signature'), ['Ω', 'μ']);
  });
});
