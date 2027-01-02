"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import type { FormEvent } from "react";
import BrandLogo from "@/components/BrandLogo";
import { accountWorkspaceUser } from "@/lib/accountWorkspace";
import { supabase } from "@/lib/supabaseClient";

const signInError = "We couldn’t sign you in. Check your email and password and try again.";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const pending = useRef(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    setMessage("");
    if (!email.trim() || !password) {
      setMessage("Please enter your account email and password.");
      return;
    }
    pending.current = true;
    setIsLoading(true);
    try {
      // Existing, pre-provisioned accounts only. Do not call signUp, OTP
      // account creation, OAuth, invite, or initialize client-owned profiles.
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (error || !accountWorkspaceUser(data.session)) {
        setMessage(signInError);
        return;
      }
      setPassword("");
      window.location.assign("/dashboard");
    } catch {
      setMessage(signInError);
    } finally {
      pending.current = false;
      setIsLoading(false);
    }
  }

  return (
    <main className="min-h-screen bg-[#f7fafc] text-slate-900">
      <nav className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-5 py-5 sm:px-8">
        <Link href="/" aria-label="StepWise home"><BrandLogo className="text-2xl" /></Link>
        <Link href="/try" className="text-sm font-semibold text-cyan-800 hover:underline">Try free practice</Link>
      </nav>
      <section className="mx-auto grid max-w-5xl gap-9 px-5 pb-14 pt-8 sm:px-8 lg:grid-cols-2 lg:items-center lg:pt-20">
        <div className="max-w-xl">
          <h1 className="text-4xl font-bold tracking-tight text-slate-950 sm:text-5xl">Learn one step at a time.</h1>
          <p className="mt-4 text-lg leading-8 text-slate-600">
            Personalized tutoring is currently closed to new enrollment. Previously provisioned accounts can sign in. Sign-in alone does not grant access to live AI tutoring.
          </p>
          <div className="mt-7 rounded-3xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
            <h2 className="font-semibold text-slate-900">Practice without an account</h2>
            <p className="mt-2 text-sm leading-6 text-slate-600">Explore prepared math problems, hints and guided answers. No registration or live AI requests.</p>
            <Link href="/try" className="mt-4 inline-flex rounded-full bg-cyan-700 px-5 py-3 text-sm font-semibold text-white hover:bg-cyan-800">Try free practice</Link>
          </div>
        </div>
        <div className="mx-auto w-full max-w-md rounded-[2rem] bg-white p-6 shadow-xl shadow-slate-200/70 ring-1 ring-slate-200 sm:p-8">
          <h2 className="text-3xl font-bold tracking-tight text-slate-950">Sign in</h2>
          <p className="mt-2 text-sm leading-6 text-slate-600">Use your existing account. New accounts and social sign-in are unavailable during this closed phase.</p>
          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <label className="block">
              <span className="text-sm font-medium text-slate-700">Email address</span>
              <input type="email" autoComplete="username" required maxLength={254} disabled={isLoading}
                className="mt-1.5 min-h-12 w-full rounded-2xl border border-slate-300 px-4 py-3 text-sm focus:border-cyan-600 focus:outline-none focus:ring-2 focus:ring-cyan-100"
                value={email} onChange={(event) => setEmail(event.target.value)} />
            </label>
            <label className="block">
              <span className="text-sm font-medium text-slate-700">Password</span>
              <input type="password" autoComplete="current-password" required disabled={isLoading}
                className="mt-1.5 min-h-12 w-full rounded-2xl border border-slate-300 px-4 py-3 text-sm focus:border-cyan-600 focus:outline-none focus:ring-2 focus:ring-cyan-100"
                value={password} onChange={(event) => setPassword(event.target.value)} />
            </label>
            <button type="submit" disabled={isLoading} className="min-h-12 w-full rounded-full bg-cyan-700 px-6 py-3 text-sm font-semibold text-white hover:bg-cyan-800 disabled:opacity-60">
              {isLoading ? "Signing in…" : "Sign in"}
            </button>
          </form>
          {process.env.NEXT_PUBLIC_STEPWISE_DEPLOYMENT === "preview" && <Link href="/auth/recovery" className="mt-4 inline-block text-sm font-semibold text-cyan-800 hover:underline">Forgot your password?</Link>}
          {message && <p role="alert" className="mt-4 rounded-2xl bg-slate-50 px-4 py-3 text-sm leading-6 text-slate-700">{message}</p>}
          <p className="mt-6 text-sm text-slate-600">If you were invited but cannot sign in, contact your pilot organizer. Never share your password or verification codes.</p>
          <p className="mt-3 text-sm text-slate-600">Not enrolled? <Link href="/try" className="font-semibold text-cyan-800 hover:underline">Try sample practice</Link> instead.</p>
        </div>
      </section>
    </main>
  );
}
