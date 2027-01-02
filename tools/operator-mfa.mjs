// Run directly on the trusted Mac terminal. Never import from the public app.
import { createClient } from "@supabase/supabase-js";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { runOperatorMfa, STAGING_ORIGIN, stagingAuthFetch, validatePublishableKey, OperatorMfaError } from "./operator-mfa-core.mjs";

const terminal = process.stdin.isTTY && process.stdout.isTTY && process.stderr.isTTY;
if (!terminal || process.argv.length !== 2) {
  console.error("Run interactively in a private terminal, with no arguments or redirection.");
  process.exitCode = 1;
} else {
  // Suppress readline echo and history for ALL inputs. Never accept credentials
  // from arguments, environment variables, files, shell history, or clipboard.
  const silent = new Writable({ write(_chunk, _encoding, cb) { cb(); } });
  const rl = createInterface({ input: process.stdin, output: silent,
    terminal: true, historySize: 0 });
  const abort = new AbortController();
  rl.on("SIGINT", () => abort.abort());
  async function ask(prompt) {
    process.stderr.write(prompt);
    try { return await rl.question("", { signal: abort.signal }); }
    finally { process.stderr.write("\n"); }
  }
  async function showEnrollmentSecret(secret) {
    // Private alternate screen (supported by macOS Terminal/iTerm); don't copy
    // to clipboard. Restore screen on success, failure or Ctrl-C.
    process.stderr.write("\x1b[?1049h\x1b[2J\x1b[H");
    try {
      process.stderr.write("On your authenticator, add a time-based account named StepWise Staging Operator.\n");
      process.stderr.write("Enter this setup key manually. Do not screenshot, copy or share it.\n\n");
      process.stderr.write(secret + "\n\n");
      await ask("Press Enter when the authenticator has been configured: ");
    } finally { process.stderr.write("\x1b[2J\x1b[H\x1b[?1049l"); }
  }
  try {
    console.log("StepWise STAGING operator MFA (no student signup or operator grant).");
    console.log("Project ref: qupjydslpcwzxherpvbf. All typed input is hidden.");
    console.log("Use a private terminal with screen recording and sharing OFF.");
    const key = validatePublishableKey((await ask("Staging publishable key (sb_publishable_...): ")).trim());
    const userId = (await ask("Dedicated account UID (from staging Authentication > Users): ")).trim().toLowerCase();
    const email = (await ask("Dedicated operator email: ")).trim();
    const password = await ask("Dedicated operator password: ");
    const client = createClient(STAGING_ORIGIN, key, {
      global: { fetch: stagingAuthFetch() },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, debug: false }
    });
    const result = await runOperatorMfa({ auth: client.auth, publishableKey: key,
      expectedUserId: userId, email, password,
      confirmEnroll: async () => (await ask("Enroll a new TOTP factor? Type YES: ")) === "YES",
      showEnrollmentSecret,
      readCode: async () => (await ask("Current six-digit authenticator code: ")).trim()
    });
    console.log("PASS: password-only session denied by operator verifier.");
    console.log("PASS: fresh AAL2 and verified TOTP factor confirmed.");
    console.log("PASS: local logout confirmed.");
    console.log("MODE: " + result.mode);
    console.log("Operator authorization remains disabled; no student access enabled.");
  } catch (error) {
    // SDK errors can contain URLs or sensitive metadata. Never print exception.
    console.error("STOP: MFA setup or verification did not complete successfully. No operator grant was made.");
    if (error instanceof OperatorMfaError) console.error(error.message);
    console.error("Check account credentials, factor state and session cleanup in staging; do not repeatedly retry.");
    process.exitCode = 1;
  } finally {
    rl.close();
    silent.end();
  }
}
