# Clayday — Phase 1 independent review and hardening

**Assignment:** Sol High · one independent audit, remediation and re-verification session  
**Review target:** actual Phase 1 implementation, not the implementation agent's claims  
**Primary contract:** `CLAYDAY_PHASE_1_IMPLEMENTATION.md`  
**Goal:** establish whether the personal pottery companion is complete, secure, maintainable and ready for a controlled private beta, and fix confirmed defects within scope.

## 0. Reviewer operating instructions

Act as an independent senior product engineer, security reviewer and release-readiness reviewer. Inspect the live repository and infer what is implemented from source, migrations, tests, runtime behavior and infrastructure, not from the prior agent's report. This is not a documentation-only review and not a second feature-development phase. Audit first, then remediate confirmed issues, run regression tests, and give an evidence-based readiness verdict. Complete the review and repairs in one coherent Sol High session where possible.

- Read `AGENTS.md`, the Phase 1 implementation brief, roadmap, PRD, UI reference and prior status/ADR/threat model if present. Phase 1 requirements and mandatory invariants take precedence over aspirational PRD features. Missing documents or implementation claims are not proof of completion or failure: investigate.
- Capture base SHA, branch, working tree and actual diff; preserve user changes. Identify baseline tests and environment. Do not assume cloud credentials, paid services or devices are available. Do not push or deploy, rotate credentials, provision resources, publish, or change external user data without authorization.
- Begin with independent inspection, reproduce important behaviors before changing them where safe, and build a capability map and threat/data-flow map. Review across mobile → API → DB/object storage → job → provider → client. Follow data, authorization and lifecycle transitions, not just package structure.
- Verify version-specific provider assumptions with official documentation if needed. Do not treat a dependency or emulator behavior as proof of real production semantics. Never run destructive/integration tests against non-disposable databases, object stores or auth projects. A missing test environment is an explicit limitation.
- Classify findings by severity and impact, then fix all confirmed in-scope critical/high issues and meaningful medium/low defects where practical. No arbitrary issue-count cutoff. Use the smallest coherent solution; architectural changes only if necessary to satisfy security, correctness or maintainability. Add regression tests. Improve essential missing UX/recovery paths, not speculative feature polish.
- Do not quietly relax requirements, tests, quota enforcement or permissions to get green results. Do not mark a missing feature complete because a stub or a TODO exists. If significant functionality is absent, implement it if bounded and in Phase 1; otherwise report it as a blocker with exact completion criteria. No social, subscriptions, AI or broad redesign.
- Rerun relevant suites after repairs and the full available verification suite at the end. Distinguish inspected, locally executed, staging-verified, real-device-verified, and unverified. Do not approve private beta release merely because unit tests pass.
- If context/time prevents complete remediation, prioritize security and data durability, keep repo runnable, document findings left open, reproduction and repair instructions. Report truthfully rather than asserting a pass.

## 1. Establish baseline and capability map

Inventory actual components, environment configs, cloud dependencies and startup commands. Verify stack is Expo/React Native/TypeScript + Go API + Postgres with local Docker and GCP Cloud Run/Neon target. A private R2 store is the expected default based on media economics; a documented GCS alternative may be valid. Do not demand both. No Python backend, direct client DB access, paid-only local path or dependency on the owner's personal AI system.

For each capability in the implementation brief, record: working / partial / absent / external verification pending, evidence, and any material deviation. Cover auth/onboarding, Studio, collections/search/stages, photos and video, durable capture queue, Today/weather, reminders/worker, timer, Journal, privacy/export/deletion, cost controls and operational setup. Inspect actual UI states, API endpoints, DB constraints, storage operations and job paths; trace at least one whole private workflow. Identify dead code, fake data that reaches release, misleading status, missing wiring and unnecessary complexity. Check all generated artifacts and schema/API/client alignment. Verify requirements against actual product behavior, not a matching filename.

