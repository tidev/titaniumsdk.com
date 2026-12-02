import {
  ApiIndexSchema,
  ApiTypeSchema,
  SdkVersionSchema,
  ToolchainSchema,
  type ApiIndex,
  type ApiType,
  type SdkVersion,
  type Toolchain,
} from '../registry/index.ts';
import { CONTENTS, contentsOf, poolPath } from './pool.ts';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Reads the compiled reference off the local filesystem.
 *
 * No network at build time, deliberately: that is what makes rebuilds fast and
 * preview deploys reproducible. Everything here resolves against `registry/`
 * in the repo.
 *
 * A compiled version directory has the same shape wherever it sits - the SDK's
 * `registry/sdk/<version>/` and a module's `registry/modules/<id>/<version>/`
 * both hold `metadata.json` and a `contents.json` naming what they carry. The
 * readers below take that directory; the SDK wrappers at the bottom and
 * `./modules.ts` are the two things that know where to find one.
 *
 * The documents themselves live in a shared content-addressed pool rather than
 * in the version directory - see `./pool.ts` for why.
 */

export const REGISTRY = join(process.cwd(), 'registry');
const SDK_DIR = join(REGISTRY, 'sdk');

/** The mutable tree, compiled from a repository's default branch. */
export const MAIN = 'main';

