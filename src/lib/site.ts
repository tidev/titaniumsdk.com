export const SITE_URL = 'https://titaniumsdk.com';

/** Hosts that serve the public, indexable site. */
const INDEXABLE_HOSTS = new Set(['titaniumsdk.com', 'www.titaniumsdk.com']);

/** A hostname as the anchored pattern Next matches a `host` condition against. */
const hostPattern = (host: string) => host.replaceAll('.', String.raw`\.`);

/**
 * Whether a request's Host header identifies the production site.
 *
 * Keyed on host rather than NODE_ENV or VERCEL_ENV because the production
 * deployment can answer on more than the production domain. On Vercel,
 * `previewtitaniumsdkcom.vercel.app` is the same deployment, and both env vars
 * report "production" there; a staging host on Coolify runs the same image.
 * The hostname is the only thing that distinguishes them.
 */
export function isIndexableHost(host: string | null | undefined): boolean {
  if (!host) {
    return false;
  }
  return INDEXABLE_HOSTS.has(host.split(':')[0].toLowerCase());
}

/**
 * `X-Robots-Tag: noindex` on every response from a host that is not
 * production, as a `headers()` rule for `next.config.ts` (TI-100).
 *
 * A header rather than a `<meta>` tag so it also covers non-HTML responses:
 * the sitemap, JSON, the registry files, the Markdown corpus, public assets and
 * build output. The proxy used to set it, which meant running the proxy on
 * every request to change almost none of them.
 *
 * While the site is on Vercel, Vercel's own default does not make this
 * redundant. It sends `noindex` on a
 * preview deployment's URLs, which sit behind Vercel Authentication anyway,
 * and not on the production deployment's other domains - and
 * `previewtitaniumsdkcom.vercel.app` is one of those, publicly reachable,
 * serving the whole site. Checked with curl on 2026-11-13: its `/favicon.ico`,
 * which the proxy never ran on, carried no `X-Robots-Tag` at all.
 *
 * Built from `INDEXABLE_HOSTS` so the header, `robots.txt` and the sitemap's
 * host guard cannot disagree about which host is production. A `missing` host
 * condition rather than a `has` one, because the hosts to leave alone are the
 * short, known list and the ones to mark are everything else, `localhost` and
 * any domain added later included. Next matches the value as an anchored
 * regular expression against the hostname without its port, so the dots are
 * escaped.
 *
 * @returns The rule, to spread into `headers()`.
 */
export function noindexHeaders() {
  return [
    {
      source: '/:path*',
      missing: [...INDEXABLE_HOSTS].map((host) => ({
        type: 'host' as const,
        value: hostPattern(host),
      })),
      headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }],
    },
  ];
}

/**
 * The old subdomains, folded into the main site, as `redirects()` rules for
 * `next.config.ts` (TI-112).
 *
 * These were settings on the Vercel project until now, and would have
 * vanished with any other host. They reproduce what production answered on
 * 2026-12-05, checked with curl:
 *
 * - `www.titaniumsdk.com` goes to the same path and query on the apex.
 * - `downloads.titaniumsdk.com` goes to `/downloads`, whatever the path, except
 *   `/registry/...`, which is **served**. The Titanium CLI people already have
 *   reads `registry/branches.json`, `registry/<branch>.json` and
 *   `registry/{ga,rc,beta}.json` there and never follows a redirect, so a 3xx
 *   there breaks `ti sdk` for everyone (`lib/registry-api/sdk.ts` has the
 *   detail). Served by this same app, which answers those paths on any host.
 * - `download.titaniumsdk.com`, without the s, gets the same rule. It was never
 *   on Vercel: it was added at the move to Coolify (TI-114), and without a
 *   rule it would serve the whole site under a second name.
 * - `modules.titaniumsdk.com` goes to `/modules`, whatever the path.
 *
 * Old deep links land on the section index rather than their equivalent page,
 * as they did on Vercel. Mapping them is a separate change. Unlike Vercel's
 * downloads rule, the query string is kept, because Next passes it through on
 * every redirect.
 *
 * Permanent, so 308s, as before. First in `redirects()`, so a `www` address
 * reaches the apex before any rule of the apex's own applies, as it did when
 * the platform answered first.
 *
 * `http` to `https` is not here: that is the platform's, Vercel's or Coolify's
 * proxy, which terminates TLS.
 *
 * @returns The rules, to spread into `redirects()` ahead of the others.
 */
export function subdomainRedirects() {
  const on = (host: string) => [{ type: 'host' as const, value: hostPattern(host) }];
  return [
    {
      source: '/:path*',
      has: on('www.titaniumsdk.com'),
      destination: `${SITE_URL}/:path*`,
      permanent: true,
    },
    ...['downloads.titaniumsdk.com', 'download.titaniumsdk.com'].map((host) => ({
      // Everything but `/registry` and what is under it.
      source: '/:path((?!registry(?:/|$)).*)',
      has: on(host),
      destination: `${SITE_URL}/downloads`,
      permanent: true,
    })),
    {
      source: '/:path*',
      has: on('modules.titaniumsdk.com'),
      destination: `${SITE_URL}/modules`,
      permanent: true,
    },
  ];
}
