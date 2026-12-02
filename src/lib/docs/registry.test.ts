import { contentsOf } from './pool.ts';
import {
  docVersionFor,
  docVersionOf,
  latestSdkDocVersion,
  latestSdkVersion,
  MAIN,
  REGISTRY,
  resolveVersion,
  sdkDocSource,
  sdkDocVersions,
  sdkIndex,
  sdkMetadata,
  sdkTypeNames,
  sdkVersions,
} from './registry.ts';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { describe, test } from 'node:test';

/**
 * `sdkTypeNames` answers from the version manifest, not from the index.
 *
 * The manifest is what `apiTypeAt` already reads to find a type's document, so
 * a name it lists is exactly a name a page can be rendered for. The index is
 * twenty times the size and is validated against a schema on every parse; the
 * version switcher on a type page asks every version whether it has the type,
 * and on a cold serverless function that was twenty index parses before the
 * page could render.
 *
 * The saving is only correct while the two agree. Docgen writes both from one
 * pass, so they do - this is what notices if that stops being true, against
 * the versions actually on disk rather than a fixture.
 */
describe('sdkTypeNames', () => {
  test('names exactly the types the index has a page for, in every version', () => {
    const versions = sdkVersions();
    assert.ok(versions.length > 0, 'no compiled versions on disk');

    for (const version of versions) {
      const fromIndex = new Set((sdkIndex(version)?.types ?? []).map((t) => t.name));
      const names = sdkTypeNames(version);
      assert.deepEqual([...names].sort(), [...fromIndex].sort(), version);
    }
  });

  test('is the manifest, so a version without one has no types', () => {
    // Unknown to `sdkVersions`, so nothing else would ever ask; the point is
    // that the answer is an empty set rather than a throw.
    assert.equal(contentsOf(join(REGISTRY, 'sdk', 'no-such-version')), null);
    assert.equal(sdkTypeNames('no-such-version').size, 0);
  });
});

/**
 * The reference is addressed by minor line; storage stays per release.
 *
 * Over the real registry, because the property that matters is that every
 * compiled release is still reachable through exactly one line, and that a
 * line reads the newest of its releases. A fixture could only restate the code.
 */
describe('reference lines', () => {
  test('folds a version onto its line', () => {
    assert.equal(docVersionOf('14.0.1'), '14.0');
    assert.equal(docVersionOf('14.0'), '14.0');
    assert.equal(docVersionOf('13.10.2'), '13.10');
    assert.equal(docVersionOf(MAIN), MAIN);
  });

  test('every compiled release belongs to exactly one published line', () => {
    const lines = sdkDocVersions();
    assert.equal(new Set(lines).size, lines.length, 'a line is listed twice');
    for (const version of sdkVersions()) {
      assert.ok(lines.includes(docVersionOf(version)), version);
    }
  });

  test('a line reads its newest compiled release', () => {
    for (const line of sdkDocVersions()) {
      const source = sdkDocSource(line);
      assert.ok(source, line);
      const releases = sdkVersions().filter((v) => docVersionOf(v) === line);
      // `sdkVersions` is newest first, so the first of the line is the newest.
      assert.equal(source, releases[0], line);
      assert.equal(sdkIndex(line)?.counts.types, sdkIndex(source)?.counts.types, line);
      assert.equal(sdkMetadata(line)?.version, sdkMetadata(source)?.version, line);
    }
  });

  test('a superseded release still reads its own directory', () => {
    // Kept on disk and immutable; nothing shows it, but nothing should
    // silently read a different release when asked for it by name either.
    for (const version of sdkVersions()) {
      assert.equal(sdkDocSource(version), version);
      if (version !== MAIN) assert.equal(sdkMetadata(version)?.version, version);
    }
  });

  test("the latest line is the latest release's", () => {
    const latest = latestSdkVersion();
    assert.ok(latest);
    assert.equal(latestSdkDocVersion(), docVersionOf(latest));
    assert.equal(sdkDocSource(latestSdkDocVersion()!), latest);
  });

  test('routes resolve lines and refuse releases', () => {
    const latest = latestSdkVersion()!;
    assert.equal(resolveVersion(docVersionOf(latest)), docVersionOf(latest));
    assert.equal(resolveVersion('latest'), docVersionOf(latest));
    // Release addresses are redirected before a page sees them; rendering them
    // anyway would be a second copy of the line.
    assert.equal(resolveVersion(latest), null);
    assert.equal(resolveVersion('Titanium.UI.Window'), null);
  });

  test('a recorded release finds its line', () => {
    const latest = latestSdkVersion()!;
    assert.equal(docVersionFor(latest), docVersionOf(latest));
    assert.equal(docVersionFor('8.0.0'), null, 'no reference was compiled for 8.0');
  });
});
