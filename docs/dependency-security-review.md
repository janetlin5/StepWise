# Dependency security review (staging branch)

Audit of the pre-update lockfile: npm CI installation reported 42 package findings (3 critical, 17 high, 17 moderate, 5 low). Targeted runtime-only audit reported 15 (1 critical, 8 high, 2 moderate, 4 low). Package-level counts include transitive/meta findings and are not a count of distinct CVEs or evidence of exploitability.

Compatible lockfile remediation, without npm audit fix --force, upgraded Next.js and its matching ESLint configuration to 16.5.3, patched transitive runtime packages, updated existing Cloudflare development toolchain within declared ranges, and scoped two transitive overrides: Supabase realtime ws 8.23.4 and minimatch 3.1.5 brace-expansion 1.1.21. No new services; Cloudflare configuration retained. Review overrides at subsequent upgrades.

Local rescan: full graph 0 critical, 0 high, 4 moderate (Cloudflare/OpenNext/Terser toolchain) and 4 low (KaTeX/math-rendering dependency chain). Runtime only: 0 critical, 0 high, 0 moderate, 4 low. Forced audit suggestions included incompatible downgrades and a KaTeX breaking-version update; intentionally not applied. Review the remaining advisory exposure and test a deliberate upgrade before production approval.

CI adds npm audit --audit-level=high as a required workflow step. It is not a configured GitHub branch-protection rule. Establish that separately with release authorization. A clean scan does not prove absence of vulnerabilities. Production remains on the old deployment; separately prioritize authorized, isolated production security patch review without merging the unapproved Phase 1B.2 feature changes.
