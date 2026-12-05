/**
 * Asks two servers the same questions and reports where their answers differ
 * (TI-114, docs/hosting.md).
 *
 *   node scripts/parity-check.ts --b 143.198.133.45 --insecure
 *   node scripts/parity-check.ts --a 216.198.79.1 --b 143.198.133.45
 *
 * Every request goes to the real hostname, titaniumsdk.com or one of its
 * subdomains, with that name in the Host header and the TLS handshake. `--a`
 * and `--b` only choose which address it connects to: an IP pins the request
 * there, and leaving one out uses public DNS. So before the cutover this
 * compares Vercel (DNS) with the droplet (pinned), and after it the same
 * command with Vercel's address pinned compares them the other way round.
 *
 * `--insecure` skips certificate checks. It is for the droplet before the
 * cutover, which has no certificates for the real names yet: the proxy
 * cannot get them until DNS points at it.
 *
 * ## What is asked
 *
 * - Every URL in production's sitemap.
 * - Every source in the two legacy redirect maps, and the legacy URLs that are
 *   meant to 404.
 * - The registry API and the Markdown copies.
 * - The paths the Titanium CLI reads on downloads.titaniumsdk.com. It never
 *   follows a redirect, so these have to be 200 with the same JSON.
 * - The subdomains' redirects, the CLA check, and the crawler block.
 *
 * ## What is compared
 *
 * Status and `Location` on every answer, and the media type and
 * `X-Robots-Tag` on every answer that isn't a redirect. JSON bodies are
 * compared whole, because the CLI and other programs read them. HTML bodies
 * are not: they carry build ids and timestamps that differ between any two
 * builds. `Cache-Control` is reported but doesn't fail the check, because
 * Vercel rewrites it on the way out.
 *
 * Three differences are Vercel's, not the site's, and are left out:
 *
 * - Vercel labels a redirect `text/plain`. Next sends no type with one.
 * - Vercel puts the subdomains' `X-Robots-Tag: noindex` on their redirects
 *   too. Next applies `headers()` only to responses it serves itself.
 *   Search engines ignore the header on a redirect and judge the target.
 * - Vercel writes `https://titaniumsdk.com/` where Next writes
 *   `https://titaniumsdk.com`. They are the same URL, so `Location` is
 *   compared after parsing.
 */

import { readFileSync } from 'node:fs';
import { request } from 'node:https';
import { isIP } from 'node:net';
import { parseArgs } from 'node:util';

const { values: args } = parseArgs({
  options: {
    a: { type: 'string' },
    b: { type: 'string' },
    insecure: { type: 'boolean', default: false },
    concurrency: { type: 'string', default: '6' },
  },
});

const APEX = 'titaniumsdk.com';

type Check = {
  host: string;
  path: string;
  headers?: Record<string, string>;
  /** Compare the bodies, for JSON that programs read. */
  body?: boolean;
};

type Answer = {
  status: number;
  location: string;
  type: string;
  robots: string;
  cache: string;
  body?: string;
};

const readJson = (path: string) =>
  JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));

/** One request to `pin` (or DNS), redirects not followed. */
function ask(check: Check, pin: string | undefined): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: check.host,
        servername: check.host,
        path: check.path,
        headers: { 'user-agent': 'titaniumsdk-parity-check', ...check.headers },
        rejectUnauthorized: !(args.insecure && pin),
        timeout: 30_000,
        // Pins the connection to an address without changing the name.
        ...(pin && {
          lookup: (_host: string, options: { all?: boolean }, callback: Function) =>
            options.all
              ? callback(null, [{ address: pin, family: isIP(pin) }])
              : callback(null, pin, isIP(pin)),
        }),
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => check.body && chunks.push(chunk));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            location: res.headers.location ?? '',
            type: (res.headers['content-type'] ?? '').split(';')[0].trim(),
            robots: [res.headers['x-robots-tag'] ?? ''].flat().join(', '),
            cache: res.headers['cache-control'] ?? '',
            body: check.body ? Buffer.concat(chunks).toString('utf8') : undefined,
          })
        );
      }
    );
    req.on('timeout', () => req.destroy(new Error('timed out')));
    req.on('error', reject);
    req.end();
  });
}

async function askTwice(check: Check, pin: string | undefined): Promise<Answer> {
  try {
    return await ask(check, pin);
  } catch {
    return ask(check, pin);
  }
}

