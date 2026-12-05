import { refusesCrawler } from './crawlers.ts';
import { latestSdkDocVersion, MAIN, sdkDocVersions, sdkVersions } from './docs/registry.ts';
import { versionsWithNotes } from './docs/release-notes.ts';
import { indexedVersions } from './docs/versions.ts';
import { blockedByRobots, robotsRules } from './seo.ts';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

/**
 * The AI crawlers refused on the retired SDK reference lines (TI-101). Moved
 * from `seo.test.ts` with the rule, when it left `vercel.json` (TI-112).
 */

const AMAZONBOT =
  'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Amazonbot/0.1; +https://developer.amazon.com/support/amazonbot) Chrome/119.0.6045.214 Safari/537.36';
const denied = (path: string) => refusesCrawler(path, AMAZONBOT);

describe('refusesCrawler', () => {
  test('covers the old lines and their Markdown copies, in any case', () => {
    for (const p of [
      '/docs/sdk/12.5',
      '/docs/sdk/12.5/',
      '/docs/sdk/12.5.md',
      '/docs/sdk/12.8/Titanium.UI.Window',
      '/docs/sdk/13.2/Titanium.UI.Window.md',
      '/docs/sdk/main/Titanium.UI.Button',
      '/docs/sdk/MAIN/Titanium.UI.Button',
      '/docs/sdk/8.0/Titanium.UI.View',
    ]) {
      assert.equal(denied(p), true, p);
    }
  });

  test('leaves release addresses alone', () => {
    // Redirects and per-release pages; none of them is a render.
    for (const p of [
      '/docs/sdk/12.5.0',
      '/docs/sdk/12.5.0.md',
      '/docs/sdk/12.8.0/Titanium.UI.Window',
      '/docs/sdk/13.2.0/compatibility',
      '/docs/sdk/12.6.4/release-notes',
    ]) {
      assert.equal(denied(p), false, p);
    }
  });

  test('never reaches an indexed version, a release note, or the latest copy', () => {
    for (const version of [latestSdkDocVersion()!, ...indexedVersions()]) {
      assert.equal(denied(`/docs/sdk/${version}/Titanium.UI.Window`), false, version);
      assert.equal(denied(`/docs/sdk/${version}`), false, version);
    }
    for (const version of versionsWithNotes()) {
      assert.equal(denied(`/docs/sdk/${version}/release-notes`), false, version);
    }
    for (const p of [
      '/docs/sdk',
      '/docs/sdk/Titanium.UI.Window',
      '/docs/sdk/latest/Titanium.UI.Window',
    ]) {
      assert.equal(denied(p), false, p);
    }
  });

  test('only reaches versions robots.txt already blocks', () => {
    // This enforces robots.txt for crawlers that ignore it; it must never deny
    // a page that robots.txt invites them to fetch.
    const rules = robotsRules();
    for (const version of [...sdkDocVersions(), ...sdkVersions()]) {
      for (const p of [
        `/docs/sdk/${version}`,
        `/docs/sdk/${version}/Titanium.UI.Window`,
        `/docs/sdk/${version}/compatibility`,
        `/docs/sdk/${version}/release-notes`,
      ]) {
        if (denied(p)) assert.equal(blockedByRobots(p, rules), true, p);
      }
    }
    assert.equal(sdkVersions().includes(MAIN), denied(`/docs/sdk/${MAIN}/Titanium.UI.Button`));
  });

  test('names the AI crawlers and no search engine, browser, or nobody', () => {
    const page = '/docs/sdk/12.8/Titanium.UI.Window';
    for (const ua of [
      AMAZONBOT,
      'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)',
      'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot',
      'Mozilla/5.0 (compatible; ExaSearchBot/1.0; +https://crawler.exa.ai/)',
    ]) {
      assert.equal(refusesCrawler(page, ua), true, ua);
    }
    for (const ua of [
      'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
      '',
      null,
    ]) {
      assert.equal(refusesCrawler(page, ua), false, String(ua));
    }
  });
});
