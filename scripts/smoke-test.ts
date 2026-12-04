/**
 * Asks a running copy of the site for a sample of addresses and checks each
 * answer's status, type and redirect target.
 *
 *   node scripts/smoke-test.ts [base URL]     default http://localhost:3000
 *
 * The container workflow runs this against the image it has just built, before
 * pushing it (TI-111). It is also how the image was compared with production:
 * the expectations below are what https://titaniumsdk.com answers, so
 * `node scripts/smoke-test.ts https://titaniumsdk.com` should pass too.
 *
 * One address per kind of thing the server does, rather than a crawl: a static
 * page, a page rendered on demand and written to the cache, each redirect
 * family, a rewrite, the proxy, a route handler, the image optimizer, and a
 * 404. A crawl belongs to a load test; this asks whether the build is whole.
 */

import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';

type Check = {
  path: string;
  status: number | number[];
  /** Start of the Content-Type, for answers with a body. */
  type?: string;
  /** Redirect target, as a path, for 3xx answers. */
  location?: string;
  headers?: Record<string, string>;
};

const CHECKS: Check[] = [
  { path: '/', status: 200, type: 'text/html' },
  { path: '/docs', status: 200, type: 'text/html' },
  { path: '/docs/sdk', status: 200, type: 'text/html' },
  { path: '/docs/sdk/Titanium.UI.Window', status: 200, type: 'text/html' },

  // An older release's reference is rendered the first time it is asked for
  // and then cached on disk, so this is also the check that the cache
  // directory is writable by the user the server runs as.
  { path: '/docs/sdk/12.8/Titanium.UI.Window', status: 200, type: 'text/html' },

  // Redirects: `latest`, a patch folding onto its line, and the legacy map.
  { path: '/docs/sdk/latest', status: 307, location: '/docs/sdk' },
  {
    path: '/docs/sdk/13.4.1/Titanium.UI.Window',
    status: 308,
    location: '/docs/sdk/13.4/Titanium.UI.Window',
  },
  {
    path: '/api/titanium/ui/window.html',
    status: 308,
    location: '/docs/sdk/Titanium.UI.Window',
  },

  // Markdown copies, by suffix (a rewrite) and by Accept header (the proxy).
  { path: '/docs.md', status: 200, type: 'text/markdown' },
  { path: '/docs/sdk/Titanium.UI.Window.md', status: 200, type: 'text/markdown' },
  {
    path: '/docs/sdk/Titanium.UI.Window',
    status: 200,
    type: 'text/markdown',
    headers: { accept: 'text/markdown' },
  },

  // The registry API.
  { path: '/registry/v1', status: 200, type: 'application/json' },
  { path: '/registry/v1/releases', status: 200, type: 'application/json' },
  { path: '/registry/v1/modules', status: 200, type: 'application/json' },

  // The sitemap is only served to the production host.
  {
    path: '/sitemap.xml',
    status: 200,
    type: 'application/xml',
    headers: { host: 'titaniumsdk.com' },
  },
  { path: '/robots.txt', status: 200, type: 'text/plain' },

  // The CLA check. 503 is an answer too: it is what the check says when it has
  // no way to reach the signatures repository, which is the case in CI, where
  // the image runs without its runtime secrets.
  { path: '/contribute/cla/check/cb1kenobi', status: [200, 503], type: 'application/json' },

  // The image optimizer, which needs sharp in the image.
  {
    path: '/_next/image?url=%2Fapple-icon.png&w=64&q=75',
    status: 200,
    type: 'image/webp',
    headers: { accept: 'image/webp' },
  },

  { path: '/this-page-does-not-exist', status: 404, type: 'text/html' },
];

const base = (process.argv[2] ?? 'http://localhost:3000').replace(/\/$/, '');

type Answer = { status: number; header: (name: string) => string };

/**
 * One request, redirects not followed.
 *
 * `node:http` rather than `fetch`, because `fetch` will not send a `Host` other
 * than the URL's, and the sitemap check needs the production one.
 */
function get(path: string, headers: Record<string, string> = {}): Promise<Answer> {
  const url = new URL(base + path);
  const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const req = send(url, { headers, timeout: 60_000 }, (res) => {
      res.resume();
      res.on('end', () =>
        resolve({
          status: res.statusCode ?? 0,
          header: (name) => [res.headers[name] ?? ''].flat().join(', '),
        })
      );
    });
    req.on('timeout', () => req.destroy(new Error('timed out')));
    req.on('error', reject);
    req.end();
  });
}

let failed = 0;
for (const check of CHECKS) {
  const label = `${check.path}${check.headers ? ` ${JSON.stringify(check.headers)}` : ''}`;
  const problems: string[] = [];
  try {
    const res = await get(check.path, check.headers);

    const statuses = [check.status].flat();
    if (!statuses.includes(res.status)) problems.push(`status ${res.status}`);

    const type = res.header('content-type');
    if (check.type && res.status < 300 && !type.startsWith(check.type)) {
      problems.push(`type ${type || '(none)'}`);
    }

    if (check.location !== undefined) {
      const location = res.header('location');
      const path = location ? new URL(location, base).pathname : '(none)';
      if (path !== check.location) problems.push(`location ${path}`);
    }

    console.log(`${problems.length ? 'FAIL' : 'ok  '} ${res.status} ${label}`);
  } catch (err) {
    problems.push(String(err));
    console.log(`FAIL ${label}`);
  }

  if (problems.length) {
    failed++;
    console.log(`     ${problems.join(', ')}`);
  }
}

console.log(`\n${CHECKS.length - failed} of ${CHECKS.length} passed against ${base}`);
process.exit(failed ? 1 : 0);