/** Newest first. `main` sorts last: it is a moving target, not a release. */
export function compareVersions(a: string, b: string): number {
  if (a === MAIN) return 1;
  if (b === MAIN) return -1;
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pb[i] ?? 0) - (pa[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

const cache = new Map<string, unknown>();
function readJson<T>(path: string, parse: (v: unknown) => T): T | null {
  if (cache.has(path)) return cache.get(path) as T;
  if (!existsSync(path)) return null;
  const value = parse(JSON.parse(readFileSync(path, 'utf8')));
  cache.set(path, value);
  return value;
}

// ------------------------------------------------------- one version directory

/** True when the directory carries a compiled reference rather than only metadata. */
export const hasApiIndex = (dir: string): boolean => existsSync(join(dir, CONTENTS));

export function apiIndexAt(dir: string): ApiIndex | null {
  const contents = contentsOf(dir);
  const path = contents && poolPath(dir, contents.index);
  return path ? readJson(path, (v) => ApiIndexSchema.parse(v)) : null;
}

export function apiTypeAt(dir: string, name: string): ApiType | null {
  // The name reaches this from a cross-reference or a URL segment, so it must
  // not be able to escape the pool. It no longer needs a pattern check to be
  // safe: the manifest is an allowlist of names this version actually compiled,
  // which is strictly narrower than any regex, and `poolPath` validates the
  // filename it maps to.
  const contents = contentsOf(dir);
  const entry = contents?.types[name];
  const path = entry ? poolPath(dir, entry) : null;
  return path ? readJson(path, (v) => ApiTypeSchema.parse(v)) : null;
}

/** What a compiled directory records about the checkout it was built from. */
export type CompiledSource = { repo?: string; ref?: string; commit?: string };

/**
 * A link to the source YAML on GitHub.
 *
 * Pinned to the commit when one was recorded, so it points at the file as it was
 * compiled rather than at whatever the branch holds now. Falls back to the ref,
 * and returns null when neither is known. Every source repository keeps its
 * apidoc at `apidoc/` - see scripts/docgen/sources.json - so the prefix is
 * fixed rather than carried per repo.
 */
export function blobUrl(source: CompiledSource | undefined, sourcePath: string): string | null {
  if (!source?.repo) return null;
  const at = source.commit ?? source.ref;
  if (!at) return null;
  return `https://github.com/${source.repo}/blob/${at}/apidoc/${sourcePath}`;
}

// ------------------------------------------------------------------------ SDK

/**
 * Version directories that actually carry compiled docs.
 *
 * Read once per process in production. Every reference read now goes through
 * `sdkDocSource`, which asks this, so a type page with dozens of cross-
 * references would otherwise list and stat ~60 directories for each of them.
 * The registry cannot change under a deployed build. `next dev` re-reads it,
 * so a compile shows up without a restart.
 */
export function sdkVersions(): string[] {
  if (versionsCache) return versionsCache;
  if (!existsSync(SDK_DIR)) return [];
  const found = readdirSync(SDK_DIR, { withFileTypes: true })
    .filter((e) => e.isDirectory() && hasApiIndex(join(SDK_DIR, e.name)))
    .map((e) => e.name)
    .sort(compareVersions);
  if (process.env.NODE_ENV === 'production') versionsCache = found;
  return found;
}

let versionsCache: string[] | undefined;

/**
 * The newest release whose reference has been compiled.
 *
 * Falls back to `main` when none has yet - which is the case until a release
 * is compiled. This names a release (`14.0.1`); `/docs/sdk` is addressed by
 * its line, which is `latestSdkDocVersion()`.
 */
export function latestSdkVersion(): string | null {
  const all = sdkVersions();
  return all.find((v) => v !== MAIN) ?? all[0] ?? null;
}

// ------------------------------------------------- the reference, per minor line

/**
 * The reference is published per minor line, not per release.
 *
 * A patch release never removes API, so the newest patch of a line documents
 * everything its earlier patches did: across every line with more than one
 * compiled patch, the newer one is identical, corrects the docs, or adds a
 * backported feature (14.0.1 added `Ti.UI.Android.RadioButtons`). Separate
 * references per patch were near-copies, and the older copy was the less
 * accurate one. `/docs/sdk/14.0` therefore shows the newest compiled patch of
 * 14.0, and the patch addresses redirect to it (see `next.config.ts`).
 *
 * Storage is unchanged. Each release is still compiled to its own immutable
 * `registry/sdk/<x.y.z>/`, and the release notes and compatibility pages stay
 * per patch, because those really do differ from one patch to the next. Only
 * the reference reads through the line.
 *
 * So there are two kinds of version string in this file. `sdkVersions()` and
 * `latestSdkVersion()` name releases (`14.0.1`). `sdkDocVersions()`,
 * `latestSdkDocVersion()` and `resolveVersion()` name what the reference is
 * addressed by (`14.0`, or `main`). The readers - `sdkIndex`, `sdkType`,
 * `sdkTypeNames`, `sdkMetadata` - take either.
 */

/** The line a version belongs to: `14.0.1` and `14.0` give `14.0`; `main` is its own. */
export function docVersionOf(version: string): string {
  if (version === MAIN) return MAIN;
  return version.split('.').slice(0, 2).join('.');
}

/** True for a release (`14.0.1`) rather than a line (`14.0`) or `main`. */
export const isPatchVersion = (version: string): boolean => /^\d+\.\d+\.\d+$/.test(version);

/** Every line the reference is published at, newest first, `main` last. */
export function sdkDocVersions(): string[] {
  return [...new Set(sdkVersions().map(docVersionOf))];
}

/**
 * The compiled release a version reads from.
 *
 * A line gives its newest compiled patch: `14.0` is `14.0.1`. A release that
 * was compiled gives itself, which is what keeps every patch directory
 * readable even though only the newest is shown. Null when neither applies.
 */
export function sdkDocSource(version: string): string | null {
  const all = sdkVersions();
  if (all.includes(version)) return version;
  return all.find((v) => docVersionOf(v) === version) ?? null;
}

/** The line `/docs/sdk` shows: the newest released one, or `main` before any. */
export function latestSdkDocVersion(): string | null {
  const latest = latestSdkVersion();
  return latest ? docVersionOf(latest) : null;
}

/**
 * What a reference URL segment names, or null when it names nothing.
 *
 * Strict on purpose: `14.0` and `latest` resolve, `14.0.1` does not. The patch
 * addresses are redirected before they reach a page, and a page that rendered
 * them anyway would be a second copy of the line under a URL nobody links.
 * Use `docVersionFor` to place a release someone recorded elsewhere.
 */
export function resolveVersion(requested: string): string | null {
  const resolved = requested === 'latest' ? latestSdkDocVersion() : requested;
  return resolved && sdkDocVersions().includes(resolved) ? resolved : null;
}

/** The published line for any version string, patch or not, or null if it has none. */
export function docVersionFor(version: string): string | null {
  return resolveVersion(docVersionOf(version));
}

/** The directory a version reads from: its own when compiled, else its line's newest. */
const sdkDir = (version: string): string => join(SDK_DIR, sdkDocSource(version) ?? version);

export const sdkIndex = (version: string): ApiIndex | null => apiIndexAt(sdkDir(version));

/** What this version was compiled from: repo, ref, and commit. */
export function sdkMetadata(version: string): SdkVersion | null {
  return readJson(join(sdkDir(version), 'metadata.json'), (v) => SdkVersionSchema.parse(v));
}

export const sourceUrl = (version: string, sourcePath: string): string | null =>
  blobUrl(sdkMetadata(version)?.source as CompiledSource | undefined, sourcePath);

/**
 * What this release declares it needs from the machine: Node, the JDK, Xcode,
 * the Android SDK. Written by `scripts/capture-toolchain.ts`.
 *
 * Null for a version captured before that script existed, which the caller has
 * to handle: the compatibility page states the versions it has rather than
 * inventing a row for one it does not.
 */
export function sdkToolchain(version: string): Toolchain | null {
  return readJson(join(SDK_DIR, version, 'toolchain.json'), (v) => ToolchainSchema.parse(v));
}

export const sdkType = (version: string, name: string): ApiType | null =>
  apiTypeAt(sdkDir(version), name);

/**
 * Every type name the SDK reference renders a page for, at one version.
 *
 * A module's cross-repo references are checked against this: docgen compiles one
 * repo at a time, so a module's `Titanium.UI.View` is only a name until someone
 * confirms the SDK still has a page for it.
 *
 * Read from the version's `contents.json` rather than from its index. The two
 * name the same types - `registry.test.ts` holds that invariant - and the
 * manifest is a 20KB file that is already parsed to reach anything else in
 * the version, while the index is 400KB and validated against a schema. The
 * version switcher on a type page asks this of every version, so the
 * difference was twenty index parses on a cold serverless function before
 * the page could render.
 */
export function sdkTypeNames(version: string): ReadonlySet<string> {
  const cached = sdkNames.get(version);
  if (cached) return cached;
  const names = new Set(Object.keys(contentsOf(sdkDir(version))?.types ?? {}));
  sdkNames.set(version, names);
  return names;
}

const sdkNames = new Map<string, Set<string>>();
