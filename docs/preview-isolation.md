# Preview isolation release gate

Vercel Preview uses StepWise-Staging (qupjydslpcwzxherpvbf) exclusively. The historical browser fallback pointed at bxtubgadqbairjkainja; remove fallback credentials and pin that production project in guarded builds. Confirm the production project identity before merging; no production build or database has been touched.

- Preview URL and anon key are dedicated, project-bound legacy public credentials. Production variable values remain unchanged; their Preview scope was removed. Preview has no OPENAI_API_KEY and both paid routes reject execution in Preview regardless of a stray key.
- SUPABASE_SERVICE_ROLE_KEY must be the staging legacy service_role JWT, stored only as a Preview Vercel secret. The guard rejects missing, opaque, wrong-role and wrong-project preview keys. Claims checks are not authentication; the preview health endpoint independently checks the staging gateway with the public key and makes a read-only HEAD query using the server client. An opaque key migration requires an independently pinned credential identity.
- Next config validates hosted builds and scopes browser connect-src to the intended database. The browser validates the embedded mode and public configuration. Every current server SDK initialization uses the same guard; feedback no longer has a separate factory.
- No AI provider calls or production requests are needed for CI. Preview-only /api/preview-health returns no records, key values, or raw errors and uses no AI.
- Existing immutable deployments retain their original configurations. Do not access older Preview URLs; retire or restrict them separately with explicit approval. Vercel protection remains enabled; do not remove it for testing. Never use a production URL to test preview.
- Do not merge until new preview is READY, health succeeds, production identity is confirmed, and older unsafe previews are retired or access is restricted. This is not the atomic usage or learning profile remediation.
