import { assetUrl } from './assets.ts';
import { renderCallouts } from './callouts.ts';
import { highlightCodeBlocks } from './highlight.ts';
import { apiTarget, pathLinker, type ApiLinker } from './links.ts';
import { currentTiNamespace } from './ti-namespace.ts';
import MarkdownIt from 'markdown-it';
import sanitizeHtml from 'sanitize-html';

/**
 * Renders the markdown that the registry stores in prose fields.
 *
 * Two things make this more than a plain markdown call. The source contains
 * hand-written HTML - `Titanium.UI.View` has a `<table class="doc-table">` - so
 * inline HTML is enabled and the result is sanitized. And cross-references were
 * resolved at compile time to `api:` URIs, which are turned into real paths here
 * because only the renderer knows which tree it is rendering into.
 *
 * The same function also renders third-party README markdown, which is why the
 * sanitizer is not optional: that text is written by whoever wrote the module,
 * not by docgen.
 */

const md = new MarkdownIt({
  html: true,
  linkify: false,
  typographer: false,
});

/**
 * A fence can name the file it shows: ```` ```tss title="app/styles/index.tss" ````.
 *
 * The convention Docusaurus and Expressive Code use, so a README that already
 * writes it gets a title here too. markdown-it keeps only the first word of
 * the info string as the language and drops the rest, so the title has to be
 * carried out of the fence by this renderer.
 *
 * It travels as a bare `<figure><figcaption>`, which the allowlist already
 * permits, rather than as an attribute it would have to be taught to keep.
 * `codeFileTitles` adds the classes after sanitizing, the same arrangement the
 * highlighter uses. The name is escaped here, so it is text by the time the
 * sanitizer sees it.
 */
const TITLE = /(?:^|\s)title=(?:"([^"]+)"|'([^']+)')/;
const fence = md.renderer.rules.fence!;
md.renderer.rules.fence = (tokens, idx, options, env, self) => {
  const html = fence(tokens, idx, options, env, self);
  const title = TITLE.exec(tokens[idx].info);
  const name = (title?.[1] ?? title?.[2])?.trim();
  if (!name) return html;
  return `<figure><figcaption>${md.utils.escapeHtml(name)}</figcaption>${html}</figure>`;
};

const SANITIZE: sanitizeHtml.IOptions = {
  allowedTags: [
    ...sanitizeHtml.defaults.allowedTags,
    'img',
    'figure',
    'figcaption',
    'del',
    'ins',
    'abbr',
  ],
  allowedAttributes: {
    a: ['href', 'title', 'target', 'rel'],
    img: ['src', 'alt', 'title', 'width', 'height', 'loading'],
    code: ['class'],
    // The source's own table styling hook, and heading anchors.
    table: ['class'],
    th: ['class', 'colspan', 'rowspan', 'scope'],
    td: ['class', 'colspan', 'rowspan'],
    '*': ['id'],
  },
  // Anything not on the allowlist is dropped rather than escaped, so a stray
  // <script> leaves nothing behind.
  disallowedTagsMode: 'discard',
  allowedSchemes: ['http', 'https', 'mailto'],
};

export type RenderOptions = {
  /**
   * Where `api:` references point. A path prefix is shorthand for the SDK's
   * one-type-per-page arrangement; a module passes a function, because half of
   * its references are anchors on the page being rendered and the other half
   * are pages in the SDK tree.
   *
   * Optional, for prose that has no API references to resolve - a blog post is
   * written for people rather than against a type tree. Omitted, an `api:` URI
   * resolves to nothing and the text is left as written.
   */
  link?: string | ApiLinker;
  /**
   * Where relative references resolve.
   *
   * apidoc images sit beside the YAML, so `Titanium/UI/Button.yml` writes
   * `./button_android.png` meaning `Titanium/UI/button_android.png`. A README
   * is the same problem against a different root, and its links need rewriting
   * as well as its images - they are relative to a repository we do not serve.
   *
   * A root-relative `/x.png` is left alone in both cases: in apidoc it means
   * the site root and is already correct, and no README in the registry uses
   * one.
   */
  relative?: { images: string; links?: string };
};

