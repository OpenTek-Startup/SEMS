"use client";

import { useEffect, useState, useSyncExternalStore, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useLoginMfaMutation, useLoginMutation, useRestoreSessionMutation } from "@/lib/api/authApi";
import { apiErrorMessage, httpStatus } from "@/lib/api/baseApi";
import { useGetCurrentTenantQuery } from "@/lib/api/healthApi";
import { DEV_TENANT, DEV_TENANT_SWITCH, devTenant, setDevTenant } from "@/lib/config";
import { useAppSelector } from "@/store/hooks";
import { fieldClass, labelClass, primaryButtonClass, secondaryButtonClass } from "@/components/ui/styles";

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 3)
    .map((word) => word[0]?.toUpperCase())
    .join("");
}

/** The school chosen in this browser (development); the server render uses NEXT_PUBLIC_TENANT. */
const noSubscription = () => () => {};
function useDevTenant(): string {
  return useSyncExternalStore(noSubscription, devTenant, () => DEV_TENANT);
}

/** Schools offered by the picker; the Super Admin signs in to the platform (no school). */
const SCHOOL_CHOICES = [
  { slug: "northfield", label: "Northfield (secondary)" },
  { slug: "sunrise", label: "Sunrise (secondary)" },
  { slug: "brightfuture", label: "Bright Future (primary)" },
  { slug: "mountcameroon", label: "Mount Cameroon Institute (university)" },
  { slug: "", label: "Platform (Super Admin only)" },
];
const OTHER = "__other__";

/**
 * Development and hosted demo: choose the school at the top of the form. The
 * choice is kept in this browser and the page reloads so every request uses it.
 */
function SchoolPicker({ current }: { current: string }) {
  const listed = SCHOOL_CHOICES.some((choice) => choice.slug === current);
  const [other, setOther] = useState(listed ? "" : current);
  const [typing, setTyping] = useState(!listed);

  function apply(slug: string) {
    const clean = slug.trim().toLowerCase();
    setDevTenant(clean === DEV_TENANT ? null : clean);
    window.location.reload();
  }

  return (
    <div className="mt-6 rounded-lg border border-line bg-white p-3">
      <label htmlFor="school-picker" className={labelClass}>
        School
      </label>
      <select
        id="school-picker"
        value={typing ? OTHER : current}
        onChange={(e) => {
          if (e.target.value === OTHER) setTyping(true);
          else apply(e.target.value);
        }}
        className={fieldClass}
      >
        {SCHOOL_CHOICES.map((choice) => (
          <option key={choice.slug || "platform"} value={choice.slug}>
            {choice.label}
          </option>
        ))}
        <option value={OTHER}>Another school…</option>
      </select>
      {typing && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (other.trim()) apply(other);
          }}
          className="mt-2 flex items-end gap-2"
        >
          <input
            aria-label="School code"
            value={other}
            onChange={(e) => setOther(e.target.value)}
            placeholder="school code, e.g. northfield"
            className={fieldClass}
          />
          <button type="submit" className={`${secondaryButtonClass} h-11 shrink-0`}>
            Use
          </button>
        </form>
      )}
      <p className="mt-2 text-xs text-muted">
        School accounts sign in to their school. Choose Platform only for the Super Admin.
      </p>
    </div>
  );
}