/** The questions, from production's sitemap and the repository's maps. */
async function checks(): Promise<Check[]> {
  const list: Check[] = [];
  const apex = (path: string, extra: Partial<Check> = {}) =>
    list.push({ host: APEX, path, ...extra });

  const sitemap = await (await fetch(`https://${APEX}/sitemap.xml`)).text();
  for (const [, loc] of sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)) {
    const url = new URL(loc);
    apex(url.pathname + url.search);
  }

  const api = readJson('src/lib/docs/legacy-api-redirects.json');
  for (const rule of [...api.sdk, ...api.modules]) apex(rule.source);
  for (const source of api.unresolved) apex(source);

  const guide = readJson('src/lib/docs/legacy-guide-redirects.json');
  for (const rule of guide.rules) apex(rule.source);
  for (const source of guide.notFound) apex(source);

  for (const path of [
    '/sitemap.xml',
    '/robots.txt',
    '/donate',
    '/docs/sdk/latest',
    '/docs/sdk/latest/Titanium.UI.Window',
    '/docs/sdk/13.4.1/Titanium.UI.Window',
    '/docs/sdk/12.8/Titanium.UI.Window',
    '/docs.md',
    '/docs/sdk/Titanium.UI.Window.md',
    '/this-page-does-not-exist',
  ]) {
    apex(path);
  }
  apex('/docs/sdk/Titanium.UI.Window', { headers: { accept: 'text/markdown' } });
  apex('/docs/sdk/12.0/Titanium.UI.Window', { headers: { 'user-agent': 'Amazonbot/0.1' } });

  for (const path of ['/registry/v1', '/registry/v1/releases', '/registry/v1/modules']) {
    apex(path, { body: true });
  }
  apex('/contribute/cla/check/cb1kenobi', { body: true });
  apex('/contribute/cla/check/octocat', { body: true });

  const downloads = 'downloads.titaniumsdk.com';
  for (const name of ['branches', 'main', 'ga', 'rc', 'beta', '12_0_X']) {
    list.push({ host: downloads, path: `/registry/${name}.json`, body: true });
  }
  for (const path of ['/', '/registry', '/some/old/page?x=1']) {
    list.push({ host: downloads, path });
  }
  for (const path of ['/', '/docs/sdk?x=1']) list.push({ host: `www.${APEX}`, path });
  for (const path of ['/', '/ti.map']) list.push({ host: `modules.${APEX}`, path });

  return list;
}

/** A `Location` as a URL, so that equivalent spellings compare equal. */
const parsed = (location: string, host: string) =>
  location ? new URL(location, `https://${host}`).href : '';

const differs = (a: Answer, b: Answer, host: string) => {
  const out: string[] = [];
  const redirect = a.status >= 300 && a.status < 400 && a.status === b.status;
  if (a.status !== b.status) out.push(`status ${a.status} / ${b.status}`);
  if (parsed(a.location, host) !== parsed(b.location, host)) {
    out.push(`location ${a.location || '-'} / ${b.location || '-'}`);
  }
  if (!redirect && a.type !== b.type) out.push(`type ${a.type || '-'} / ${b.type || '-'}`);
  if (!redirect && a.robots !== b.robots) {
    out.push(`x-robots-tag ${a.robots || '-'} / ${b.robots || '-'}`);
  }
  if (a.body !== undefined && a.body !== b.body) out.push('body differs');
  return out;
};

const list = await checks();
const where = (pin?: string) => pin ?? 'DNS';
console.log(`${list.length} requests: A is ${where(args.a)}, B is ${where(args.b)}\n`);

let failed = 0;
const cacheNotes = new Map<string, number>();
let next = 0;
async function worker() {
  while (next < list.length) {
    const check = list[next++];
    const label = `${check.host}${check.path}${check.headers ? ` ${JSON.stringify(check.headers)}` : ''}`;
    try {
      const [a, b] = await Promise.all([askTwice(check, args.a), askTwice(check, args.b)]);
      const problems = differs(a, b, check.host);
      if (problems.length) {
        failed++;
        console.log(`DIFF ${label}\n     ${problems.join('\n     ')}`);
      }
      if (a.cache !== b.cache) {
        const key = `${a.cache || '-'}  /  ${b.cache || '-'}`;
        cacheNotes.set(key, (cacheNotes.get(key) ?? 0) + 1);
      }
    } catch (err) {
      failed++;
      console.log(`FAIL ${label}\n     ${(err as Error).message}`);
    }
  }
}
await Promise.all(Array.from({ length: Number(args.concurrency) }, worker));

if (cacheNotes.size) {
  console.log('\nCache-Control differences (not counted):');
  for (const [pair, count] of cacheNotes) console.log(`  ${count} × ${pair}`);
}
console.log(`\n${list.length - failed} of ${list.length} matched.`);
process.exit(failed ? 1 : 0);