/**
 * The Appcelerator-era domains, which no longer serve anything.
 *
 * Both brands are retired and every host under them that the registry actually
 * cites is gone: `jenkins`, `jira`, `wiki` and `ti` on the `.org` resolve to
 * nothing at all (NXDOMAIN), and `docs`, `dashboard`, `preview` and the apex on
 * the `.com` answer on one parked address with an expired certificate and a 404
 * behind it. A reader following one gets a browser security interstitial and
 * then an error page, so there is nothing to preserve by keeping the link.
 *
 * Matched by domain rather than by an enumerated host list: the brands are
 * defunct, so a host under them that this corpus does not cite today would be
 * no more alive than the nine it does.
 *
 * `tislack.org` is not here because it is handled by `MOVED_HOSTS` instead: it
 * is just as dead, but the community it pointed at still exists somewhere else.
 */
const RETIRED_DOMAINS = ['appcelerator.com', 'appcelerator.org'];

/**
 * Single hosts that are gone, under domains that are still alive.
 *
 * `jira-archive.titaniumsdk.com` was a read-only copy of Appcelerator's JIRA,
 * taken in November 2021. It ran on TiDev's old server, which was shut down
 * on 2026-12-06, and it was not brought back. The SDK's release notes link about
 * a thousand of its tickets, each as the ticket's key - `[TIMOB-27530](...)` -
 * so dropping the link leaves the key, which still names the ticket. No
 * archive copy is linked instead: the Wayback Machine has only about a third
 * of the tickets.
 */
const RETIRED_HOSTS = new Set(['jira-archive.titaniumsdk.com']);

/**
 * Hosts that died but whose destination still exists somewhere else (TI-93).
 *
 * `tislack.org` was the community's own address for the Slack workspace. The
 * domain lapsed and now answers 200 with a parked "Page cannot be displayed"
 * placeholder - a soft 404, which is why a status check alone reported it
 * healthy and TI-92 left it in place. The community itself is still there.
 *
 * `slack.tidev.io` replaced it - the SDK's own choice, in `titanium-sdk`
 * commit 81d3f4a - and then went the same way when the foundation lost
 * `tidev.io`. Both now go to this site's `/slack`, which offers the invite
 * and the login side by side.
 *
 * Nothing in the registry links either host today: the release notes are
 * rewritten as they are captured, in `capture-release-notes.ts`. This stays as
 * the guard for what is re-synced verbatim - module READMEs and apidoc - since
 * TiDev's own repositories still link `slack.tidev.io` and a sync would bring
 * the link back without anything failing.
 *
 * Not the `tidev.slack.com` workspace root: a reader following this link from
 * the documentation is more likely to be looking for a way in than to be a
 * signed-in member already, and the workspace root answers 403 to everyone
 * else.
 *
 * Mapped to that page rather than carrying any path across: every such link in
 * the corpus is a bare root URL, and a path that meant something on the old
 * domain would mean nothing here.
 */
const SLACK_PAGE = '/slack';
const MOVED_HOSTS = new Map([
  ['tislack.org', SLACK_PAGE],
  ['slack.tidev.io', SLACK_PAGE],
]);

/**
 * The host a reference addresses, or null if it addresses none.
 *
 * Relative references throw out of `URL` and have no host - they resolve
 * against a repository or this site. Protocol-relative ones have no scheme for
 * `URL` to parse, so they get one first; the registry has none today, but the
 * check is cheaper than the surprise.
 */
function hostOf(ref: string): string | null {
  try {
    return new URL(ref.startsWith('//') ? `https:${ref}` : ref).hostname;
  } catch {
    return null;
  }
}

