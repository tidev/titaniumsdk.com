/**
 * Where things go on the CLA 1.2 signature page.
 *
 * Shared by the PDF renderer, which fills the page in, and the signing form,
 * which lays its fields over the same page on screen. Keeping one set of
 * numbers is what makes the form line up with what gets signed.
 *
 * Points, measured from the page's top-left corner, as the old site had them.
 * The page is US Letter.
 */

/** Zero-based: the template's fifth page. */
export const SIGNATURE_PAGE = 4;
export const PAGE_WIDTH = 612;
export const PAGE_HEIGHT = 792;

/** Where each column's text starts. */
export const TIDEV_X = 80;
export const SIGNER_X = 314;
/** How wide a value may be set before it's shrunk to fit. */
export const COLUMN_WIDTH = 210;

/**
 * The printed rule each contributor value sits on, measured from the
 * template. A little wider than the text column, which starts just inside it.
 */
export const SIGNER_LINE = { x: 310, width: 222 };

/**
 * Where signatures sit: on the line at `y`, up to this size. TiDev's is kept
 * at the old site's 20 points high. A drawn signature gets 34, which is the
 * room between the line and the column heading, because a signature drawn
 * with a finger is mostly empty space and shrinks a lot to fit.
 */
export const SIGNATURE_BOX = { y: 188, width: 210, height: 34 };
export const COUNTERSIGNATURE_HEIGHT = 20;

/** Each row's text baseline. The printed rule is about five points below it. */
export const ROWS = { name: 248, title: 306, company: 364, email: 422, date: 480, login: 538 };
export const TEXT_SIZE = 10;
