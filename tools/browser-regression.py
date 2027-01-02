"""Synthetic Chromium integration test; never sends email or reaches hosted APIs."""
import base64
import hashlib
import json
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import time
from urllib.parse import urlsplit
from urllib.request import urlopen

from playwright.sync_api import sync_playwright, expect

ORIGIN = "https://stepwise-git-codex-schema-integrity-1a-janet-s-projects1.vercel.app"
REF = "qupjydslpcwzxherpvbf"
SUPABASE = f"https://{REF}.supabase.co"
CODE = "00000000-0000-4000-8000-000000000013"
A = "00000000-0000-4000-8000-00000000000a"
B = "00000000-0000-4000-8000-00000000000b"
CHAT = "00000000-0000-4000-8000-00000000000c"
STORAGE = f"sb-{REF}-auth-token"
VERIFIER = "stepwise-recovery-pkce-v2"

def b64(value):
    return base64.urlsafe_b64encode(value).decode().rstrip("=")

def jwt(claims):
    return f'{b64(b"{\"alg\":\"HS256\",\"typ\":\"JWT\"}")}.{b64(json.dumps(claims).encode())}.fixture'

def session(uid):
    now = int(time.time())
    user = {"id": uid, "email": "synthetic@example.invalid", "aud": "authenticated",
            "role": "authenticated", "is_anonymous": False, "created_at": "2026-01-01T00:00:00Z",
            "app_metadata": {"provider": "email", "providers": ["email"]},
            "user_metadata": {}, "factors": []}
    token = jwt({"sub": uid, "iss": SUPABASE + "/auth/v1", "aud": "authenticated",
                 "role": "authenticated", "aal": "aal1", "is_anonymous": False,
                 "session_id": CODE, "iat": now, "exp": now + 3600})
    return {"access_token": token, "refresh_token": "synthetic-refresh-" + uid,
            "expires_in": 3600, "expires_at": now + 3600, "token_type": "bearer", "user": user}

