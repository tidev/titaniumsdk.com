import { Agreement } from '@/components/cla/agreement';
import { SignForm, Signed } from '@/components/cla/sign-form';
import { agreementDate } from '@/lib/cla/date';
import { currentSession } from '@/lib/cla/server';
import { CLA_VERSION, findRecord, type SignatureRecord } from '@/lib/cla/store';
import { SITE_URL } from '@/lib/site';
import type { Metadata } from 'next';

/**
 * The Contributor License Agreement, and signing it (TI-107).
 *
 * Most people arrive from a failed or pending CLA check on a pull request, and
 * the first thing they need to know is whether they have to do anything. So
 * the page says that before anything else: signed in and on file, it says so
 * and offers their copy, and the agreement shown is that copy rather than a
 * blank one; not signed in, it says an existing signature still counts.
 * Signed in and not on file, it says to read on and sign at the end: the form
 * is filled in on the agreement's signature page.
 *
 * Rendered per request, because it reads the session cookie.
 */

export const metadata: Metadata = {
  title: 'Contributor License Agreement - Titanium SDK',
  description:
    'The TiDev Contributor License Agreement, which every code contributor signs before a pull request can be merged. Read it and sign it here.',
  alternates: { canonical: `${SITE_URL}/contribute/cla` },
};

/** Served from `public/`. Also the template signed copies are rendered from. */
const CLA_PDF = '/contribute/cla/CONTRIBUTOR_CLA_1.2.pdf';
const CLA_PAGES = 5;
/**
 * The signed-in person's own signed copy. Every one on file has the
 * template's five pages, including the ones imported from tidev.io.
 */
const SIGNED_PDF = '/contribute/cla/download';

const button =
  'inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-sm transition-colors hover:border-border-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus';

