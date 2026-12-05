import { resetGitHubAuth } from './github.ts';
import { mock } from 'node:test';

/**
 * A stand-in for api.github.com in the CLA tests: routes are
 * "METHOD /path" to a handler, and anything unrouted fails the test.
 */
export type Route = (body: unknown, url: URL, headers: Headers) => Response | Promise<Response>;

export function fakeGitHub(routes: Record<string, Route>) {
  process.env.CLA_GITHUB_TOKEN = 'test-token';
  delete process.env.CLA_SIGNATURES_REPO;
  delete process.env.CLA_SIGNATURES_BRANCH;
  resetGitHubAuth();
  const calls: string[] = [];
  const fetch = mock.method(
    globalThis,
    'fetch',
    async (input: string | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const key = `${init?.method ?? 'GET'} ${url.pathname}`;
      calls.push(key);
      const handler = routes[key];
      if (!handler) throw new Error(`unexpected request: ${key}`);
      return handler(
        init?.body ? JSON.parse(String(init.body)) : undefined,
        url,
        new Headers(init?.headers)
      );
    }
  );
  return { calls, restore: () => fetch.mock.restore() };
}

export const json = (body: unknown, status = 200) => Response.json(body, { status });
export const notFound = () => json({ message: 'Not Found' }, 404);
