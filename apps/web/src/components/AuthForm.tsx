"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { credentialsSchema, type PublicUser } from "shared";
import { api, ApiRequestError } from "@/lib/api";

type Mode = "login" | "signup";

const COPY: Record<Mode, { title: string; cta: string; alt: string; altHref: string; altCta: string }> = {
  login: {
    title: "Sign in",
    cta: "Sign in",
    alt: "New here?",
    altHref: "/signup",
    altCta: "Create an account",
  },
  signup: {
    title: "Create your account",
    cta: "Create account",
    alt: "Already have an account?",
    altHref: "/login",
    altCta: "Sign in",
  },
};

export function AuthForm({ mode }: { mode: Mode }) {
  const router = useRouter();
  const copy = COPY[mode];
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  // Already signed in? Skip the form.
  useEffect(() => {
    api<{ user: PublicUser }>("/auth/me")
      .then(() => router.replace("/"))
      .catch(() => {});
  }, [router]);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFormError(null);
    const form = new FormData(e.currentTarget);
    const parsed = credentialsSchema.safeParse({
      email: form.get("email"),
      password: form.get("password"),
    });
    if (!parsed.success) {
      const errs: Record<string, string[]> = {};
      for (const issue of parsed.error.issues) (errs[String(issue.path[0])] ??= []).push(issue.message);
      setFieldErrors(errs);
      return;
    }
    setFieldErrors({});
    setPending(true);
    try {
      await api<{ user: PublicUser }>(`/auth/${mode}`, {
        method: "POST",
        body: JSON.stringify(parsed.data),
      });
      router.replace("/");
      router.refresh();
    } catch (err) {
      if (err instanceof ApiRequestError) {
        setFormError(err.message);
        if (err.details) setFieldErrors(err.details);
      } else {
        setFormError("Could not reach the server. Try again.");
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="flex flex-1 items-center justify-center px-4 py-16">
      <div className="w-full max-w-sm">
        <p className="mb-8 text-sm font-semibold tracking-tight text-zinc-500">DocChat</p>
        <h1 className="mb-6 text-2xl font-semibold tracking-tight">{copy.title}</h1>
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          <Field label="Email" name="email" type="email" autoComplete="email" errors={fieldErrors.email} />
          <Field
            label="Password"
            name="password"
            type="password"
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            hint={mode === "signup" ? "At least 8 characters" : undefined}
            errors={fieldErrors.password}
          />
          {formError && (
            <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">
              {formError}
            </p>
          )}
          <button
            type="submit"
            disabled={pending}
            className="w-full rounded-md bg-zinc-900 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-zinc-700 disabled:opacity-60 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
          >
            {pending ? "Please wait…" : copy.cta}
          </button>
        </form>
        <p className="mt-6 text-sm text-zinc-500">
          {copy.alt}{" "}
          <Link href={copy.altHref} className="font-medium text-zinc-900 underline-offset-4 hover:underline dark:text-zinc-100">
            {copy.altCta}
          </Link>
        </p>
      </div>
    </main>
  );
}

function Field(props: {
  label: string;
  name: string;
  type: string;
  autoComplete: string;
  hint?: string;
  errors?: string[];
}) {
  const id = `field-${props.name}`;
  const describedBy = props.errors?.length ? `${id}-error` : props.hint ? `${id}-hint` : undefined;
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium">
        {props.label}
      </label>
      <input
        id={id}
        name={props.name}
        type={props.type}
        autoComplete={props.autoComplete}
        aria-invalid={props.errors?.length ? true : undefined}
        aria-describedby={describedBy}
        className="w-full rounded-md border border-zinc-300 bg-transparent px-3 py-2 text-sm outline-none transition focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10 aria-invalid:border-red-500 dark:border-zinc-700 dark:focus:border-zinc-300"
      />
      {props.errors?.length ? (
        <p id={`${id}-error`} className="mt-1 text-xs text-red-600">
          {props.errors[0]}
        </p>
      ) : props.hint ? (
        <p id={`${id}-hint`} className="mt-1 text-xs text-zinc-500">
          {props.hint}
        </p>
      ) : null}
    </div>
  );
}