export default async function ContributorLicenseAgreementPage({
  searchParams,
}: PageProps<'/contribute/cla'>) {
  const session = await currentSession();
  const signInFailed = (await searchParams).signin === 'failed';

  let record: SignatureRecord | null = null;
  let lookupFailed = false;
  if (session) {
    try {
      record = await findRecord(session.login);
    } catch (err) {
      console.error('cla: could not look up the signed-in user', err);
      lookupFailed = true;
    }
  }
  const canSign = session && !record && !lookupFailed;

  return (
    // Gutters, matching /contribute. This route has no layout of its own.
    <div className="mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8">
      <div className="max-w-3xl py-10">
        <p className="text-sm">
          <a href="/contribute" className="text-link hover:underline">
            Contribute
          </a>
        </p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-balance">
          Contributor License Agreement
        </h1>

        <div className="mt-8">
          {signInFailed && !session && (
            <Notice tone="warning" title="Signing in didn't work">
              GitHub didn&apos;t sign you in, or you cancelled. Try again, and if it keeps failing,
              ask in the{' '}
              <a href="/slack" className="text-link hover:underline">
                community Slack
              </a>
              .
            </Notice>
          )}
          {session && record && (
            <Signed date={signedOn(record)} claVersion={record.claVersion ?? CLA_VERSION} />
          )}
          {canSign && (
            <Notice
              title={`Signed in as ${session.login}`}
              footer={
                <>
                  Not you? <SignOut />
                </>
              }
            >
              Read the agreement, then fill in your details on its last page and sign. It takes a
              couple of minutes.{' '}
              <a href="#sign" className="text-link hover:underline">
                Go to the signature page
              </a>
              .
            </Notice>
          )}
          {session && lookupFailed && (
            <Notice tone="warning" title="We can't check your signature right now">
              The signed agreements couldn&apos;t be reached. If you&apos;ve signed before, there is
              nothing to do. Otherwise, try again in a few minutes.
            </Notice>
          )}
          {!session && !signInFailed && (
            <Notice title="Already signed? There's nothing to do.">
              Your agreement is on file, and the CLA check on your pull requests recognises it. Sign
              in with GitHub below if you want a copy. If you haven&apos;t signed, read the
              agreement and sign at the end. It takes a couple of minutes.
            </Notice>
          )}
        </div>

        <section aria-labelledby="about" className="mt-12">
          <h2 id="about" className="text-xl font-semibold tracking-tight">
            About the agreement
          </h2>
          <p className="mt-2 text-text-muted">
            Before we can accept a pull request, its author must have a signed Contributor License
            Agreement on file with TiDev, Inc. It is an agreement between an individual and TiDev,
            and it assigns ownership of the code, documentation and other contributions you make to
            TiDev. That keeps the ownership of the project clear, and avoids disputes later.
          </p>
          <p className="mt-3 text-text-muted">
            Check that your employer allows you to sign it before contributing.
          </p>
        </section>

        <section aria-labelledby="agreement" className="mt-12">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <h2 id="agreement" className="text-xl font-semibold tracking-tight">
              {record ? 'Your signed agreement' : 'The agreement'}
            </h2>
            {record ? (
              <a href={SIGNED_PDF} className={button}>
                Download your copy (PDF)
              </a>
            ) : (
              <a href={CLA_PDF} className={button}>
                Download (PDF, version {CLA_VERSION})
              </a>
            )}
          </div>
          <div className="mt-5">
            {/* Somebody who has signed sees their own copy, not a blank one. */}
            {record ? (
              <Agreement src={SIGNED_PDF} pages={CLA_PAGES} />
            ) : canSign ? (
              <SignForm
                login={session.login}
                name={session.name}
                company={session.company}
                emails={session.emails}
                claVersion={CLA_VERSION}
                date={agreementDate(new Date())}
                src={CLA_PDF}
                pages={CLA_PAGES}
              />
            ) : (
              <Agreement src={CLA_PDF} pages={CLA_PAGES} />
            )}
          </div>
        </section>

        {!session && (
          <section aria-labelledby="sign-heading" id="sign" className="mt-12 scroll-mt-20">
            <h2 id="sign-heading" className="text-xl font-semibold tracking-tight">
              Sign the agreement
            </h2>
            <p className="mt-2 text-text-muted">
              Sign in with GitHub, so the CLA check knows the signature is yours. We read your
              username, your public profile and your verified email addresses, and nothing else.
            </p>
            <p className="mt-5">
              <a
                href="/contribute/cla/sign-in"
                className="inline-flex rounded-md bg-link px-5 py-2.5 text-sm font-medium text-bg transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
              >
                Sign in with GitHub
              </a>
            </p>
          </section>
        )}

        {session && !canSign && (
          <div className="mt-12">
            <SignOut />
          </div>
        )}
      </div>
    </div>
  );
}

function Notice({
  title,
  tone,
  children,
  footer,
}: {
  title: string;
  tone?: 'warning';
  children: React.ReactNode;
  /** Below the text, outside its paragraph, so it can hold a form. */
  footer?: React.ReactNode;
}) {
  return (
    <div
      role="status"
      className={`rounded-lg border p-5 text-text-muted ${tone === 'warning' ? 'border-warning/60 bg-warning/5' : 'border-border bg-surface/40'}`}
    >
      <h2 className="text-base font-semibold tracking-tight text-text">{title}</h2>
      <p className="mt-2">{children}</p>
      {footer && <div className="mt-3 text-sm">{footer}</div>}
    </div>
  );
}

function SignOut() {
  return (
    <form action="/contribute/cla/sign-out" method="post" className="inline">
      <button type="submit" className="text-sm text-link hover:underline">
        Sign out
      </button>
    </form>
  );
}

/** "4 December 2026" for a timestamp, and for a legacy record's bare date. */
function signedOn(record: SignatureRecord): string {
  const date = new Date(record.signedAt);
  return Number.isNaN(date.getTime())
    ? (record.legacy?.date ?? 'an earlier date')
    : agreementDate(date);
}
