# Working on Clayday

Feature development is paused. Start with [current status and restart](docs/final-review.md), [setup](README.md) and [architecture](docs/decisions.md). For access or operational changes use [security](docs/security.md), [operations](docs/ops-runbook.md) and the [release gates](docs/release-checklist.md). Keep prior briefs, A1–A11, R1–R9 and Phase 3 evidence as history and regression guidance.

Keep the entire free studio private. Only explicit reviewed snapshots may reach admitted members. Preserve limits and default closed switches. Only synthetic local billing or separately approved isolated sandbox work. No real payments or automated clay, kiln or chemical safety judgments.

- Audit status before edits. Keep Expo, Go, PostgreSQL, Cloud Run, Neon and private R2. Free local commands are in README.md. No paid services, publishing, pushing or deployment without explicit authorization.
- Every private route authenticates. Use the internal owner on every join, mutation, job and object operation. Test two principals. Only local loopback accepts synthetic identities. Never log credentials, content, media identifiers or location.
- All data changes need revision checks, bounded work and replay semantics. Keep media failures independent of notes. Use versioned additive SQL and explicit operator migrations. Never run destructive tests on existing targets.
- Edit api/schema.mjs, run make generate and include both generated files. Keep go.sum and pnpm-lock.yaml. Run make verify, make smoke, make scan and scripts/native-check. Record actual results and external gates. Native generation or JS tests cannot substitute for device evidence.