/** Sign-in page, as in mockup 01 (school panel on the left, form on the right). */
export default function LoginScreen() {
  const router = useRouter();
  const auth = useAppSelector((state) => state.auth);
  const school = useGetCurrentTenantQuery();
  const tenant = useDevTenant();
  const [login, { isLoading }] = useLoginMutation();
  const [loginMfa, mfaState] = useLoginMfaMutation();
  // Set when the password was right and a second factor is on: the code is asked next.
  const [challenge, setChallenge] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [restoreSession] = useRestoreSessionMutation();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Already signed in on this device? Skip the form.
  useEffect(() => {
    if (auth.status === "unknown") void restoreSession();
  }, [auth.status, restoreSession]);

  useEffect(() => {
    if (auth.status === "authenticated") {
      router.replace(auth.user?.mustChangePassword ? "/change-password" : "/dashboard");
    }
  }, [auth.status, auth.user?.mustChangePassword, router]);

  const unknownSchool = httpStatus(school.error) === 404;
  // No school in the request (none chosen): platform Super Admin sign-in.
  const platform = httpStatus(school.error) === 400;
  const schoolName = school.data?.name ?? (platform ? "YESE platform" : undefined);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    try {
      const result = await login({ email: email.trim(), password }).unwrap();
      if ("mfaRequired" in result) {
        setChallenge(result.mfaToken);
        setCode("");
      }
      // Otherwise the redirect happens in the effect above once the store says "authenticated".
    } catch (err) {
      const message = apiErrorMessage(err, "Sign-in failed. Please try again.");
      // A school account tried on the platform: say where to choose the school.
      setError(
        platform && DEV_TENANT_SWITCH && httpStatus(err) === 401
          ? `${message} You are signing in to the platform (Super Admin only). For a school account, choose its school above.`
          : message,
      );
    }
  }

  async function onCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!challenge) return;
    setError(null);
    try {
      await loginMfa({ mfaToken: challenge, code: code.trim() }).unwrap();
    } catch (err) {
      const status = httpStatus(err);
      // The challenge lasts 5 minutes: after that, start again from the password.
      if (status === 401 && apiErrorMessage(err, "").includes("took too long")) setChallenge(null);
      setError(apiErrorMessage(err, "Sign-in failed. Please try again."));
    }
  }

  return (
    <main className="flex flex-1 flex-col md:flex-row">
      {/* School panel */}
      <section className="flex flex-col justify-between gap-10 bg-brand-dark px-8 py-8 text-white md:w-2/5 md:px-10">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand text-base font-bold">
            Y
          </div>
          <p className="font-bold tracking-wide">
            YESE <span className="ml-1 text-xs font-normal text-white/70">by OpenTek</span>
          </p>
        </div>

        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-white/60">
            Your school
          </p>
          <div className="mt-2 flex items-center gap-3">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-white text-sm font-bold text-brand-dark">
              {schoolName ? initials(schoolName) : "…"}
            </div>
            <p className="text-xl font-semibold leading-tight">
              {schoolName ?? (unknownSchool ? "Unknown school" : school.isError ? "Server not reachable" : "Loading…")}
            </p>
          </div>
          <p className="mt-4 max-w-sm text-sm leading-relaxed text-white/80">
            Registers, marks, results and report cards in one place — for
            administrators, teachers, students and parents.
          </p>
        </div>

        <p className="text-xs text-white/60">OpenTek School Enterprise Management System</p>
      </section>

      {/* Form */}
      <section className="flex flex-1 items-center justify-center bg-ground px-4 py-12">
        <div className="w-full max-w-sm">
          <h1 className="text-2xl font-semibold">Sign in</h1>
          <p className="mt-1 text-sm text-muted">Use the account your school gave you.</p>

          {DEV_TENANT_SWITCH && <SchoolPicker key={tenant} current={tenant} />}

          {auth.notice && (
            <p role="status" className="mt-4 rounded-lg bg-warn-bg p-3 text-sm text-warn">
              {auth.notice}
            </p>
          )}
          {unknownSchool && (
            <p role="alert" className="mt-4 rounded-lg bg-err-bg p-3 text-sm text-err">
              School “{tenant}” was not found. Check the school name, or run
              pnpm db:seed in the backend.
            </p>
          )}

          {challenge ? (
            <form onSubmit={onCode} className="mt-6 space-y-4" noValidate>
              <div>
                <label htmlFor="code" className={labelClass}>
                  Code from your authenticator app
                </label>
                <input
                  id="code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  autoFocus
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  className={`${fieldClass} tracking-[0.3em]`}
                  placeholder="123456"
                />
                <p className="mt-1 text-xs text-muted">Lost your phone? Type one of your recovery codes (XXXXX-XXXXX) instead.</p>
              </div>
              {error && (
                <p role="alert" className="rounded-lg bg-err-bg p-3 text-sm text-err">
                  {error}
                </p>
              )}
              <button type="submit" disabled={mfaState.isLoading || code.trim().length < 6} className={primaryButtonClass}>
                {mfaState.isLoading ? "Checking…" : "Continue"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setChallenge(null);
                  setError(null);
                }}
                className="w-full text-center text-sm font-medium text-brand hover:underline"
              >
                Back
              </button>
            </form>
          ) : (
          <form onSubmit={onSubmit} className="mt-6 space-y-4" noValidate>
            <div>
              <label htmlFor="email" className={labelClass}>
                Email
              </label>
              <input
                id="email"
                type="email"
                autoComplete="username"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={fieldClass}
              />
            </div>

            <div>
              <div className="flex items-center justify-between">
                <label htmlFor="password" className={labelClass}>
                  Password
                </label>
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="text-xs font-medium text-brand hover:underline"
                >
                  {showPassword ? "Hide" : "Show"}
                </button>
              </div>
              <input
                id="password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={fieldClass}
              />
            </div>

            {error && (
              <p role="alert" className="rounded-lg bg-err-bg p-3 text-sm text-err">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={isLoading || !email || !password}
              className={primaryButtonClass}
            >
              {isLoading ? "Signing in…" : "Sign in"}
            </button>
          </form>
          )}

          <p className="mt-6 border-t border-line pt-4 text-xs leading-relaxed text-muted">
            Signing in to <strong>{school.data?.slug ?? (tenant || "the platform")}</strong> on YESE. For
            security, you will be signed out after 15 minutes without activity. Forgot your
            password? Ask your school administrator to reset it.
          </p>
        </div>
      </section>
    </main>
  );
}