Construct a compact data-flow/trust-boundary map with account identity, client tokens/cache, API, SQL, object grants, worker, notification provider and weather provider. Determine which service authorizes each operation and which source is authoritative. Use this map to drive targeted tests.

## 2. Security and privacy review (highest priority)

### Authentication, ownership and access paths

- Inspect all routes and middleware ordering, explicit unauthenticated allowlist, Firebase token verification (signature, issuer, audience, expiry, correct project), session/disabled account/deletion behavior, sensitive reauth. Check auth subject → internal user mapping, uniqueness and concurrent activation. Ensure local/test auth cannot be enabled accidentally in hosted environments; missing config fails closed.
- Build or extend two-user adversarial integration tests. Enumerate direct reads/writes/deletes, nested IDs, lists/search, foreign references (collections, tags, pieces, experiments, media links), export, reminder/device actions, and all upload/read grants. Test owner spoofing, ID substitution, malformed inputs, mass assignment and deleted-account reuse. Verify SQL joins and constraints—not just handler-level checks. Ensure errors do not leak resource existence or user details unnecessarily.
- Test account switching and async stale responses on mobile. Query cache, persistent SQLite, local file paths, drafts, retries and notification/deep-link routing must not expose or upload another user's data. Inspect logout cleanup and preserved-draft policy. Never rely on client UI for server security.
- Verify API and worker authentication separation, Cloud Run IAM/Scheduler identity, least privilege for DB and storage credentials, runtime vs migration identities, secret handling, hosted TLS and explicit environment segregation. Check logs, errors, crash reporting and exported artifacts for credentials, tokens, signed URLs, private notes or location. CORS is not an auth mechanism.

### Media abuse and lifecycle (review in depth)

Trace from camera/picker → local copy → reservation → ingress → quarantine → validation → accepted immutable object → derivative → read grant → unlink/delete/cleanup. Review actual provider semantics. Test:

- Upload grant minting, cross-account keys, expired/reused grants, arbitrary object key/URL, malformed MIME/container, oversized bytes/pixel dimensions/duration, decode/processing exhaustion and path traversal. Verify server-side enforcement independent of client compression. A signed PUT and post-upload size check alone do not bound ingress; verify enforceable constraints or bounded streaming. If raw upload exposure cannot be bounded, classify as a release blocker and repair or explicitly disable affected path pending a safe alternative (private video remains an acceptance requirement).
- Quota reservation and actual bytes/derivative accounting under concurrent uploads, failures, replay, orphan cleanup, expired reservation and storage delete failure. Physical bytes remain accounted for until deletion verified; inspect global cap and cleanup reconciliation. No reliance on in-process limits across Cloud Run instances.
- TOCTOU: replacing an uploaded object after validation using still-valid credentials; finalize replay/parallel finalize; wrong object under correct key; partial object and DB failures; immutable accepted assets. Verify owner-only grants and expiration, no public bucket, no durable/logged signed URL, bounded grant validity. Acknowledge issued URL expiry limitation.
- Validate image orientation/HEIC handling, normalized format, pixel bounds and metadata removal; private video codec/container/duration and resource limits. Review isolation of any decoder/transcoder, network access, command arguments, timeouts, memory/concurrency. No public sharing in Phase 1; private content must not leak via derived thumbnails, error pages or cache. Record actual iOS/Android playback tests separately from local integration.

### Privacy and deletion

Exercise recent-auth account deletion: access disabled immediately, outstanding queue/upload and device tokens invalidated or bounded, storage/DB cleanup retryable, no stuck undeletable graph, backup retention policy documented. Ensure export free, bounded, owner-only and actually includes meaningful data/media access; no signed URLs in public artifacts. Check archive vs delete and linked experiment/media semantics. Inspect consent/permissions and telemetry: no background location, no unnecessary raw content or PII, private default, no unrequested public endpoints or social exposure. Confirm future publishing seam is separate private/public data, not an implemented accidental visibility toggle.

