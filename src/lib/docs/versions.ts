import {
  MAIN,
  docVersionOf,
  latestSdkDocVersion,
  sdkDocSource,
  sdkDocVersions,
  sdkIndex,
  sdkTypeNames,
} from './registry.ts';

/**
 * What the SDK version switcher needs to know (TI-27).
 *
 * The version lives in the path - `/docs/sdk/13.4/Titanium.UI.Window` - so
 * switching version is a navigation, not client state. That is what makes a
 * pinned version linkable, and it means every destination can be worked out on
 * the server, including whether it exists.
 *
 * Which matters: the reference spans 12.5 to 14.0, and types come and go
 * across a year of releases. Offering a reader a link to a page that will 404
 * is worse than telling them the type is not in that version, so each option
 * carries whether the page is actually there and the switcher says so.
 *
 * Versions here are minor lines (`13.4`), not releases. See `docVersionOf`.
 */

export type VersionOption = {
  version: string;
  href: string;
  /** False when the current page has no equivalent at this version. */
  present: boolean;
  /** The newest compiled release. `main` is never this. */
  latest: boolean;
  /** `main` - compiled from the development branch, not a release. */
  unreleased: boolean;
};

/**
 * The one canonical address for a version's index or type page (TI-79).
 *
 * The unversioned path is canonical for the latest line: it is what the guides
 * link, what `latest` resolves to, and the copy that sits inside the
 * documentation. Every other line is canonical to itself, `main` included -
 * those are real, distinct pages rather than aliases of this one.
 *
 * Takes a release as readily as a line: `13.4.1` gives `/docs/sdk/13.4`, which
 * is where its reference lives now. That lets the release notes, the
 * compatibility pages and the downloads link a release's reference without
 * each knowing how the reference is addressed.
 */
export function canonicalPath(version: string, type?: string): string {
  const line = docVersionOf(version);
  const base = line === latestSdkDocVersion() ? '/docs/sdk' : `/docs/sdk/${line}`;
  return type ? `${base}/${type}` : base;
}

/**
 * How many minor lines of the reference are offered to search engines (TI-48).
 *
 * Self-canonical is not the same as worth indexing. Twenty-odd lines of 284
 * types is thousands of pages, and neighbouring lines differ by a handful of
 * them. Three lines back covers roughly a year of releases, which is as far as
 * anyone lands from a search rather than from a link they were given.
 */
export const INDEXED_LINES = 3;

/**
 * The pinned lines search engines are asked to keep.
 *
 * The most recent `INDEXED_LINES` minor lines. `main` is never one: it is
 * recompiled whenever the branch moves, so anything indexed from it describes
 * a tree that no longer exists.
 *
 * Takes the list so the rule can be tested without twenty directories on disk.
 * It must be sorted newest first, which is what `sdkDocVersions` returns.
 * Releases are accepted too and folded onto their lines, so four patches of
 * one line can never push an older line out.
 */
export function indexedVersions(versions: readonly string[] = sdkDocVersions()): string[] {
  const lines = new Set<string>();
  for (const version of versions) {
    if (version !== MAIN) lines.add(docVersionOf(version));
  }
  return [...lines].slice(0, INDEXED_LINES);
}

/**
 * Whether a version's pages should be indexed, rather than only served.
 *
 * The latest is always in, even when it is `main` - which it is until the first
 * release is compiled. Its pages canonicalise to the unversioned copy, and a
 * page that is `noindex` *and* canonical somewhere else asks a crawler for two
 * incompatible things.
 */
export function isIndexedVersion(version: string): boolean {
  const line = docVersionOf(version);
  // A release stands for its line only while it is the one the line shows.
  // `13.4.0`'s compatibility page is the same table as `13.4.1`'s with older
  // numbers, and the reference no longer has a `13.4.0` page at all.
  if (line !== version && sdkDocSource(line) !== version) return false;
  return line === latestSdkDocVersion() || indexedVersions().includes(line);
}

/**
 * Every published line, newest first, addressed for the page being read.
 *
 * @param type  the type on screen, if this is a type page rather than an index
 */
export function versionOptions(type?: string): VersionOption[] {
  const latest = latestSdkDocVersion();
  return sdkDocVersions().map((version) => {
    const present = !type || sdkTypeNames(version).has(type);
    return {
      version,
      // Somewhere that exists either way: a version that never had this type
      // sends the reader to that version's index rather than to a 404.
      // Canonical rather than raw, so picking "latest" lands on the unversioned
      // page rather than on a second copy of it.
      href: canonicalPath(version, present && type ? type : undefined),
      present,
      latest: version === latest,
      unreleased: version === MAIN,
    };
  });
}

/**
 * The newer line to point an older page at, or null when there is none.
 *
 * Null for the latest line itself, and for `main`: `main` is ahead of every
 * release, so telling someone reading it that 13.4 is newer would be wrong.
 */
export function newerVersion(
  current: string,
  type?: string
): { version: string; href: string } | null {
  const latest = latestSdkDocVersion();
  if (!latest || docVersionOf(current) === latest || current === MAIN) return null;
  const present = !type || sdkTypeNames(latest).has(type);
  return {
    version: latest,
    href: canonicalPath(latest, present && type ? type : undefined),
  };
}

/** True when the version, release or line, has a compiled reference to link to. */
export const isCompiled = (version: string): boolean => sdkIndex(version) !== null;
