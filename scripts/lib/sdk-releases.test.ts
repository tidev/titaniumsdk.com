import { channelize, type GhRelease } from './sdk-releases.ts';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const release = (id: number, name: string, extra: string[] = []): GhRelease => ({
  id,
  published_at: '2026-12-02T17:53:28Z',
  html_url: `https://github.com/tidev/titanium-sdk/releases/tag/${name.replaceAll('.', '_')}`,
  assets: [...['linux', 'osx', 'win32'].map((os) => `mobilesdk-${name}-${os}.zip`), ...extra].map(
    (n) => ({ name: n, size: 1, browser_download_url: `https://example.test/${n}` })
  ),
});

describe('channelize', () => {
  test('keeps a release the list missed when /releases/latest has it', () => {
    const list = [release(2, '14.0.0.GA'), release(1, '13.4.1.GA')];
    const latest = release(3, '14.0.1.GA');
    const { ga } = channelize([...list, latest]);
    assert.deepEqual(
      ga.map((r) => r.name),
      ['14.0.1.GA', '14.0.0.GA', '13.4.1.GA']
    );
  });

  test('counts a release once when both sources return it', () => {
    const latest = release(3, '14.0.1.GA');
    const { ga } = channelize([latest, release(2, '14.0.0.GA'), latest]);
    assert.deepEqual(
      ga.map((r) => r.name),
      ['14.0.1.GA', '14.0.0.GA']
    );
  });

  test('sorts into channels and keeps only SDK zips as assets', () => {
    const out = channelize([
      release(1, '14.0.0.RC', ['checksums.txt']),
      release(2, '13.0.0.Beta'),
      { ...release(3, 'x'), assets: [] },
    ]);
    assert.deepEqual(
      out.rc.map((r) => r.assets.map((a) => a.os)),
      [['linux', 'osx', 'win32']]
    );
    assert.equal(out.beta.length, 1);
    assert.equal(out.ga.length, 0);
  });
});