/** Whether a reference points at a retired host or into a retired domain. */
function isRetired(ref: string): boolean {
  const host = hostOf(ref);
  if (host === null) return false;
  if (RETIRED_HOSTS.has(host)) return true;
  return RETIRED_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
}

/**
 * Absolute, protocol-relative, or root-relative - nothing to resolve.
 *
 * Any scheme counts, not only the ones written with slashes after the colon.
 * `mailto:` is the one this corpus actually carries: `com.appcelerator.urlSession`
 * offers a support address, and while this check demanded `//` that href was read
 * as a relative path and resolved against the repository, shipping a link to
 * `github.com/tidev/.../blob/HEAD/mailto:info@...`. `tel:` would have gone the
 * same way. The sanitizer's `allowedSchemes` still decides which survive.
 */
const isAbsolute = (ref: string) => /^(?:[a-z][\w+.-]*:|\/\/)/i.test(ref) || ref.startsWith('/');

const resolveRelative = (base: string, ref: string) => `${base}/${ref.replace(/^\.\//, '')}`;

export function renderMarkdown(source: string | undefined, options: RenderOptions): string {
  if (!source) return '';

  const link =
    options.link === undefined
      ? () => null
      : typeof options.link === 'string'
        ? pathLinker(options.link)
        : options.link;
  const relative = options.relative;

  const html = md.render(currentTiNamespace(source));

  const clean = sanitizeHtml(html, {
    ...SANITIZE,
    /**
     * Build badges for a CI system that no longer exists.
     *
     * Six module READMEs open with `![Build Status](jenkins.appcelerator.org/...)`,
     * which renders as a broken image on the first line of the page. There is no
     * build to point at and no icon to fetch, so the image goes rather than being
     * rewritten. The live badges beside it - npm version, from shields.io - are
     * untouched.
     *
     * Here rather than in `transformTags` because an `<img>` has no text to keep,
     * and a transform can only replace a tag, not remove one.
     */
    exclusiveFilter: (frame) => frame.tag === 'img' && isRetired(frame.attribs.src ?? ''),
    transformTags: {
      img: (tagName, attribs) => {
        /**
         * Every image ends up with an `alt`, even if it is empty (TI-49).
         *
         * The markdown images all carry one; the twenty-odd written as raw HTML
         * in the apidoc YAML do not, and an `<img>` with no alt is announced by
         * its filename - `7618194ed3a17536.png` - which is worse than silence.
         * The empty string marks those decorative, which is the honest reading:
         * each one sits under prose that already describes it. Writing real alt
         * text for them is a content task, not one the renderer can do.
         */
        const alt = attribs.alt ?? '';
        const src = attribs.src ?? '';
        if (!relative || !src || isAbsolute(src)) return { tagName, attribs: { ...attribs, alt } };
        return {
          tagName,
          attribs: {
            ...attribs,
            alt,
            // Through the asset manifest: the same image is shared by every
            // compiled version rather than copied into each one.
            src: assetUrl(resolveRelative(relative.images, src)),
            loading: 'lazy',
          },
        };
      },
      a: (tagName, attribs) => {
        const href = attribs.href ?? '';

        // Hand-written leftovers from the ExtJS-era docs, whose addresses this
        // site does not serve. 46 survive in the registry's prose. Three shapes:
        // the examples of a type, which are on the page now; a plain type
        // reference docgen never converted to an `api:` URI, which the linker
        // can still resolve; and a guide, which has no address here at all -
        // that one loses its link and keeps its text, because "once you have
        // [installed] the module" reads fine without one and a dead `#!`
        // fragment does not.
        if (href.startsWith('#!/')) {
          if (/^#!\/api\/[\w.]+-examples$/.test(href)) {
            return { tagName, attribs: { ...attribs, href: '#examples' } };
          }
          const legacy = /^#!\/api\/([A-Za-z_][\w.]*)$/.exec(href);
          const resolved = legacy && link(legacy[1]);
          if (!resolved) return { tagName: 'span', attribs: {} };
          return { tagName, attribs: { ...attribs, href: resolved } };
        }

        // A host that moved keeps its link, pointed at where it moved to. The
        // link text still reads correctly - "ask our TiSlack community" - so
        // only the destination needs replacing.
        const moved = MOVED_HOSTS.get(hostOf(href) ?? '');
        if (moved) {
          return { tagName, attribs: { ...attribs, href: moved, rel: 'noopener noreferrer' } };
        }

        // A dead address is worse than no address: the prose still reads, and
        // the reader is not sent to a certificate warning. Same treatment the
        // ExtJS-era guide links get above, for the same reason.
        if (isRetired(href)) return { tagName: 'span', attribs: {} };

        const target = apiTarget(href);
        if (target) {
          const resolved = link(target.type, target.member);
          // Nothing renders this type. Keeping the anchor would ship a 404, so
          // the text stays and the link goes.
          if (!resolved) return { tagName: 'span', attribs: {} };
          return { tagName, attribs: { ...attribs, href: resolved } };
        }

        if (relative?.links && href && !href.startsWith('#') && !isAbsolute(href)) {
          return {
            tagName,
            attribs: {
              ...attribs,
              href: resolveRelative(relative.links, href),
              rel: 'noopener noreferrer',
            },
          };
        }

        // Anything leaving the site opens safely; internal links are untouched.
        if (/^https?:\/\//.test(href)) {
          return { tagName, attribs: { ...attribs, rel: 'noopener noreferrer' } };
        }
        return { tagName, attribs };
      },
    },
  });

  // All three run after the allowlist, never before - see highlight.ts. Letting
  // any of them write markup the sanitizer then has to permit would extend that
  // permission to whoever wrote the module README this also renders.
  return codeFileTitles(focusableCodeBlocks(renderCallouts(highlightCodeBlocks(clean))));
}

