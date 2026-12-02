import { Prose } from '@/components/docs/prose';
import { VersionSwitcher } from '@/components/docs/version-switcher';
import { announcement } from '@/lib/blog/announcements';
import { formatDate } from '@/lib/docs/format';
import { releaseNote, versionsWithNotes } from '@/lib/docs/release-notes';
import { canonicalPath, isCompiled } from '@/lib/docs/versions';
import { SITE_URL } from '@/lib/site';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

/**
 * One release's notes (TI-72).
 *
 * A static segment beside `[type]`, so `/docs/sdk/13.4.1/release-notes` resolves
 * here rather than being read as a type named `release-notes`.
 *
 * Prerendered, unlike the type pages: there are 56 of these against 5,680 of
 * those, and they are the pages a release announcement links to, so they should
 * not pay a cold render. Together they are about 1.2MB of source.
 */

export const dynamicParams = false;

export function generateStaticParams() {
  return versionsWithNotes().map((segment) => ({ segment }));
}

export async function generateMetadata({
  params,
}: PageProps<'/docs/sdk/[segment]/release-notes'>): Promise<Metadata> {
  const { segment: version } = await params;
  const note = releaseNote(version);
  if (!note) return {};
  return {
    title: `${note.title} - Titanium SDK`,
    description: `Release notes for Titanium SDK ${version}.`,
    alternates: { canonical: `${SITE_URL}/docs/sdk/${version}/release-notes` },
  };
}

export default async function ReleaseNotes({
  params,
}: PageProps<'/docs/sdk/[segment]/release-notes'>) {
  const { segment: version } = await params;
  const note = releaseNote(version);
  if (!note) notFound();

  const all = versionsWithNotes();
  const at = all.indexOf(version);
  const newer = at > 0 ? all[at - 1] : null;
  const older = at >= 0 && at < all.length - 1 ? all[at + 1] : null;

  // The blog announcement for this same release, where one was written: 31 of
  // these 56 pages have one. The two link to each other rather than competing,
  // which is what keeps the announcement from being a second set of notes.
  const post = announcement(version);

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-10 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <p className="text-sm text-text-subtle">
          {/* The reference for this release's line, which is the newest patch
              of it rather than this one. Most notes predate the compiled
              reference (it starts at 12.5.0), so those get plain text rather
              than a link to a 404. */}
          {isCompiled(version) ? (
            <Link href={canonicalPath(version)} className="text-link hover:underline">
              SDK {version}
            </Link>
          ) : (
            <>SDK {version}</>
          )}{' '}
          · Release notes
        </p>
        {/* Every option lands on that version's *reference*, not its notes:
            15 of the 71 GA releases have no note, so a switcher across notes
            would offer dead ends. */}
        <VersionSwitcher
          current={version}
          options={versionsWithNotes().map((v) => ({
            version: v,
            href: `/docs/sdk/${v}/release-notes`,
            present: true,
            latest: v === all[0],
            unreleased: false,
          }))}
          className="ml-auto"
        />
      </div>

      <h1 className="mt-3 text-3xl font-semibold tracking-tight">{note.title}</h1>
      {(note.date || post) && (
        <p className="mt-1 text-sm text-text-subtle">
          {note.date && (
            <>
              Released <time dateTime={note.date}>{formatDate(note.date)}</time>
            </>
          )}
          {note.date && post && ' · '}
          {post && (
            <Link href={`/blog/${post.slug}`} className="text-link hover:underline">
              Announcement post
            </Link>
          )}
        </p>
      )}

      {/* The notes are generated markdown carrying hand-written tables of
          per-module versions, and `renderMarkdown` sanitizes on the way out. */}
      <Prose markdown={note.body} className="prose-docs mt-6" />

      <nav
        aria-label="Other releases"
        className="mt-10 flex flex-wrap justify-between gap-4 border-t border-border pt-6 text-sm"
      >
        {older ? (
          <Link href={`/docs/sdk/${older}/release-notes`} className="text-link hover:underline">
            ← {older}
          </Link>
        ) : (
          <span />
        )}
        {newer && (
          <Link href={`/docs/sdk/${newer}/release-notes`} className="text-link hover:underline">
            {newer} →
          </Link>
        )}
      </nav>
    </div>
  );
}
