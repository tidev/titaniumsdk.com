'use client';

import { Agreement } from './agreement';
import { SignaturePad, type SignaturePadHandle } from './signature-pad';
import { PAGE_HEIGHT, PAGE_WIDTH, ROWS, SIGNATURE_BOX, SIGNER_LINE } from '@/lib/cla/layout';
import localFont from 'next/font/local';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';

/**
 * The agreement, with the signing form filled in on its last page (TI-107).
 *
 * Where there's room, the fields sit on the signature page's own lines, in the
 * places the signed PDF will print them, as they did on tidev.io: you fill in
 * the document you're signing. The signature line opens a dialog to type a
 * signature or draw one. On a narrow screen the page would be too small to
 * type on, so the same fields stack beneath it with labels instead. A
 * container query on the page decides, so there's one set of fields and no
 * script measuring anything.
 *
 * The box to tick and the button come after the page, with the errors.
 *
 * Posts JSON to `./sign`, which does every check again. The checks here are
 * only so people find out sooner.
 */

/** The script typed signatures are set in, here and in the PDF. Loaded only once somebody types one. */
const hurricane = localFont({
  src: '../../lib/cla/assets/Hurricane-Regular.ttf',
  display: 'swap',
  preload: false,
});

export interface SignFormProps {
  login: string;
  name: string;
  company: string;
  emails: string[];
  claVersion: string;
  /** Today, as the signed copy will print it. */
  date: string;
  /** The agreement to show, and to lay the fields over. */
  src: string;
  pages: number;
}

type Field = 'name' | 'email' | 'title' | 'company' | 'signature' | 'agree';
type Errors = Partial<Record<Field | 'form', string>>;

/** A signature somebody has adopted. A drawn one is a PNG data URL. */
type Signature = { kind: 'type'; text: string } | { kind: 'draw'; png: string };

/**
 * Places a box on the signature page, in points. Only takes effect where the
 * page is wide enough: see `ON_PAGE`.
 */
function place(x: number, top: number, width: number, height: number): CSSProperties {
  const pct = (value: number, of: number) => `${(value / of) * 100}%`;
  return {
    '--x': pct(x, PAGE_WIDTH),
    '--y': pct(top, PAGE_HEIGHT),
    '--w': pct(width, PAGE_WIDTH),
    '--h': pct(height, PAGE_HEIGHT),
  } as CSSProperties;
}

/** A row's box: on its printed rule, which is five points under the text baseline. */
const row = (baseline: number) => place(SIGNER_LINE.x, baseline - 16, SIGNER_LINE.width, 20);

/**
 * At 36rem the page is about 580 pixels wide and its text is about 10 pixels
 * high, which is as small as it's still comfortable to type on. Below that
 * the fields stack.
 */
const ON_PAGE = '@xl:absolute @xl:mt-0 @xl:left-(--x) @xl:top-(--y) @xl:w-(--w) @xl:h-(--h)';

/** Stacked: the site's input. On the page: a tinted box on the printed rule, in black, at 12pt. */
const control =
  'mt-1.5 w-full rounded-md border border-border bg-field px-3 py-2 text-base focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus aria-[invalid=true]:border-danger ' +
  '@xl:mt-0 @xl:h-full @xl:rounded-sm @xl:border-0 @xl:bg-accent-100/70 @xl:px-[0.4cqw] @xl:py-0 @xl:text-[length:2cqw] @xl:text-black @xl:scheme-light @xl:focus-visible:outline-offset-0 @xl:aria-[invalid=true]:bg-danger-100 @xl:aria-[invalid=true]:outline-2 @xl:aria-[invalid=true]:outline-danger-600';

/** Labels stand in for the page's own printed captions, so on the page they're for screen readers only. */
const label = 'block text-sm font-medium @xl:sr-only';

