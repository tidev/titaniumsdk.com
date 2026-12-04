import { agreementDate } from './date.ts';
import { CLA_VERSION } from './store.ts';
import fontkit from '@pdf-lib/fontkit';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PDFDocument, type PDFFont, type PDFPage } from 'pdf-lib';

/**
 * Renders a signed CLA: the 1.2 template with both signature blocks filled in
 * (TI-106).
 *
 * Ported from tidev-www's `createPDF`, with its coordinates, and without its
 * last step. That one sealed the PDF with the old site's TLS certificate, from
 * Java. A TLS certificate isn't trusted for documents, so the seal proved only
 * that the file hadn't changed, and the record's SHA-256, committed to git,
 * proves the same thing. See TI-102.
 *
 * The text is set in IBM Plex Sans rather than the old Courier, because
 * pdf-lib's built-in fonts only cover Windows-1252 and a name like "Łukasz"
 * would throw. Plex covers Latin, Greek and Cyrillic. Typed signatures are set
 * in Hurricane, the script the old site used, as text rather than a picture.
 *
 * The files are read from disk at request time, from the project root, which
 * is the working directory in dev, in tests and in the standalone server.
 * Each path is a literal in its own `join(process.cwd(), ...)`, because that
 * is the form the build's file tracer can follow: it ships these four files
 * with the route. A path passed in as a variable makes it ship the whole
 * repository instead.
 */
const CLA_FILES = {
  template: () => readFile(join(process.cwd(), 'public/contribute/cla/CONTRIBUTOR_CLA_1.2.pdf')),
  bodyFont: () => readFile(join(process.cwd(), 'src/lib/cla/assets/IBMPlexSans-Regular.ttf')),
  signatureFont: () => readFile(join(process.cwd(), 'src/lib/cla/assets/Hurricane-Regular.ttf')),
  countersignature: () => readFile(join(process.cwd(), 'src/lib/cla/assets/countersignature.png')),
};

/**
 * TiDev's side of the agreement, stamped on every copy.
 *
 * As the old site had it. TI-106 asks for these to be confirmed before signing
 * goes live: the person, their title, the contact address, and that they're
 * happy to have their signature applied automatically.
 */
export const COUNTERSIGNER = {
  name: 'Joshua Lambert',
  title: 'Board Chairman',
  company: 'TiDev, Inc.',
  email: 'tidev@smalltownhosting.com',
};

export type Signature = { kind: 'draw'; png: Uint8Array } | { kind: 'type'; text: string };

export interface Signer {
  login: string;
  name: string;
  title: string;
  company: string;
  email: string;
  signature: Signature;
  signedAt: Date;
}

let fonts: Promise<{ body: Uint8Array; signature: Uint8Array }> | undefined;
function loadFonts() {
  fonts ??= Promise.all([CLA_FILES.bodyFont(), CLA_FILES.signatureFont()]).then(
    ([body, signature]) => ({ body, signature })
  );
  return fonts;
}

/**
 * The characters in `text` that the PDF's font can't draw, deduplicated.
 *
 * Checked before rendering, so the form can say which ones and why. Empty when
 * the text can be set.
 */
export async function unsupportedCharacters(
  text: string,
  font: 'body' | 'signature'
): Promise<string[]> {
  const face = fontkit.create(Buffer.from((await loadFonts())[font]));
  const missing = new Set<string>();
  for (const char of text) {
    if (/\s/.test(char)) continue;
    if (!face.hasGlyphForCodePoint(char.codePointAt(0)!)) missing.add(char);
  }
  return [...missing];
}

/** The signature page is the template's fifth. Coordinates are from its top-left, in points. */
const SIGNATURE_PAGE = 4;
const TIDEV_X = 80;
const SIGNER_X = 314;
const COLUMN_WIDTH = 210;
/**
 * Where signatures sit: on the line at `y`, up to this size. TiDev's is kept
 * at the old site's 20 points high. A drawn signature gets 34, which is the
 * room between the line and the column heading, because a signature drawn
 * with a finger is mostly empty space and shrinks a lot to fit.
 */
