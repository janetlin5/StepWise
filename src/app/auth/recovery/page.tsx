"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { createRecoveryClient, withRecoveryLock } from "@/lib/recoveryClient";
import { beginRecovery, completeRecovery, requestRecovery, recoveryCallback, recoveryEnabled, validRecoveryEmail, validRecoveryPassword,
  RECOVERY_ERROR, RECOVERY_URL, type RecoverySession } from "@/lib/passwordRecovery";

const field = "mt-1 block min-h-12 w-full rounded-xl border border-slate-300 px-4 py-3 focus:outline-none focus:ring-2 focus:ring-cyan-600";
const button = "min-h-12 rounded-full bg-cyan-700 px-5 py-3 font-semibold text-white hover:bg-cyan-800 disabled:opacity-50";

export default function RecoveryPage() {
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const callback = useRef<string | null>(null);
  const [callbackReady, setCallbackReady] = useState(false);
  useEffect(() => {
    if (!recoveryEnabled(process.env.NEXT_PUBLIC_STEPWISE_DEPLOYMENT, window.location.origin)) return;
    if (window.location.search || window.location.hash) {
      callback.current = recoveryCallback(window.location);
      window.history.replaceState(null, "", window.location.pathname);
      queueMicrotask(() => {
        setCallbackReady(Boolean(callback.current));
        if (!callback.current) setMessage(RECOVERY_ERROR);
      });
    }
  }, []);
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [totp, setTotp] = useState("");
  const [session, setSession] = useState<RecoverySession | null>(null);
  const [busy, setBusy] = useState(false);
  const [finished, setFinished] = useState(false);
  const lock = useRef(false);
  const nextSend = useRef(0);
  const verifyAttempts = useRef({ count: 0, resetAt: 0 });
  const client = useRef<ReturnType<typeof createRecoveryClient> | null>(null);
  function auth() {
    client.current ??= createRecoveryClient(window.location);
    return client.current.auth;
  }
  async function discard() {
    const previous = client.current;
    client.current = null;
    if (previous) await previous.dispose();
  }
  async function run(task: () => Promise<void>) {
    if (lock.current || finished) return;
    lock.current = true;
    setBusy(true);
    try { await task(); }
    catch { setMessage(RECOVERY_ERROR); }
    finally { lock.current = false; setBusy(false); }
  }
  async function sendLink() {
    await run(async () => {
      if (!validRecoveryEmail(email.trim())) { setMessage("Enter a valid email address."); return; }
      if (Date.now() < nextSend.current) { setMessage("Please wait at least one minute before requesting another link."); return; }
      nextSend.current = Date.now() + 60_000;
      await withRecoveryLock(async () => {
        await discard();
        const recoveryAuth = auth();
        // Validate browser storage before sending an email.
        client.current?.pendingVerifier();
        try { setMessage(await requestRecovery(recoveryAuth, email.trim(), () => client.current?.publishVerifier())); }
        finally { await discard(); }
      });
    });
  }
  async function verify() {
    await run(async () => {
      if (Date.now() >= verifyAttempts.current.resetAt) verifyAttempts.current = { count: 0, resetAt: Date.now() + 300_000 };
      if (verifyAttempts.current.count >= 5) { setMessage("Too many attempts. Wait five minutes before trying again."); return; }
      verifyAttempts.current.count++;
      const code = callback.current;
      callback.current = null; setCallbackReady(false);
      if (!code) { setMessage(RECOVERY_ERROR); return; }
      try {
        await withRecoveryLock(async () => {
          await discard();
          const recoveryAuth = auth();
          client.current?.claimVerifier();
          setSession(await beginRecovery(recoveryAuth, code));
          setMessage("");
        });
      } catch { await discard(); setMessage(RECOVERY_ERROR); }
    });
  }
  async function change(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await run(async () => {
      if (!session || !validRecoveryPassword(password, confirmation)) {
        setMessage("Use matching passwords of at least 15 characters and at most 72 UTF-8 bytes."); return;
      }
      const result = await completeRecovery(auth(), session, password, confirmation, totp,
        () => client.current?.globalLogoutAcknowledged() === true);
      setPassword(""); setConfirmation(""); setTotp("");
      if (result === "verification-failed") {
        // Fail closed, discard session; request fresh link rather than retry MFA blindly.
        try { await auth().signOut({ scope: "local" }); } catch { /* discard */ }
        setMessage("Recovery verification did not complete. Request a fresh email link, or contact the pilot organizer if your authenticator is unavailable.");
      } else if (result === "complete") {
        setFinished(true); setMessage("Password updated and global sign-out confirmed. Sign in again with your new password.");
      } else {
        try { await auth().signOut({ scope: "local" }); } catch { /* discard private client */ }
        setFinished(true); setMessage("The password change or session revocation could not be confirmed. Contact the pilot organizer before retrying or using this account.");
      }
      await discard(); setSession(null); setEmail("");
    });
  }
  async function cancelRecovery() {
    await run(async () => {
      try { await auth().signOut({ scope: "local" }); } catch { /* discard private client */ }
      await discard(); setSession(null); setPassword(""); setConfirmation(""); setTotp("");
      setMessage("Recovery canceled. Request a new link to start again.");
    });
  }
  return (
    <main className="min-h-screen bg-[#f7fafc] px-5 py-12 text-slate-900">
      <section className="mx-auto max-w-md rounded-3xl bg-white p-7 shadow-sm ring-1 ring-slate-200">
        <p className="mb-3 text-sm font-semibold text-cyan-800">StepWise · Staging</p>
        <h1 className="text-2xl font-bold">Reset your password</h1>
        {process.env.NEXT_PUBLIC_STEPWISE_DEPLOYMENT !== "preview" ? (
          <p className="mt-4">Password recovery is not available in this environment.</p>
        ) : <>
          <p className="mt-3 text-sm text-slate-600">For an existing account only. Use the protected staging recovery page. Never share your recovery link, authenticator code, or password.</p>
          <p className="mt-2 text-sm"><a className="font-semibold text-cyan-800 underline" href={RECOVERY_URL}>Open the designated recovery page</a> if you are on another preview.</p>
          {!finished && !session && !callbackReady && <form onSubmit={e => { e.preventDefault(); void sendLink(); }} className="mt-6 space-y-4">
            <label className="block text-sm font-medium">Account email<input className={field} type="email" maxLength={254} autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} disabled={busy}/></label>
            <button type="submit" className={button} disabled={busy}>{busy ? "Please wait…" : "Send recovery link"}</button>
            <p className="text-sm text-slate-600">Open the reset link in the same browser within ten minutes. A new tab is fine. Do not share the link.</p>
          </form>}
          {!finished && !session && callbackReady && <button type="button" className={button + " mt-6"} disabled={busy} onClick={verify}>{busy ? "Please wait…" : "Continue recovery"}</button>}
          {!finished && session && <form onSubmit={change} className="mt-6 space-y-4">
            <p className="text-sm text-slate-600">Your recovery session is valid for up to five minutes. Use a new, unique password.</p>
            {session.factorId && <label className="block text-sm font-medium">Current authenticator code<input className={field} type="text" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="off" required value={totp} onChange={e => setTotp(e.target.value)} disabled={busy}/></label>}
            <label className="block text-sm font-medium">New password (at least 15 characters)<input className={field} type="password" autoComplete="new-password" required minLength={15} maxLength={72} value={password} onChange={e => setPassword(e.target.value)} disabled={busy}/></label>
            <label className="block text-sm font-medium">Confirm new password<input className={field} type="password" autoComplete="new-password" required minLength={15} maxLength={72} value={confirmation} onChange={e => setConfirmation(e.target.value)} disabled={busy}/></label>
            <button type="submit" className={button} disabled={busy}>{busy ? "Please wait…" : "Update password and sign out"}</button>
            <button type="button" className="block text-sm font-semibold text-cyan-800 underline" disabled={busy} onClick={cancelRecovery}>Cancel recovery</button>
          </form>}
          {message && <p role="status" className="mt-5 rounded-xl bg-slate-50 p-4 text-sm leading-6">{message}</p>}
        </>}
        <Link className="mt-6 inline-block text-sm font-semibold text-cyan-800 hover:underline" href="/login">Back to sign in</Link>
      </section>
    </main>
  );
}