## 3. Data integrity, reliability and performance

### Database, API, migration and offline

- Inspect schema, foreign keys, ownership and deletion rules, uniqueness, transaction boundaries, indexes for actual list/search/worker access patterns, stable pagination and query bounds. Verify current stage and transition history atomicity, manual correction, non-linear paths and repeated firings. Test concurrent edits and version conflicts, no silent overwrite/lost notes. Avoid broad schema rewrites; assess existing migrations and safe upgrade path.
- Verify client/server contract, generated client and drift check, validation of IDs/timezones/units/enums/limits, consistent safe errors, cancellation/timeouts and idempotency with changed payload. Simulate a lost response, duplicate requests and partial DB/object-store writes. Review query plans or representative bounded load where feasible; find N+1/unbounded operations and connection churn. Check runtime pooled Neon URL, pool capacity × max instances, migration direct URL/role, no startup auto-migrations, safe disposable integration guard.
- Test durable local capture with no network and app restart/relaunch; simulate abandoned in-flight lease, retries, duplicate create/finalize, failed media plus successful text, cancellation, low storage/expired token where feasible. Ensure file URIs are durable, pending work is not prematurely discarded, same account reauth resumes, and old queue items cannot run under a different account. Conflict UX preserves draft and offers reload/reapply rather than last-write-wins. Review sync scope honestly (resume-driven vs guaranteed OS background sync).

### Today, weather, reminders and timer

- Today distinguishes user-confirmed tasks from suggestions, no stale/duplicate suggestion flood, sensible snooze/dismiss/complete and links to correct pieces. Test real flows with fake clock/weather and absence of permissions. Outdoor weather is context, not indoor certainty; app never automatically asserts clay readiness or changes stage. No safety certifications or prescriptive firing guidance.
- Trace weather calls and credentials, cache scope/expiry/provider terms, manual location/foreground permission, stale/failure UI, quota and cross-instance rate bounds. Verify no per-piece fan-out, no location required for app use, no paid fallback. Provider terms must be validated before real rollout, not inferred from local mocks.
- Inspect durable reminder schedule/attempt/lease state, scheduler authentication, batch bounds, retry/backoff and stuck-work recovery. Exercise concurrent workers, crash before/after provider send, edit/snooze/cancel after claim, stale generation, duplicate delivery suppression, token invalidation/receipt failures, deletion/logout. No claim of exactly-once notifications; document unavoidable ambiguity. Verify timezone/DST behavior and fake-clock tests (including nonexistent/ambiguous local time) and deep link auth. In-app tasks must still work without push.
- Timer must use persisted timestamp/duration, not ticking while suspended. Test pause/resume/reset/restart/background/wall-clock jumps; local notification cancellation/re-scheduling and permission denial. No server polling for timer. Verify optional piece association and safe account switching. On-device alarm behavior remains manual until exercised.

### Backup, recovery and failure mode

Run or reproduce backup/restore into disposable target with integrity checks, migration verification and documented retention. Review media recovery separately; DB backup does not restore object bytes. Check lifecycle cleanup, bounded retry/dead letter or actionable failed state, operator diagnostics, recovery from DB/storage/weather/push outage and temporary free-tier suspension. Ensure no irreversible deletion or corruption under transient failures; state actual RPO/RTO limitations rather than inventing guarantees.

## 4. Product/UX and cross-platform review

Review as a potter rather than only a backend reviewer. Walk a first-time user through onboarding → quick capture → add progress → today/reminder → experiment → compare → revisit/export. Use available screenshot/emulator/device paths and fixture data clearly isolated from real accounts. Check visual hierarchy and continuity with Clayday's warm studio-first design, but do not enforce pixel matching. Identify and fix essential UX omissions, confusing actions, unusable layouts, inaccessible controls, inconsistent stage terminology, hidden sync states, data-loss risks, broken keyboard/safe areas and misleading readiness language.

