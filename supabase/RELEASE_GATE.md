# Schema integrity release gate

Do not deploy these migrations directly to production. The three recorded migrations assume the existing hardened staging baseline, which must be captured and reconciled separately.

## Preflight
- Confirm target project and approved release window; verify backup and restore capability.
- Compare columns, constraints, grants, policies, functions and triggers with the approved baseline.
- Count orphaned and cross-owner child references, including practice sources and attempts.
- Count duplicate assignment questions using both the intermediate lowercase/whitespace normalization and final case-sensitive btrim normalization. Resolve conflicts with explicit owner-approved preservation; never silently delete records.
- Check blank questions and inconsistent legacy/new fields where present.
- Rehearse on isolated staging with synthetic data; verify concurrent inserts from independent connections, authorization, deletion cascades, and application flows.
- Do not release until backend writes replace incompatible browser writes and preview database isolation is verified.

## Recovery
Stop rollout on failed migration or regression. Preserve data and logs, revert application release if compatible, and prefer a reviewed forward fix. Restore from a verified backup only with explicit approval and a recovery plan accounting for writes since backup. Do not drop newly populated columns as an automatic rollback.

## Outstanding
Capture initial schema and security baseline; run full ownership and concurrency regression suite; validate migration replay and production preflight; establish CI release gate.
