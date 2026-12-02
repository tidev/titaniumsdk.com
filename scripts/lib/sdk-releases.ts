import { rcompare } from './github.ts';
import type { Build } from './registry-paths.ts';

/**
 * Turns GitHub releases into the registry's ga/rc/beta channel lists.
 *
 * Kept out of generate-builds.ts, which does its work at import time, so the
 * rules here can be tested without the network.
 */

export type GhAsset = { name: string; size: number; browser_download_url: string };
export type GhRelease = {
  id: number;
  assets: GhAsset[];
  published_at: string;
  html_url: string;
};

export const RELEASE_ASSET = /^mobilesdk-((\d+\.\d+\.\d+)\.(GA|RC|Beta)\d*)-(\w+)\.zip$/;

/**
 * Sorts releases into channels, newest first, each release counted once.
 *
 * The input is the list endpoint's pages plus `/releases/latest`, and the two
 * overlap almost always. They are both fetched because the list can lag
 * behind a publish: on 2026-12-02, 14.0.1.GA was missing from
 * `/repos/tidev/titanium-sdk/releases` 20+ minutes after it was published,
 * while `/releases/latest` and `/releases/tags/14_0_1_GA` already returned it.
 * The regen dispatched by that release ran in the gap and wrote a ga.json
 * without it. So duplicates are expected and dropped by release id.
 */
export function channelize(releases: Iterable<GhRelease>): Record<string, Build[]> {
  const out: Record<string, Build[]> = { ga: [], rc: [], beta: [] };
  const seen = new Set<number>();

  for (const release of releases) {
    if (seen.has(release.id)) continue;
    seen.add(release.id);

    // One asset identifies the release; the rest are its per-OS downloads.
    const identifying = release.assets.find((a) => RELEASE_ASSET.test(a.name));
    if (!identifying) continue;

    const [, name, version, channel] = identifying.name.match(RELEASE_ASSET)!;
    out[channel.toLowerCase()].push({
      name,
      version,
      date: release.published_at,
      url: release.html_url,
      assets: release.assets
        .filter((a) => RELEASE_ASSET.test(a.name))
        .map((a) => ({
          os: a.name.match(RELEASE_ASSET)![4],
          size: a.size,
          url: a.browser_download_url,
        })),
    });
  }

  for (const list of Object.values(out)) {
    list.sort((a, b) => rcompare(a.version, b.version));
  }
  return out;
}