Specific focus:

- Can a new piece be recorded quickly without mandatory detailed fields, with permission denied or offline? Is upload/retry progress obvious? Can a user recover without re-entering their work?
- Studio gallery/filter/search/collection navigation, stage changes/undo/corrections, failed/archived pieces, linked experiment and media playback, clear destructive confirmations.
- Today prioritizes actual next steps; weather uncertainty and stale state visible; permission denied does not block; reminders manageable and timer visible/recoverable.
- Journal allows incomplete and failed outcomes, materials/firing context, real links, comparisons and useful empty states; no fake stats or unsupported causal conclusions.
- Settings includes privacy, timezone, preferences, storage, sync and export/deletion. App is useful without a community; no dead tab, fake social, payment upsell or placeholder navigation.
- Accessibility: screen-reader labels/order, contrast, scalable text, touch target, safe areas, keyboard, motion and small-screen behavior. Both iOS/Android must have a genuine native camera/photo/video/push path; check manifest/config/build settings and required permissions. Do not report physical-device results unless actually run.

Measure time to capture if possible; otherwise mark ~20-second target unmeasured. Prioritize essential interaction bugs and usability fixes over redesign or optional animations.

## 5. Production and free-first operational review

Verify a fresh checkout starts locally with documented commands and no paid keys; no cloud writes happen accidentally. Test adapters must be deterministic, production adapters real and configuration explicit. Review Cloud Run API and private worker deployment, Artifact Registry, Secret Manager, IAM, Scheduler, migration task, pinned image, CI protected deploy, environment separation, rollback compatibility and health/readiness. No deployment required or authorized by review. Provide exact staging smoke commands/steps.

Cost threat model: malicious anonymous traffic, authenticated upload/weather abuse, provider retries, abandoned objects, clip processing, database pool exhaustion, recurring scheduler keeping Neon awake and quota suspension. Review per-user and global byte/admission/grant limits, atomic rate limits across instances, kill switches, cleanup, bounded queues, DB/worker and weather budgets, min instances=0/max instances, billing alerts and quota config. Assess actual capacity assumptions (default 50 beta users × 100 MB plus global physical cap; quotas tunable). Verify free-tier estimates at provisioning, including storage operations/egress, build artifacts/logging/backup and provider terms. Alerts are not hard caps. State residual exposure even with protections; owner must approve actual budgets before staging/launch. No automatic paid scale-up.

Observability: meaningful redacted logs/request IDs, errors, usage and queue/cleanup health, alert thresholds and actionable incident runbook; not a large monitoring platform. Support route, data deletion/export operations and backup ownership documented. Review mobile build and auth/notification credentials prerequisites. Store submission/public UGC moderation are Phase 2, but record beta distribution obligations and external manual tests. No claim of store approval.

## 6. Verification and remediation procedure

1. Record baseline SHA, worktree, actual app status, available environment, executed baseline commands and failures. Inspect source and build capability/trust-boundary map before accepting status claims. Prioritize risk-driven tests; don't spend the whole session restating the spec.
2. Create findings as you discover them: ID, severity, user/security/cost impact, file/line or route, evidence/repro, expected behavior, repair approach. Identify root cause, not only symptom. Distinguish actual findings from speculative improvements and external gates.
3. Remediate confirmed Phase 1 defects, including regressions and missing essential behavior, with focused edits and tests. Preserve useful architecture and all original requirements. No arbitrary maximum fix count. Re-evaluate side effects on auth, data and migrations. Run targeted tests as you go.
4. Run full available verification after repairs: root verify, Go tests and integration against disposable Postgres/storage, race tests for concurrency-sensitive paths, go vet/vulnerability scanning, migration fresh/upgrade, OpenAPI generation/drift, mobile lint/typecheck/unit/component tests, dependency/secret scan, E2E/smoke and backup restore. Use actual repo commands; don't fabricate results or require a particular tool solely because it is listed. Record exact commands, results and skipped checks with reasons. No production resources or real user data.
5. Recheck each fixed critical/high issue against its reproduction and neighboring paths. Rerun affected suites and reconcile docs. If a high-risk issue is unresolved, do not approve beta. If a provider/device claim is not testable locally, list manual gate with concrete steps and evidence required.