/**
 * Turns a titled fence's `<figure>` into a code block with a file-name bar.
 *
 * Matches only a figure that is exactly a caption and one `<pre>`, which is
 * the shape the fence renderer writes. A README's own `<figure>` around an
 * image is left alone; one written by hand around a caption and a code block
 * is styled the same way, which is what it would have meant.
 */
function codeFileTitles(html: string): string {
  return html.replace(
    /<figure><figcaption>([^<]*)<\/figcaption>(<pre[\s>][\s\S]*?<\/pre>)\s*<\/figure>/g,
    '<figure class="code-file"><figcaption class="code-file-name">$1</figcaption>$2</figure>'
  );
}

/**
 * Gives every code block a tab stop (TI-49).
 *
 * `.prose-docs pre` scrolls sideways so that one wide sample cannot scroll the
 * page at 320px. That trade only works for a reader with a pointer: a scrolling
 * box nothing can focus has no keyboard route to the end of a long line, which
 * is WCAG 2.1.1. `Terminal` reached the same conclusion for the same reason and
 * marks its rows `tabIndex={0}`; this is that, for the blocks that come out of
 * markdown and so cannot carry a prop.
 *
 * Runs last, after highlighting, so a block Shiki coloured and one it declined
 * to are treated alike - the second kind still scrolls.
 *
 * Shiki already writes `tabindex="0"` on the blocks it did colour, so the
 * lookahead skips those: a second copy of the attribute is invalid HTML, and
 * the parser keeps the first, which would quietly discard any value Shiki
 * chose in future. In practice this only has to reach the untagged blocks.
 */
function focusableCodeBlocks(html: string): string {
  return html.replace(/<pre(?=[\s>])(?![^>]*\btabindex=)/g, '<pre tabindex="0"');
}

/** Single-paragraph render for summaries, which should not become block elements. */
export function renderInline(source: string | undefined, opts: RenderOptions): string {
  const html = renderMarkdown(source, opts);
  return html
    .replace(/^<p>/, '')
    .replace(/<\/p>\s*$/, '')
    .trim();
}
