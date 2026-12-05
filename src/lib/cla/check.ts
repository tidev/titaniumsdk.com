import { GitHubUnavailable, listFiles } from './github.ts';
import { findRecord, normalizeLogin, signersIn } from './store.ts';

/**
 * Who has signed the TiDev Contributor License Agreement.
 *
 * `tidev/tidev-cla-action` asks this on every pull request across the org, by
 * way of `/contribute/cla/check/<username>`. The answer comes from
 * `tidev/cla-signatures`, the private repository the signing page writes to,
 * so somebody who has just signed passes as soon as they re-run the check.
 *
 * Every answer comes from one list of signers, kept in memory and read from
 * the repository's file list, rather than from a GitHub request per name. The
 * check is public, and every made-up name would otherwise cost a request: a
 * script asking about random names could spend the token's whole hourly
 * allowance, and every pull request in the org would then fail its check as
 * an outage. With the list, the cost doesn't depend on traffic. It is
 * re-read at most once every ten seconds, and GitHub doesn't count the re-read
 * against the limit unless somebody has signed in the meantime.
 *
 * A list up to a minute old answers "yes". A "no" re-reads a list over ten
 * seconds old first, so somebody who has just signed passes on their re-run,
 * whichever server answers it. The list is per server process.
 *
 * Throws `GitHubUnavailable` when the repository can't be asked and the list
 * on hand can't say yes. The route turns that into a 503, which the action
 * reports as an outage rather than telling somebody who signed that they
 * haven't.
 */

/** A list this old still answers "yes". */
const FRESH = 60_000;
/** A list this old is re-read before answering "no". Also the wait after a failed read. */
const RECHECK = 10_000;

interface Signers {
  logins: Set<string>;
  etag: string | null;
  truncated: boolean;
  /** When the read that produced it started. */
  readAt: number;
}

let signers: Signers | undefined;
let reading: Promise<Signers> | undefined;
let failed: { at: number; error: unknown } | undefined;

/** Forgets the list. For tests. */
export function clearCheckCache() {
  signers = undefined;
  reading = undefined;
  failed = undefined;
}

/**
 * Counts somebody who has just signed, on this server, without waiting for the
 * next read. Other servers find them on their next "no".
 */
export function rememberSigner(username: string) {
  const login = normalizeLogin(username);
  if (login) signers?.logins.add(login);
}

/**
 * Whether `username` has a CLA on file.
 *
 * GitHub logins are case-insensitive, and the action lowercases before asking,
 * but a caller that does not should get the same answer.
 */
export async function hasSignedCLA(username: string): Promise<boolean> {
  const login = normalizeLogin(username);
  if (!login) return false;

  let list: Signers;
  try {
    list = await currentSigners(FRESH);
    if (list.logins.has(login)) return true;
    list = await currentSigners(RECHECK);
  } catch (err) {
    // Nobody stops having signed, so a yes the last list gave still stands.
    if (signers?.logins.has(login)) return true;
    throw err;
  }
  if (list.logins.has(login)) return true;

  // An incomplete list can only say yes. Somebody it doesn't show is looked up
  // on their own, which is what every check cost before the list.
  if (list.truncated) return Boolean(await findRecord(login));
  return false;
}

/** The list, re-read first if it's older than `maxAge`. One read at a time. */
async function currentSigners(maxAge: number): Promise<Signers> {
  if (signers && Date.now() - signers.readAt < maxAge) return signers;
  // A failed read isn't retried straight away, so a flood of checks during an
  // outage doesn't turn into a flood of requests to GitHub.
  if (failed && Date.now() - failed.at < RECHECK) throw failed.error;
  reading ??= read().finally(() => {
    reading = undefined;
  });
  return reading;
}

async function read(): Promise<Signers> {
  const readAt = Date.now();
  const previous = signers;
  try {
    const files = await listFiles(previous?.etag ?? undefined);
    failed = undefined;
    if (!files && previous) {
      // Unchanged. The same set, so it keeps anything `rememberSigner` added.
      signers = { ...previous, readAt };
      return signers;
    }
    if (!files) throw new GitHubUnavailable('GitHub answered 304 to a request without an ETag');
    if (files.truncated) {
      console.warn('cla: the signatures tree is too big to list in one request; checks are slower');
    }
    signers = {
      logins: signersIn(files.paths),
      etag: files.etag,
      truncated: files.truncated,
      readAt,
    };
    return signers;
  } catch (error) {
    failed = { at: Date.now(), error };
    throw error;
  }
}
