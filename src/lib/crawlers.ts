/**
 * The AI crawlers refused on the retired SDK reference lines (TI-101).
 *
 * robots.txt asks every crawler to keep off the retired reference versions.
 * This refuses the four AI crawlers that were rebuilding them most, for the
 * case where one doesn't ask first: each of those pages is rendered on first
 * request, so a crawl of them is a pile of renders nobody reads. Narrower than
 * robots.txt on purpose, in three ways:
 *
 * - Lines by a fixed range (`main`, everything before 13.3) rather than the
 *   live cutoff. The cutoff only moves forward, so a range that is past it
 *   today is past it for good, and the proxy doesn't have to load the
 *   registry to know it.
 * - Lines only. A release address (`/docs/sdk/12.5.1/...`) is a redirect onto
 *   its line, which costs nothing to serve, and the release notes and
 *   compatibility pages under it are left to robots.txt.
 * - By user agent, and never a search engine's. Googlebot obeys robots.txt,
 *   and denying it anything is a ranking decision this file shouldn't make.
 *
 * This was a firewall route in `vercel.json` until TI-112, and now runs in
 * the proxy so it works on any host. The pattern and the user agents are the
 * ones that route had, and it matched paths regardless of case.
 */

const RETIRED_LINE = /^\/docs\/sdk\/(?:main|(?:[89]|1[0-2])\.\d+|13\.[0-2])(?:\.md|\/[^/]+)?\/?$/i;
const AI_CRAWLERS = /Amazonbot|PerplexityBot|OAI-SearchBot|ExaSearchBot/;

/** Whether to refuse this request: one of the AI crawlers, on a retired line. */
export function refusesCrawler(pathname: string, userAgent: string | null | undefined): boolean {
  return !!userAgent && AI_CRAWLERS.test(userAgent) && RETIRED_LINE.test(pathname);
}