def run(local):
    accounts = {uid: session(uid) for uid in (A, B)}
    auth_calls, unexpected, errors, loads, support_calls = [], [], [], [], []
    challenge = None
    def handle(route):
        nonlocal challenge
        request = route.request
        url = urlsplit(request.url)
        origin = f"{url.scheme}://{url.netloc}"
        path = url.path
        method = request.method
        cors = {"access-control-allow-origin": ORIGIN,
                "access-control-allow-methods": "GET, POST, PUT, OPTIONS",
                "access-control-allow-headers": "*"}
        def reply(data=None, status=200):
            route.fulfill(status=status, headers=cors, json=data) if data is not None else route.fulfill(status=status, headers=cors)
        if origin == SUPABASE:
            if method == "OPTIONS":
                reply(status=204)
                return
            if path == "/auth/v1/recover" and method == "POST":
                auth_calls.append("recover")
                body = request.post_data_json
                assert body["email"] == "synthetic@example.invalid"
                assert body["code_challenge_method"].lower() == "s256"
                challenge = body["code_challenge"]
                reply({})
            elif path == "/auth/v1/token" and url.query == "grant_type=pkce":
                auth_calls.append("exchange")
                body = request.post_data_json
                assert body["auth_code"] == CODE
                assert b64(hashlib.sha256(body["code_verifier"].encode()).digest()) == challenge
                reply(accounts[A])
            elif path == "/auth/v1/user" and method in ("GET", "PUT"):
                if method == "PUT":
                    auth_calls.append("update")
                    assert request.post_data_json["password"] == "Synthetic-only-password-123"
                reply(accounts[A]["user"])
            elif path == "/auth/v1/logout" and method == "POST":
                auth_calls.append("logout:" + url.query)
                reply(status=204)
            elif path == "/rest/v1/learning_profiles" and method == "GET":
                reply([])
            elif path == "/rest/v1/learning_sessions" and method == "GET":
                assert request.headers.get("authorization") == "Bearer " + accounts[B]["access_token"]
                reply([])
            else:
                unexpected.append((method, origin, path))
                route.abort()
            return
        if origin == ORIGIN:
            if path == "/api/conversations" and method == "GET":
                owner = next((uid for uid, data in accounts.items() if request.headers.get("authorization") == "Bearer " + data["access_token"]), None)
                assert owner is not None, "conversation read without synthetic account authorization"
                name = "Account A synthetic chat" if owner == A else "Account B synthetic chat"
                item = {"id": CHAT, "topic": "Algebra", "status": "active", "current_problem": name,
                        "started_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-01T00:00:00Z"}
                if url.query:
                    loads.append(owner)
                    reply({"session": item, "messages": [{"id": CHAT, "role": "assistant", "content": name, "created_at": item["started_at"]}]})
                else:
                    reply({"conversations": [item]})
            elif path == "/api/mastery-check" and method == "GET":
                assert request.headers.get("authorization") == "Bearer " + accounts[B]["access_token"]
                families = [
                    {"family": "addition", "label": "One-step addition and subtraction", "status": "building",
                     "gapEvidence": "recovery_observed", "spacedPasses": 1, "nextDifficulty": "standard", "reviewDue": False},
                    {"family": "multiplication", "label": "One-step multiplication and division", "status": "review_needed",
                     "gapEvidence": "repeated_difficulty", "spacedPasses": 0, "nextDifficulty": "standard", "reviewDue": False,
                     "reviewKind": "recovery", "daysUntilReview": 1},
                    {"family": "two_step", "label": "Two-step linear equations", "status": "building",
                     "gapEvidence": "no_current_difficulty", "spacedPasses": 1, "nextDifficulty": "standard", "reviewDue": False},
                ]
                reply({"families": families, "legacyChecks": 0,
                       "recommendation": {"version": "linear-path-v1", "goal": "two_step", "family": "multiplication",
                                          "action": "practice", "reason": "foundation_retry", "variant": 0},
                       "transfer": {"status": "completed", "modelScore": 1, "answerScore": 2}})
            elif path == "/api/demo-help" and method == "POST":
                body = request.post_data_json
                assert request.headers.get("authorization") == "Bearer " + accounts[A]["access_token"]
                assert body["message"] == "Explain this a different way." and body["mode"] == "general"
                assert body["currentProblem"] == "Account A synthetic chat"
                assert "Private unsent synthetic draft" not in json.dumps(body)
                assert request.headers.get("idempotency-key")
                support_calls.append(body["mode"])
                reply({"message": "Try using a balance model for the same step.", "sessionId": CHAT})
            elif path.startswith("/api/"):
                unexpected.append((method, origin, path))
                route.abort()
            else:
                # Fetch the actual Next application from the local server.
                response = route.fetch(url=local + path + ("?" + url.query if url.query else ""), max_redirects=0)
                route.fulfill(response=response)
            return
        unexpected.append((method, origin, path))
        route.abort()

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        context = browser.new_context(viewport={"width": 390, "height": 844}, service_workers="block")
        context.route("**/*", handle)
        context.on("page", lambda page: page.on("pageerror", lambda error: errors.append(str(error))))
        page = context.new_page()
        page.goto(ORIGIN + "/demo")
        expect(page.get_by_role("status")).to_contain_text("requires an eligible account", timeout=30000)
        page.get_by_role("link", name="Try free practice").click()
        expect(page.get_by_role("heading", name="Try step-by-step practice")).to_be_visible()
        page.get_by_role("button", name="Show hint").click()
        expect(page.get_by_role("button", name="Hide hint")).to_be_visible()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        page.get_by_role("button", name="8 + 3", exact=True).click()
        expect(page.get_by_text("Reading left to right is tempting", exact=False)).to_be_visible()
        expect(page.get_by_text("Which one has priority?", exact=False)).to_be_visible()
        page.get_by_role("button", name="More help").click()
        expect(page.get_by_text("Multiplication comes before addition.", exact=True)).to_be_visible()
        page.get_by_role("button", name="3 × 4", exact=True).click()
        page.get_by_role("button", name="Next step").click()
        page.get_by_role("button", name="20", exact=True).click()
        page.get_by_role("button", name="Finish problem").click()
        page.get_by_role("button", name="40", exact=True).click()
        expect(page.get_by_role("heading", name="Practice the same idea with new numbers")).to_be_visible()
        page.get_by_role("button", name="Try the next problem").click()
        expect(page.get_by_text("What is 7 + 4 × 3?", exact=True)).to_be_visible()
        page.get_by_role("button", name="19", exact=True).click()
        expect(page.get_by_role("heading", name="Correct on this problem")).to_be_focused()
        page.get_by_role("button", name="Adding fractions", exact=False).click()
        page.get_by_role("button", name="Order of operations", exact=False).click()
        expect(page.get_by_text("You chose: 19", exact=True)).to_be_visible()
        page.get_by_role("button", name="Restart this topic").click()
        page.get_by_role("button", name="3 × 4", exact=True).click()
        page.get_by_role("button", name="Next step").click()
        page.get_by_role("button", name="20", exact=True).click()
        page.get_by_role("button", name="Finish problem").click()
        page.get_by_role("button", name="16", exact=True).click()
        expect(page.get_by_role("heading", name="Apply the idea in a new situation")).to_be_visible()
        page.get_by_role("button", name="Try the next problem").click()
        page.get_by_role("button", name="17", exact=True).click()
        expect(page.get_by_role("heading", name="Correct on this problem")).to_be_visible()
        assert not auth_calls, "Guest practice unexpectedly reached authentication"
        assert not unexpected, "Guest practice made an unexpected network request"
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        print("PASS: mobile guest gate, targeted feedback, progressive hints, adaptive practice, topic continuity", flush=True)

        page.goto(ORIGIN + "/auth/recovery")
        page.get_by_label("Account email").fill("synthetic@example.invalid")
        page.get_by_role("button", name="Send recovery link").click()
        expect(page.get_by_role("status")).to_contain_text("If an eligible account exists")
        assert page.evaluate("(key) => Boolean(localStorage.getItem(key))", VERIFIER)
        page.close()
        page = context.new_page()
        page.goto(ORIGIN + "/auth/recovery?code=" + CODE)
        page.get_by_role("button", name="Continue recovery").click()
        expect(page.get_by_label("New password (at least 15 characters)")).to_be_visible()
        assert urlsplit(page.url).query == ""
        assert not page.evaluate("(key) => Boolean(localStorage.getItem(key))", VERIFIER)
        replay = context.new_page()
        replay.goto(ORIGIN + "/auth/recovery?code=" + CODE)
        replay.get_by_role("button", name="Continue recovery").click()
        expect(replay.get_by_role("status")).to_contain_text("Recovery could not be verified")
        assert auth_calls.count("exchange") == 1
        replay.close()
        page.get_by_label("New password (at least 15 characters)").fill("Synthetic-only-password-123")
        page.get_by_label("Confirm new password").fill("Synthetic-only-password-123")
        page.get_by_role("button", name="Update password and sign out").click()
        expect(page.get_by_role("status")).to_contain_text("Password updated and global sign-out confirmed")
        assert "logout:scope=global" in auth_calls
        assert not page.evaluate("(key) => Boolean(localStorage.getItem(key))", STORAGE)
        print("PASS: cross-tab recovery, one-use verifier, password update, global sign-out", flush=True)

        # Seed the SDK storage with an explicitly synthetic account session and
        # exercise the real cross-tab Auth notification path, without login APIs.
        page.evaluate("([key, data]) => localStorage.setItem(key, JSON.stringify(data))", [STORAGE, accounts[A]])
        page.goto(ORIGIN + "/demo?sessionId=" + CHAT)
        expect(page.get_by_text("Account A synthetic chat", exact=True).first).to_be_visible(timeout=30000)
        draft = page.get_by_role("textbox", name="Your problem, question, or attempted solution")
        expect(draft).to_be_enabled()
        draft.fill("Private unsent synthetic draft")
        sender = context.new_page()
        sender.goto(ORIGIN + "/try")
        def publish(event, data):
            sender.evaluate("""([key,event,session]) => {
                if (session) localStorage.setItem(key,JSON.stringify(session));
                else localStorage.removeItem(key);
                const channel = new BroadcastChannel(key);
                channel.postMessage({event,session}); channel.close();
            }""", [STORAGE, event, data])
        publish("TOKEN_REFRESHED", accounts[A])
        # The event updates the account state without a second resume request.
        page.wait_for_timeout(500)  # allow a forbidden repeat request to surface
        expect(draft).to_have_value("Private unsent synthetic draft")
        assert loads.count(A) == 1
        page.get_by_role("button", name="Hints", exact=True).click()
        expect(page.get_by_role("button", name="Visual Explanation", exact=True)).to_be_visible()
        expect(page.get_by_role("button", name="Explain a different way", exact=True)).to_be_enabled()
        assert not support_calls, "Opening the support menu must not dispatch"
        page.get_by_role("button", name="Explain a different way", exact=True).click()
        expect(page.get_by_text("Try using a balance model for the same step.", exact=True)).to_be_visible()
        expect(draft).to_have_value("Private unsent synthetic draft")
        assert support_calls == ["general"]
        print("PASS: explicit explanation preference, one synthetic request, unsent draft preserved", flush=True)
        publish("SIGNED_OUT", None)
        expect(page.get_by_role("status")).to_contain_text("requires an eligible account")
        expect(draft).to_have_count(0)
        publish("SIGNED_IN", accounts[B])
        expect(page.get_by_text("Account B synthetic chat", exact=True).first).to_be_visible(timeout=30000)
        expect(page.get_by_text("Account A synthetic chat", exact=True)).to_have_count(0)
        expect(draft).to_have_value("")
        print("PASS: token refresh retains draft; logout and account switch isolate workspace", flush=True)
        page.goto(ORIGIN + "/dashboard")
        expect(page.get_by_text("Recent checks at least 24 hours apart suggest revisiting this skill.")).to_be_visible(timeout=30000)
        expect(page.get_by_text("A later check showed recovery. Keep practicing to retain it.")).to_be_visible()
        drill = page.get_by_role("region", name="Undo multiplication")
        drill.get_by_role("button", name="Start guided reinforcement").click()
        drill.get_by_role("button", name="Multiply both sides by -3", exact=True).click()
        expect(drill.get_by_role("status")).to_contain_text("Try again.")
        drill.get_by_role("button", name="Divide both sides by -3", exact=True).click()
        expect(drill.get_by_role("status")).to_contain_text("Correct.")
        drill.get_by_role("button", name="Continue").click()
        drill.get_by_role("button", name="y = -10", exact=True).click()
        drill.get_by_role("button", name="Continue").click()
        drill.get_by_role("button", name="Divide both sides by 3", exact=True).click()
        drill.get_by_role("button", name="Continue").click()
        drill.get_by_role("button", name="y = 11", exact=True).click()
        drill.get_by_role("button", name="Finish guided practice").click()
        expect(drill.get_by_role("status")).to_contain_text("Guided practice complete")
        applied = page.get_by_role("region", name="Translate a situation into an equation")
        applied.get_by_role("button", name="Start guided reinforcement").click()
        applied.get_by_role("button", name="2x + 3 = 11", exact=True).click()
        expect(applied.get_by_role("status")).to_contain_text("Correct.")
        expect(page.get_by_role("region", name="Solve and verify a word problem")).to_have_count(0)
        assert support_calls == ["general"], "Guided reinforcement must not dispatch AI"
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        publish("SIGNED_OUT", None)
        expect(applied).to_have_count(0)
        expect(drill).to_have_count(0)
        assert not unexpected, f"Unexpected request destinations: {unexpected}"
        assert not errors, "Unexpected browser runtime error"
        print("PASS: spaced difficulty and recovery, targeted guided algebra and modeling, no AI dispatch, logout clears practice", flush=True)
        context.close()
        browser.close()

