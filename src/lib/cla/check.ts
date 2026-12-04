import { findRecord, normalizeLogin } from './store.ts';

/**
 * Who has signed the TiDev Contributor License Agreement.
 *
 * `tidev/tidev-cla-action` asks this on every pull request across the org, by
 * way of `/contribute/cla/check/<username>`. The answer comes from
 * `tidev/cla-signatures`, the private repository the signing page writes to,
 * so somebody who has just signed passes as soon as they re-run the check.
 *
 * A "yes" is remembered for ten minutes, because nobody stops having signed and
 * a busy pull request asks once per commit author per run. A "no" is never
 * remembered: it would fail a new signer's re-run until it expired. The memory
 * is per server process, which is all the caching this needs.
 *
 * Throws `GitHubUnavailable` when the repository can't be asked. The route
 * turns that into a 503, which the action reports as an outage rather than
 * telling somebody who signed that they haven't.
 */

const YES_TTL = 10 * 60_000;
const MAX_REMEMBERED = 2_000;
const signed = new Map<string, number>();

/** Forgets every remembered answer. For tests. */
export function clearCheckCache() {
  signed.clear();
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

  const until = signed.get(login);
  if (until !== undefined && until > Date.now()) return true;
  signed.delete(login);

  if (!(await findRecord(login))) return false;

  if (signed.size >= MAX_REMEMBERED) {
    // Oldest first: a Map iterates in insertion order.
    signed.delete(signed.keys().next().value!);
  }
  signed.set(login, Date.now() + YES_TTL);
  return true;
}
