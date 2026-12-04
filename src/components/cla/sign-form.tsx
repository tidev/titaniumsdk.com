'use client';

import { SignaturePad, type SignaturePadHandle } from './signature-pad';
import localFont from 'next/font/local';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState } from 'react';

/**
 * The signing form (TI-107).
 *
 * Name, email, title and company, a signature, and a box to tick. Typing the
 * signature is the default: it is quicker, it works from a keyboard alone,
 * and it comes out in the PDF in the same script font shown here. Drawing is
 * one choice away.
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
}

type Errors = Partial<
  Record<'form' | 'name' | 'email' | 'title' | 'company' | 'signature' | 'agree', string>
>;

const input =
  'w-full rounded-md border border-border bg-field px-3 py-2 text-base placeholder:text-text-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus aria-[invalid=true]:border-danger';

export function SignForm(props: SignFormProps) {
  const router = useRouter();
  const id = useId();
  const pad = useRef<SignaturePadHandle>(null);

  const [name, setName] = useState(props.name);
  const [email, setEmail] = useState(props.emails[0] ?? '');
  const [title, setTitle] = useState('');
  const [company, setCompany] = useState(props.company);
  const [kind, setKind] = useState<'type' | 'draw'>('type');
  // Follows the name until somebody edits it.
  const [typed, setTyped] = useState<string | null>(null);
  const [drawn, setDrawn] = useState(false);
  const [agree, setAgree] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const [signed, setSigned] = useState<{ date: string } | null>(null);
  const errorSummary = useRef<HTMLDivElement>(null);

  const signature = typed ?? name;

  if (signed) return <Signed date={signed.date} claVersion={props.claVersion} />;

  const check = (): Errors => {
    const found: Errors = {};
    if (!name.trim()) found.name = 'Enter your full name.';
    if (!email) found.email = 'Choose an email address.';
    if (kind === 'type' && !signature.trim()) found.signature = 'Type your signature.';
    if (kind === 'draw' && !drawn) found.signature = 'Draw your signature, or switch to typing it.';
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
        body: JSON.stringify({
          name,
          email,
          title,
          company,
          agree,
          signature:
            kind === 'type' ? { kind, text: signature } : { kind, png: pad.current?.toPng() ?? '' },
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        date?: string;
        error?: string;
        field?: keyof Errors;
      };
      if (res.ok && body.date) {
        setSigned({ date: body.date });
        // So the rest of the page, and a reload, show the signed state too.
        router.refresh();
        return;
      }
      if (res.status === 409) {
        router.refresh();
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

  if (!props.emails.length) {
    return (
      <div className="rounded-lg border border-border bg-surface/40 p-5">
        <h3 className="font-semibold">Add an email address to GitHub first</h3>
        <p className="mt-2 text-text-muted">
          The agreement needs an email address GitHub has verified for your account, and GitHub
          didn&apos;t give us one. Add or verify one in{' '}
          <a href="https://github.com/settings/emails" className="text-link hover:underline">
            your GitHub email settings
          </a>
          , then sign out and sign in again. Addresses ending in users.noreply.github.com don&apos;t
          count, because nobody can be reached at them.
        </p>
      </div>
    );
  }

  const field = (key: keyof Errors) => ({
    'aria-invalid': errors[key] ? true : undefined,
    'aria-describedby': errors[key] ? `${id}-${key}-error` : undefined,
  });
  const message = (key: keyof Errors) =>
    errors[key] ? (
      <p id={`${id}-${key}-error`} className="mt-1.5 text-sm text-danger">
        {errors[key]}
      </p>
    ) : null;
  const errorList = Object.entries(errors).filter(([, v]) => v);

  return (
    <form onSubmit={submit} noValidate className="space-y-6">
      {errorList.length > 0 && (
        <div
          ref={errorSummary}
          tabIndex={-1}
          role="alert"
          className="rounded-lg border border-danger/60 bg-danger/5 p-4 text-sm focus:outline-none"
        >
          <p className="font-semibold">
            {errors.form ? 'Your signature was not saved.' : 'Check the form before signing.'}
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {errorList.map(([key, value]) => (
              <li key={key}>{value}</li>
            ))}
          </ul>
        </div>
      )}

      <div>
        <label htmlFor={`${id}-name`} className="block text-sm font-medium">
          Full name
        </label>
        <input
          id={`${id}-name`}
          className={`mt-1.5 ${input}`}
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoComplete="name"
          maxLength={100}
          required
          {...field('name')}
        />
        {message('name')}
      </div>

      <div>
        <label htmlFor={`${id}-email`} className="block text-sm font-medium">
          Email
        </label>
        <select
          id={`${id}-email`}
          className={`mt-1.5 ${input}`}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          aria-describedby={`${id}-email-hint`}
          {...(errors.email ? field('email') : {})}
        >
          {props.emails.map((address) => (
            <option key={address} value={address}>
              {address}
            </option>
          ))}
        </select>
        <p id={`${id}-email-hint`} className="mt-1.5 text-sm text-text-subtle">
          The addresses GitHub has verified for your account.
        </p>
        {message('email')}
      </div>

      <div className="grid gap-6 sm:grid-cols-2">
        <div>
          <label htmlFor={`${id}-title`} className="block text-sm font-medium">
            Title <span className="font-normal text-text-subtle">(optional)</span>
          </label>
          <input
            id={`${id}-title`}
            className={`mt-1.5 ${input}`}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            autoComplete="organization-title"
            maxLength={100}
            {...field('title')}
          />
          {message('title')}
        </div>
        <div>
          <label htmlFor={`${id}-company`} className="block text-sm font-medium">
            Company <span className="font-normal text-text-subtle">(optional)</span>
          </label>
          <input
            id={`${id}-company`}
            className={`mt-1.5 ${input}`}
            value={company}
            onChange={(e) => setCompany(e.target.value)}
            autoComplete="organization"
            maxLength={100}
            {...field('company')}
          />
          {message('company')}
        </div>
      </div>

      <fieldset>
        <legend className="text-sm font-medium">Signature</legend>
        <div className="mt-2 inline-flex rounded-md border border-border p-0.5 text-sm">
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
                onChange={() => setKind(option)}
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
              className={`mt-1.5 ${input}`}
              value={signature}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              maxLength={100}
              {...field('signature')}
            />
            <div
              aria-hidden
              className={`mt-3 flex h-24 items-end overflow-hidden rounded-md border border-border bg-white px-4 pb-3 text-5xl leading-none text-black ${hurricane.className}`}
            >
              <span className="border-b border-neutral-300 pr-6 pb-1 whitespace-nowrap">
                {signature || ' '}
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
                onChange={(empty) => setDrawn(!empty)}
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
        {message('signature')}
      </fieldset>

      <div>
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
        {message('agree')}
      </div>

      <button
        type="submit"
        disabled={busy}
        className="rounded-md bg-link px-5 py-2.5 text-sm font-medium text-bg transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:opacity-60"
      >
        {busy ? 'Signing…' : 'Sign the CLA'}
      </button>
    </form>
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