Severity guide:
- **Critical:** auth bypass, cross-account private media/data exposure, secret compromise, destructive production action or catastrophic data loss.
- **High:** practical quota/cost bypass, insecure ingress/processing, corrupt or lost user records, broken required private flow, unsafe deployment config, failure to delete/export, substantial authorization or recovery failure.
- **Medium:** meaningful correctness, UX, performance or maintenance defect with bounded impact/workaround; may block if core user journey becomes unusable.
- **Low:** minor polish or maintainability issue; no speculative rewrite.

Mark fixed/verified, fixed/not fully verified, open, or external gate for each. No reclassification solely to justify release.

## 7. Outputs and readiness decision

Create/update `docs/phase-1-review.md` with:

- Reviewed base/final SHA and actual worktree state, scope and environment limits.
- Capability/acceptance matrix from implementation brief with evidence, not inherited checkboxes; trust-boundary map and architecture decisions validated or revised.
- Findings table (ID, severity, impact, evidence/repro, change, regression test, status); summarize fixed issues and remaining ones. Explicitly identify any requirements absent or deviations needing owner approval.
- Test/verification table (command, target environment, outcome, notable output/counts, limitation). Distinguish code inspection, local execution, device/staging tests, external provider validation. Include failed commands and fixes; never mark unrun as passed.
- UX walkthrough and improvements, screenshots if actually available, residual platform/permission/playback concerns.
- Exact manual staging/device checklist and provisioning/backup/cost approval steps. Note provider free-tier terms are not guaranteed, and disclose remaining cost risks.
- Final verdict in two dimensions: (A) local implementation/review readiness for Phase 2 engineering; (B) private beta release readiness. Choose Pass / Conditional / Blocked with rationale for each. Local Pass requires all mandatory local checks completed and no unresolved blocking defects; Conditional identifies bounded missing evidence; Blocked means required fixes missing. Beta release cannot be Pass without verified real-device camera/photo/video/push/timer, staging auth/DB/storage/weather/worker and backup, operational controls, user privacy/support and owner approval. Unverified external gates remain Conditional or Blocked, even if local code is sound.

Update `docs/phase-1-status.md`, README, runbook, ADRs and AGENTS.md if changed behavior or commands warrant it. Avoid duplicate obsolete documents. Report actual changes and tests to owner, plus outstanding issues and next actions. Do not begin Phase 2. Owner decides whether to proceed after seeing evidence.

## Copy/paste assignment for Sol High

> Independently review, harden and remediate the actual Phase 1 Clayday implementation using `docs/CLAYDAY_PHASE_1_REVIEW.md` and `docs/CLAYDAY_PHASE_1_IMPLEMENTATION.md`. Inspect live code, diffs, tests, migrations, UX and infrastructure first; infer status from evidence, not the Astra report. Trace end-to-end private workflows and trust boundaries, with special focus on cross-account authorization, media upload/immutability/quota abuse, offline data durability, reminder concurrency/timezones, account lifecycle, fail-closed config and GCP/Neon deployment safety. Fix all confirmed critical/high and meaningful in-scope defects, add regression tests, run targeted and full available verification, reconcile docs and give explicit local readiness and private-beta readiness verdicts. Review product UX as well as code. Do not add Phase 2 features, redesign gratuitously, deploy, provision paid services or weaken acceptance criteria. Distinguish actual test evidence from unavailable physical-device/cloud checks and leave exact remaining gates. Complete audit and fixes in one coherent session where possible; do not stop at findings only.
