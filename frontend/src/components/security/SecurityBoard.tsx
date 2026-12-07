"use client";

import { useState, type FormEvent } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import { useDisableMfaMutation, useEnableMfaMutation, useGetMfaQuery, useSetMfaPolicyMutation, useStartMfaMutation } from "@/lib/api/mfaApi";
import { PERMISSIONS, useCan } from "@/lib/auth/permissions";
import { Notice, dangerButton, smallButton, smallPrimaryButton, type Message } from "@/components/academic/academicUi";

const inputClass = "mt-1 h-10 w-full rounded-lg border border-line bg-white px-3 text-sm text-ink";

/**
 * /security — the signed-in person's second factor (NFR 7.1): set it up with
 * an authenticator app, keep the recovery codes, or turn it off. The school's
 * rule for finance users is changed here too, by whoever manages settings.
 */
export default function SecurityBoard() {
  const status = useGetMfaQuery();
  const canSettings = useCan(PERMISSIONS.settingsManage);

  if (status.isLoading) return <main className="px-6 py-8 text-sm text-muted">Loading…</main>;
  if (status.error || !status.data) {
    return (
      <main className="px-6 py-8">
        <p role="alert" className="text-sm text-warn">
          {apiErrorMessage(status.error)}
        </p>
      </main>
    );
  }
  const s = status.data;
  return (
    <div className="flex flex-1 flex-col">
      <main className="mx-auto w-full max-w-3xl flex-1 space-y-6 px-6 py-8">
        <div>
          <p className="text-sm text-muted">Your account</p>
          <h1 className="mt-1 text-[28px] leading-tight font-semibold">Security</h1>
        </div>
        <section className="rounded-xl border border-line bg-white p-5">
          <h2 className="text-lg font-semibold">Two-step verification</h2>
          <p className="mt-1 text-sm text-muted">
            After your password, sign-in asks for a 6-digit code from an authenticator app on your phone (Google Authenticator, Microsoft Authenticator…). A stolen
            password alone is then not enough.
          </p>
          {s.required && !s.enabled && (
            <p className="mt-3 rounded-lg bg-warn-bg p-3 text-sm text-warn">
              Your school requires it for people who handle money. Until it is on, these permissions are paused: {s.withheld.join(", ")}.
            </p>
          )}
          {s.enabled ? <TurnOff left={s.recoveryCodesLeft} /> : <TurnOn />}
        </section>
        {canSettings && <Policy on={s.schoolRequires} />}
      </main>
    </div>
  );
}

function TurnOn() {
  const [start, starting] = useStartMfaMutation();
  const [enable, enabling] = useEnableMfaMutation();
  const [setup, setSetup] = useState<{ secret: string; otpauthUrl: string; account: string } | null>(null);
  const [code, setCode] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);
  const [message, setMessage] = useState<Message>(null);

  if (codes) {
    return (
      <div className="mt-4 space-y-3">
        <p className="rounded-lg bg-ok-bg p-3 text-sm text-ok">Two-step verification is on. Other devices were signed out.</p>
        <p className="text-sm font-semibold">Your recovery codes</p>
        <p className="text-sm text-muted">Each works once, in place of a code, if you lose your phone. Write them down or print this page now: they will not be shown again.</p>
        <ul className="grid grid-cols-2 gap-2 rounded-lg border border-line p-3 font-mono text-sm sm:grid-cols-5">
          {codes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
        <button type="button" onClick={() => window.print()} className={smallButton}>
          Print the codes
        </button>
      </div>
    );
  }

  async function begin() {
    setMessage(null);
    try {
      setSetup(await start().unwrap());
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  async function confirm(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    try {
      setCodes((await enable(code.trim()).unwrap()).recoveryCodes);
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <div className="mt-4 space-y-3">
      {!setup ? (
        <button type="button" onClick={begin} disabled={starting.isLoading} className={smallPrimaryButton}>
          Set up two-step verification
        </button>
      ) : (
        <form onSubmit={confirm} className="space-y-3">
          <ol className="list-decimal space-y-2 pl-5 text-sm">
            <li>In your authenticator app, add an account and choose to enter a setup key.</li>
            <li>
              Account: <span className="font-mono">{setup.account}</span>. Key (time-based):{" "}
              <span className="font-mono font-semibold tracking-wider break-all">{setup.secret.replace(/(.{4})/g, "$1 ").trim()}</span>
              <span className="block text-xs text-muted">
                On a phone you can also <a href={setup.otpauthUrl} className="text-brand underline">open this link</a> to add it directly.
              </span>
            </li>
            <li>Type the 6-digit code the app shows.</li>
          </ol>
          <label className="block w-48 text-xs font-medium text-muted">
            Code
            <input inputMode="numeric" autoComplete="one-time-code" required value={code} onChange={(e) => setCode(e.target.value)} className={`${inputClass} tracking-[0.3em]`} />
          </label>
          <button type="submit" disabled={enabling.isLoading} className={smallPrimaryButton}>
            Turn on
          </button>
        </form>
      )}
      <Notice message={message} />
    </div>
  );
}

function TurnOff({ left }: { left: number }) {
  const [disable, disabling] = useDisableMfaMutation();
  const [form, setForm] = useState({ password: "", code: "" });
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState<Message>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    try {
      await disable(form).unwrap();
      setOpen(false);
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <div className="mt-4 space-y-3">
      <p className="rounded-lg bg-ok-bg p-3 text-sm text-ok">On. {left} recovery code{left === 1 ? "" : "s"} left.</p>
      {left <= 3 && <p className="text-sm text-warn">Few recovery codes left: turn it off and on again to get new ones.</p>}
      {!open ? (
        <button type="button" onClick={() => setOpen(true)} className={smallButton}>
          Turn off…
        </button>
      ) : (
        <form onSubmit={submit} className="grid gap-3 sm:grid-cols-3 sm:items-end">
          <label className="block text-xs font-medium text-muted">
            Password
            <input type="password" required value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} className={inputClass} />
          </label>
          <label className="block text-xs font-medium text-muted">
            Code (or recovery code)
            <input required value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} className={inputClass} />
          </label>
          <button type="submit" disabled={disabling.isLoading} className={dangerButton}>
            Turn off
          </button>
        </form>
      )}
      <Notice message={message} />
    </div>
  );
}

function Policy({ on }: { on: boolean }) {
  const [save, saving] = useSetMfaPolicyMutation();
  const [message, setMessage] = useState<Message>(null);
  async function toggle() {
    setMessage(null);
    try {
      await save(!on).unwrap();
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }
  return (
    <section className="rounded-xl border border-line bg-white p-5">
      <h2 className="text-lg font-semibold">School rule</h2>
      <p className="mt-1 text-sm text-muted">
        {on
          ? "Everyone with finance, budget, payroll or financial-report permissions must use two-step verification; until they set it up, those permissions are paused."
          : "Two-step verification is optional, even for people who handle money."}
      </p>
      <button type="button" onClick={toggle} disabled={saving.isLoading} className={`${on ? smallButton : smallPrimaryButton} mt-3`}>
        {on ? "Make it optional" : "Require it for finance users"}
      </button>
      <Notice message={message} />
    </section>
  );
}