export function SignForm(props: SignFormProps) {
  const router = useRouter();
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);

  const [name, setName] = useState(props.name);
  const [email, setEmail] = useState(props.emails[0] ?? '');
  const [title, setTitle] = useState('');
  const [company, setCompany] = useState(props.company);
  const [signature, setSignature] = useState<Signature | null>(null);
  const [agree, setAgree] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const [signed, setSigned] = useState<{ date: string } | null>(null);
  const errorSummary = useRef<HTMLDivElement>(null);

  // Their copy now, as the page shows it once it has refreshed.
  if (signed) {
    return (
      <>
        <Agreement src="/contribute/cla/download" pages={props.pages} />
        <div className="mt-6">
          <Signed date={signed.date} claVersion={props.claVersion} />
        </div>
      </>
    );
  }

  if (!props.emails.length) {
    return (
      <>
        <Agreement src={props.src} pages={props.pages} />
        <div
          id="sign"
          className="mt-6 scroll-mt-20 rounded-lg border border-border bg-surface/40 p-5"
        >
          <h3 className="font-semibold">Add an email address to GitHub first</h3>
          <p className="mt-2 text-text-muted">
            The agreement needs an email address GitHub has verified for your account, and GitHub
            didn&apos;t give us one. Add or verify one in{' '}
            <a href="https://github.com/settings/emails" className="text-link hover:underline">
              your GitHub email settings
            </a>
            , then sign out and sign in again. Addresses ending in users.noreply.github.com
            don&apos;t count, because nobody can be reached at them.
          </p>
        </div>
      </>
    );
  }

  const fieldId = (key: Field) => `${id}-${key}`;

  const check = (): Errors => {
    const found: Errors = {};
    if (!signature) found.signature = 'Sign on the signature line.';
    if (!name.trim()) found.name = 'Enter your full name.';
    if (!email) found.email = 'Choose an email address.';
    if (!agree) found.agree = 'Tick the box to confirm you agree to the CLA.';
    return found;
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const found = check();
    setErrors(found);
    if (Object.keys(found).length) {
      requestAnimationFrame(() => errorSummary.current?.focus());
      return;
    }

    setBusy(true);
    try {
      const res = await fetch('/contribute/cla/sign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email, title, company, agree, signature }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        date?: string;
        error?: string;
        field?: Field;
      };
      if (res.ok && body.date) {
        setSigned({ date: body.date });
        // So the rest of the page, and a reload, show the signed state too.
        // The notice that says so is at the top.
        router.refresh();
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      if (res.status === 409) {
        router.refresh();
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      setErrors({
        [body.field ?? 'form']:
          body.error ?? 'Something went wrong, and nothing was signed. Try again in a moment.',
      });
    } catch {
      setErrors({
        form: 'The site could not be reached, and nothing was signed. Check your connection and try again.',
      });
    } finally {
      setBusy(false);
    }
    requestAnimationFrame(() => errorSummary.current?.focus());
  };

  const field = (key: Field) => ({
    id: fieldId(key),
    'aria-invalid': errors[key] ? true : undefined,
    'aria-describedby': errors[key] ? `${fieldId(key)}-error` : undefined,
  });
  const errorList = Object.entries(errors).filter(([, v]) => v) as [Field | 'form', string][];

  const fields = (
    <div className="mt-6 space-y-5 @xl:mt-0 @xl:space-y-0">
      <div
        className={ON_PAGE}
        style={place(SIGNER_LINE.x, SIGNATURE_BOX.y - 42, SIGNER_LINE.width, 42)}
      >
        <span id={`${fieldId('signature')}-label`} className={label}>
          Signature
        </span>
        <button
          type="button"
          onClick={() => dialog.current?.showModal()}
          aria-labelledby={`${fieldId('signature')}-label ${fieldId('signature')}`}
          {...field('signature')}
          className={`mt-1.5 flex h-24 w-full items-end overflow-hidden rounded-md border border-border bg-white px-4 pb-2 text-left text-black focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus aria-[invalid=true]:border-danger @xl:mt-0 @xl:h-full @xl:rounded-sm @xl:border-0 @xl:px-[0.4cqw] @xl:pb-[0.3cqw] @xl:aria-[invalid=true]:bg-danger-100 @xl:aria-[invalid=true]:outline-2 @xl:aria-[invalid=true]:outline-danger-600 ${signature ? '@xl:bg-transparent @xl:hover:bg-accent-100/40' : '@xl:bg-accent-100/70 @xl:hover:bg-accent-100'}`}
        >
          {signature?.kind === 'type' && (
            <span
              className={`pr-4 text-5xl leading-none whitespace-nowrap @xl:text-[length:4.6cqw] ${hurricane.className}`}
            >
              <span className="sr-only">Signed: </span>
              {signature.text}
            </span>
          )}
          {signature?.kind === 'draw' && (
            // eslint-disable-next-line @next/next/no-img-element -- a data URL drawn a moment ago
            <img
              src={signature.png}
              alt="Your drawn signature"
              className="h-full max-w-full object-contain object-left-bottom"
            />
          )}
          {!signature && (
            <span className="flex items-center gap-2 self-center text-sm font-medium text-neutral-700 @xl:text-[length:2cqw]">
              <PenIcon />
              Sign here
            </span>
          )}
        </button>
        {signature && (
          <span className="mt-1.5 block text-sm text-text-subtle @xl:sr-only">
            Select it to change your signature.
          </span>
        )}
      </div>

      <div className={ON_PAGE} style={row(ROWS.name)}>
        <label htmlFor={fieldId('name')} className={label}>
          Full name
        </label>
        <input
          className={control}
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoComplete="name"
          maxLength={100}
          required
          {...field('name')}
        />
      </div>

      <div className={ON_PAGE} style={row(ROWS.title)}>
        <label htmlFor={fieldId('title')} className={label}>
          Title <span className="font-normal text-text-subtle">(optional)</span>
        </label>
        <input
          className={control}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          autoComplete="organization-title"
          maxLength={100}
          {...field('title')}
        />
      </div>

      <div className={ON_PAGE} style={row(ROWS.company)}>
        <label htmlFor={fieldId('company')} className={label}>
          Company <span className="font-normal text-text-subtle">(optional)</span>
        </label>
        <input
          className={control}
          value={company}
          onChange={(e) => setCompany(e.target.value)}
          autoComplete="organization"
          maxLength={100}
          {...field('company')}
        />
      </div>

      <div className={ON_PAGE} style={row(ROWS.email)}>
        <label htmlFor={fieldId('email')} className={label}>
          Email <span className="font-normal text-text-subtle">(verified on GitHub)</span>
        </label>
        <select
          className={control}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          {...field('email')}
        >
          {props.emails.map((address) => (
            <option key={address} value={address}>
              {address}
            </option>
          ))}
        </select>
      </div>

      {/* Filled in for you, as the signed copy will have them. */}
      <Fixed label="Date" value={props.date} style={row(ROWS.date)} />
      <Fixed label="GitHub username" value={props.login} style={row(ROWS.login)} />
    </div>
  );

  return (
    <form onSubmit={submit} noValidate>
      <Agreement src={props.src} pages={props.pages} lastPage={fields} lastPageId="sign" />

      <div className="mt-8 space-y-6">
        {errorList.length > 0 && (
          <div
            ref={errorSummary}
            tabIndex={-1}
            role="alert"
            className="rounded-lg border border-danger/60 bg-danger/5 p-4 text-sm focus:outline-none"
          >
            <p className="font-semibold">
              {errors.form
                ? 'Your signature was not saved.'
                : 'Check the signature page before signing.'}
            </p>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              {errorList.map(([key, value]) =>
                key === 'form' ? (
                  <li key={key}>{value}</li>
                ) : (
                  <li key={key} id={`${fieldId(key)}-error`}>
                    {/* The field may be a page's height away; this takes you back to it. */}
                    <a
                      href={`#${fieldId(key)}`}
                      onClick={(e) => {
                        e.preventDefault();
                        const target = document.getElementById(fieldId(key));
                        target?.scrollIntoView({ block: 'center' });
                        target?.focus({ preventScroll: true });
                      }}
                      className="text-link hover:underline"
                    >
                      {value}
                    </a>
                  </li>
                )
              )}
            </ul>
          </div>
        )}

        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            checked={agree}
            onChange={(e) => setAgree(e.target.checked)}
            className="mt-1 size-4 shrink-0 accent-link"
            {...field('agree')}
          />
          <span>
            I have read the TiDev Contributor License Agreement, version {props.claVersion}, and I
            agree to it.
          </span>
        </label>

        <button
          type="submit"
          disabled={busy}
          className="rounded-md bg-link px-5 py-2.5 text-sm font-medium text-bg transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:opacity-60"
        >
          {busy ? 'Signing…' : 'Sign the CLA'}
        </button>
      </div>

      <SignatureDialog
        ref={dialog}
        name={name}
        current={signature}
        onAdopt={(adopted) => {
          setSignature(adopted);
          setErrors((prev) => ({ ...prev, signature: undefined }));
        }}
      />
    </form>
  );
}

/** A value the form fills in itself: today's date, and the GitHub login. */
function Fixed({
  label: caption,
  value,
  style,
}: {
  label: string;
  value: string;
  style: CSSProperties;
}) {
  return (
    <p className={`text-sm @xl:flex @xl:items-center @xl:px-[0.4cqw] ${ON_PAGE}`} style={style}>
      <span className="font-medium @xl:sr-only">{caption}: </span>
      <span className="text-text-muted @xl:text-[length:2cqw] @xl:text-black">{value}</span>
    </p>
  );
}

/**
 * Typing or drawing a signature, then adopting it.
 *
 * A modal `<dialog>`, as elsewhere on the site: `showModal()` traps focus,
 * Esc closes it, and the page behind is inert. Nothing changes on the page
 * until "Use this signature", so cancelling leaves the last one in place.
 *
 * Typing is the default. It's quicker, it works from a keyboard alone, and
 * the PDF sets it in the same script as the preview here. It starts as the
 * name on the form, and follows it until edited.
 */
function SignatureDialog({
  ref,
  name,
  current,
  onAdopt,
}: {
  ref: React.Ref<HTMLDialogElement>;
  name: string;
  current: Signature | null;
  onAdopt: (signature: Signature) => void;
}) {
  const id = useId();
  const self = useRef<HTMLDialogElement | null>(null);
  const pad = useRef<SignaturePadHandle>(null);
  const [kind, setKind] = useState<'type' | 'draw'>(current?.kind ?? 'type');
  const [typed, setTyped] = useState<string | null>(null);
  const [drawn, setDrawn] = useState(false);
  const [error, setError] = useState('');
  const text = typed ?? name;

  // A complaint from last time isn't news when it opens again.
  useEffect(() => {
    const el = self.current;
    if (!el) return;
    const reset = () => setError('');
    el.addEventListener('close', reset);
    return () => el.removeEventListener('close', reset);
  }, []);

  const adopt = () => {
    if (kind === 'type') {
      if (!text.trim()) return setError('Type your signature.');
      onAdopt({ kind, text: text.trim() });
    } else {
      const png = drawn ? pad.current?.toPng() : null;
      if (!png) return setError('Draw your signature in the box, or switch to typing it.');
      onAdopt({ kind, png });
    }
    self.current?.close();
  };

  return (
    <dialog
      ref={(el) => {
        self.current = el;
        if (typeof ref === 'function') ref(el);
        else if (ref) ref.current = el;
      }}
      aria-labelledby={`${id}-title`}
      onClick={(e) => {
        // Clicking the backdrop resolves to the dialog element itself.
        if (e.target === self.current) self.current?.close();
      }}
      className="m-auto w-[min(36rem,calc(100vw-2rem))] max-w-none rounded-lg border border-border bg-surface p-0 text-text backdrop:bg-black/50"
    >
      <div className="p-5 sm:p-6">
        <h2 id={`${id}-title`} className="text-lg font-semibold tracking-tight">
          Your signature
        </h2>

        <div
          role="radiogroup"
          aria-label="How to sign"
          className="mt-4 inline-flex rounded-md border border-border p-0.5 text-sm"
        >
          {(['type', 'draw'] as const).map((option) => (
            <label
              key={option}
              className="cursor-pointer rounded px-3 py-1.5 has-checked:bg-surface-raised has-checked:font-medium has-focus-visible:outline-2 has-focus-visible:outline-focus"
            >
              <input
                type="radio"
                name={`${id}-kind`}
                value={option}
                checked={kind === option}
                onChange={() => {
                  setKind(option);
                  // The pad starts empty each time it's shown.
                  if (option === 'draw') setDrawn(false);
                  setError('');
                }}
                className="sr-only"
              />
              {option === 'type' ? 'Type it' : 'Draw it'}
            </label>
          ))}
        </div>

        {kind === 'type' ? (
          <div className="mt-4">
            <label htmlFor={`${id}-typed`} className="block text-sm text-text-muted">
              Type your signature
            </label>
            <input
              id={`${id}-typed`}
              className="mt-1.5 w-full rounded-md border border-border bg-field px-3 py-2 text-base focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
              value={text}
              onChange={(e) => {
                setTyped(e.target.value);
                setError('');
              }}
              autoComplete="off"
              maxLength={100}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${id}-error` : undefined}
            />
            <div
              aria-hidden
              className={`mt-3 flex h-24 items-end overflow-hidden rounded-md border border-border bg-white px-4 pb-3 text-5xl leading-none text-black ${hurricane.className}`}
            >
              <span className="border-b border-neutral-300 pr-6 pb-1 whitespace-nowrap">
                {text || ' '}
              </span>
            </div>
          </div>
        ) : (
          <div className="mt-4">
            <p id={`${id}-draw-label`} className="text-sm text-text-muted">
              Draw your signature in the box, with a mouse, a pen or your finger.
            </p>
            <div className="mt-1.5">
              <SignaturePad
                ref={pad}
                onChange={(empty) => {
                  setDrawn(!empty);
                  setError('');
                }}
                labelledBy={`${id}-draw-label`}
              />
            </div>
            <button
              type="button"
              onClick={() => pad.current?.clear()}
              className="mt-2 rounded-md border border-border px-3 py-1.5 text-sm transition-colors hover:border-border-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
            >
              Clear
            </button>
          </div>
        )}

        {error && (
          <p id={`${id}-error`} role="alert" className="mt-3 text-sm text-danger">
            {error}
          </p>
        )}

        <div className="mt-6 flex flex-wrap justify-end gap-3">
          <button
            type="button"
            onClick={() => self.current?.close()}
            className="rounded-md border border-border px-4 py-2 text-sm transition-colors hover:border-border-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={adopt}
            className="rounded-md bg-link px-4 py-2 text-sm font-medium text-bg transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
          >
            Use this signature
          </button>
        </div>
      </div>
    </dialog>
  );
}

function PenIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="size-[1.2em]"
      aria-hidden="true"
    >
      <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  );
}

export function Signed({ date, claVersion }: { date: string; claVersion: string }) {
  return (
    <div role="status" className="rounded-lg border border-success/60 bg-success/5 p-5">
      <h3 className="text-base font-semibold tracking-tight">You&apos;ve signed the CLA</h3>
      <p className="mt-2 text-text-muted">
        You signed version {claVersion} on {date}. Thank you.
      </p>
      <RerunAdvice />
      <p className="mt-4">
        <a
          href="/contribute/cla/download"
          className="inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-sm transition-colors hover:border-border-strong"
        >
          Download your signed agreement (PDF)
        </a>
      </p>
    </div>
  );
}

/** How to get a failed check to pass. Contributors from forks can't press Re-run themselves. */
export function RerunAdvice() {
  return (
    <p className="mt-3 text-text-muted">
      If a pull request is waiting on the CLA check, run the check again: push a commit to the pull
      request, or close and reopen it. A maintainer can also re-run it for you. It passes straight
      away.
    </p>
  );
}