def main():
    root = Path(__file__).resolve().parent.parent
    # Use only an allowlisted environment; no real provider keys, login
    # credentials, deployment tokens, or inherited .env files.
    assert not any((root / name).exists() for name in (".env", ".env.local", ".env.production", ".env.production.local"))
    env = {key: os.environ[key] for key in ("PATH", "HOME", "CI", "LANG", "TMPDIR") if key in os.environ}
    env.update({"VERCEL_ENV": "preview", "NEXT_PUBLIC_SUPABASE_URL": SUPABASE,
                "NEXT_PUBLIC_SUPABASE_ANON_KEY": jwt({"iss": "supabase", "ref": REF, "role": "anon"}),
                "SUPABASE_SERVICE_ROLE_KEY": jwt({"iss": "supabase", "ref": REF, "role": "service_role"}),
                "NEXT_TELEMETRY_DISABLED": "1",
                "NEXT_FONT_GOOGLE_MOCKED_RESPONSES": str(root / "tools/browser-font-fixture.cjs")})
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    local = f"http://127.0.0.1:{port}"
    subprocess.run(["npm", "run", "build"], cwd=root, env=env, check=True)
    with tempfile.TemporaryFile() as log:
        server = subprocess.Popen(["node", "node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", str(port)],
                                  cwd=root, env=env, stdout=log, stderr=log)
        try:
            for _ in range(120):
                try:
                    with urlopen(local + "/try", timeout=2): break
                except OSError:
                    if server.poll() is not None: raise RuntimeError("Next server stopped")
                    time.sleep(.5)
            else: raise RuntimeError("Next server did not become ready")
            run(local)
        except Exception:
            log.seek(0)
            print(log.read().decode(errors="replace"))
            raise
        finally:
            server.terminate()
            try: server.wait(timeout=10)
            except subprocess.TimeoutExpired:
                server.kill()
                server.wait()

if __name__ == "__main__":
    main()