const SIGNATURE_BOX = { y: 188, width: 210, height: 34 };
const COUNTERSIGNATURE_HEIGHT = 20;
const ROWS = { name: 248, title: 306, company: 364, email: 422, date: 480, login: 538 };
const TEXT_SIZE = 10;

export async function renderSignedCla(signer: Signer): Promise<Uint8Array> {
  const [template, countersignature, { body, signature }] = await Promise.all([
    CLA_FILES.template(),
    CLA_FILES.countersignature(),
    loadFonts(),
  ]);

  const doc = await PDFDocument.load(template);
  doc.registerFontkit(fontkit);
  const bodyFont = await doc.embedFont(body, { subset: true });
  const page = doc.getPage(SIGNATURE_PAGE);
  const top = page.getHeight();
  const date = agreementDate(signer.signedAt);

  const text = (x: number, y: number, value: string) =>
    drawFitted(page, bodyFont, value, x, top - y, TEXT_SIZE, COLUMN_WIDTH);

  await drawPng(
    doc,
    page,
    countersignature,
    TIDEV_X,
    top - SIGNATURE_BOX.y,
    COUNTERSIGNATURE_HEIGHT
  );
  text(TIDEV_X, ROWS.name, COUNTERSIGNER.name);
  text(TIDEV_X, ROWS.title, COUNTERSIGNER.title);
  text(TIDEV_X, ROWS.company, COUNTERSIGNER.company);
  text(TIDEV_X, ROWS.email, COUNTERSIGNER.email);
  text(TIDEV_X, ROWS.date, date);

  if (signer.signature.kind === 'draw') {
    await drawPng(
      doc,
      page,
      signer.signature.png,
      SIGNER_X + 2,
      top - SIGNATURE_BOX.y,
      SIGNATURE_BOX.height
    );
  } else {
    const script = await doc.embedFont(signature, { subset: true });
    // Hurricane's capitals and loops reach well above its cap height, so it is
    // set larger than the box and allowed to overhang it, as a pen would.
    drawFitted(
      page,
      script,
      signer.signature.text,
      SIGNER_X + 2,
      top - SIGNATURE_BOX.y + 3,
      26,
      SIGNATURE_BOX.width
    );
  }
  text(SIGNER_X, ROWS.name, signer.name);
  text(SIGNER_X, ROWS.title, signer.title);
  text(SIGNER_X, ROWS.company, signer.company);
  text(SIGNER_X, ROWS.email, signer.email);
  text(SIGNER_X, ROWS.date, date);
  text(SIGNER_X, ROWS.login, signer.login);

  doc.setTitle('TiDev Contributor License Agreement');
  doc.setSubject(`Version ${CLA_VERSION}, signed by ${signer.login}`);
  doc.setAuthor('TiDev, Inc.');
  doc.setCreator('https://titaniumsdk.com/contribute/cla');
  doc.setProducer('titaniumsdk.com');
  doc.setCreationDate(signer.signedAt);
  doc.setModificationDate(signer.signedAt);

  return doc.save();
}

/** Draws `value` at `size`, or smaller if that's what it takes to fit `width`. */
function drawFitted(
  page: PDFPage,
  font: PDFFont,
  value: string,
  x: number,
  y: number,
  size: number,
  width: number
) {
  if (!value) return;
  const natural = font.widthOfTextAtSize(value, size);
  const fitted = natural > width ? Math.max(5, (size * width) / natural) : size;
  page.drawText(value, { x, y, size: fitted, font });
}

/** Draws a PNG on the signature line, scaled to fit the box and keeping its proportions. */
async function drawPng(
  doc: PDFDocument,
  page: PDFPage,
  png: Uint8Array,
  x: number,
  y: number,
  height: number
) {
  const image = await doc.embedPng(png);
  const scale = Math.min(SIGNATURE_BOX.width / image.width, height / image.height);
  page.drawImage(image, { x, y, width: image.width * scale, height: image.height * scale });
}
