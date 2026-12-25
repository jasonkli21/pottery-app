# Clayday — Phase 1 implementation handoff

**Assignment:** Astra Codex (6.3 requested by owner) · one autonomous implementation session  
**Target:** complete, production-oriented private beta for independent potters on iOS and Android  
**Status:** implementation specification, not evidence of existing code or cloud resources  
**Companion:** `CLAYDAY_PHASE_1_REVIEW.md` (independent Sol High review)

## 0. Start here: instructions for the implementation agent

Implement the entire Phase 1 scope in this document. You are responsible not only for translating requirements into code, but also for independently reviewing, hardening and improving the proposed architecture, UX, workflows, edge cases and system design. Treat this as a product engineering assignment, not a literal ticket checklist or a prototype. The goal is a coherent, reliable app that real potters can use, with a production-capable backend and minimal operational overhead.

Read repository instructions, actual source, tests, migrations and existing infrastructure before writing code. Record the base commit and worktree status; preserve unrelated user changes. If the repo is empty, initialize it. Read the prior roadmap (`clayday_implementation_plan.md` or `docs/IMPLEMENTATION_PLAN.md`), original PRD and `pottery-ui-concept.html` if supplied. This document is the more specific Phase 1 authority. Use the earlier mockup as a visual reference, not a literal HTML implementation. Missing reference files are not a reason to stop: the scope and design direction below are sufficient. If accessible, inspect the owner's prior app infrastructure patterns for useful conventions, not code to blindly copy or dependencies to introduce.

### Autonomy and decision-making contract

- Begin with a short audit and implementation plan, then proceed immediately. Internal checkpoints below are not separate phases or requests for approval. Aim to implement, test, polish and self-review in one session.
- Infer completion from executable code and evidence, not prior status reports. Reuse good existing code. Make the smallest coherent improvements that satisfy the product; rewrite only when justified.
- Resolve ordinary product and technical ambiguities yourself. Evaluate alternatives, choose sensible defaults and record material choices in short ADRs. Improve navigation, information hierarchy, error and recovery UX, schema, contracts, boundaries, and operational safeguards where needed. Treat suggested details as defaults unless marked mandatory.
- Exercise the whole app from user entry to persisted result. Look for missing states, avoid inconsistent terminology, eliminate dead ends, and prefer intuitive native interactions over a feature checklist. Protect data and user trust even if the safer approach takes more work.
- Validate current supported Expo/React Native, Go, SDK and cloud APIs against authoritative documentation at implementation time; pin compatible versions and record them. Do not invent capabilities, free-tier guarantees, or provider terms. Choose maintained, small dependencies.
- Do not ask for routine decisions, pause after scaffolding, or turn internal checkpoints into owner tasks. If credentials, physical devices or external approvals are unavailable, implement and test honest local adapters, document exact outstanding steps and continue. Do not silently remove requirements or substitute fake success states.
- Do not push, provision resources, spend money, deploy to real cloud environments, publish builds, or use real user data without explicit owner authorization. Do not run destructive tests against any non-disposable database or storage bucket. Never commit secrets.
- If session limits intervene, leave the repository runnable with durable status and exact continuation instructions. Do not mark unfinished work complete. Do not begin Phase 2.

### Mandatory invariants vs design latitude

Mandatory: independent potters, native iOS/Android app, real Go backend, Postgres as authoritative domain store, GCP deployment target with Neon, no paid dependency required for local development, private-by-default records, secure identity and authorization, real photo AND video workflows, data durability, reminders/weather/timer, learning journal, robust verification. Public community is Phase 2; payment is later. Never make clay-readiness or firing-safety determinations automatically.

Flexible: exact screen layout, component library, package boundaries, migration tool, data field details, endpoint shapes, workflow defaults, number of local dependencies, processing path, notification cadence and implementation technique. Choose based on actual constraints and user experience; justify material changes. An alternative implementation must retain mandatory behavior and security, not just reduce work.

## 1. Product and release boundary

Clayday combines three eventual pillars: **Studio Assistant** (what should I check next?), **Learning Journal** (what worked and what failed?), and **Maker Community** (share selected processes). Phase 1 implements the first two and their shared private journal foundation. A potter must derive value without a social network, and be able to capture a new piece in roughly 20 seconds in the common warm-app path (design target, not a fabricated benchmark).

The minimum complete journey: sign up → capture a piece → track its making stages with photos/short clips and notes → see the next action in Today → receive or complete a reminder → record a glaze/firing experiment and its result → compare with past work → revisit or export the journal. Support mistakes, rework, abandoned pieces, and multiple firings, not only successful work. Make private journaling effortless; enrichment is optional and can happen later.

Phase 1 is a closed/invite beta, with cloud-ready code and local verification. Actual staging deployment, real-device testing and invite release are separate owner-controlled acceptance gates, not a new coding phase. Phase 2 introduces public profiles, publishing, social graph, community discovery, moderation and public-store launch. Do not create public content routes or implement a half-built feed now. Do not require a future social backend, AI platform, subscription, or web app to complete the private flows.

## 2. Architecture and stack

Retain the portfolio's familiar local Docker/Postgres → GCP Cloud Run + independent Neon database pattern, with a Go API rather than FastAPI/Python. The mobile client is Expo, not a hosted SPA. This is a standalone consumer product, not dependent on the personal AI system. Keep authoritative data, rules, identity mapping and mutations in Clayday.

| Layer | Preferred implementation |
|---|---|
| Mobile | React Native, Expo, TypeScript, Expo Router, EAS development builds; native iOS/Android support |
| Client state | TanStack Query for server state; SQLite for durable drafts/queue and scoped cache; small UI state; platform secure credential storage as supported by auth SDK |
| API | Go modular monolith, `net/http` or Chi; OpenAPI contract, generated typed TypeScript client |
| SQL | Local Docker Postgres (compatible major version with Neon), Neon Postgres per environment, pgx + sqlc, versioned SQL migrations (goose or equivalent) |
| Identity | Firebase Authentication, server-side ID token verification via Go Admin SDK; stable internal account ID mapped to provider subject |
| Media | Private Cloudflare R2 Standard by default, S3-compatible Go adapter; local S3-compatible store. Keep provider boundary narrow. R2 is the earlier cost-driven exception to the GCP-centric stack; GCS is a possible alternative if explicitly justified and documented, not a second live storage backend. |
| Hosting | GCP Cloud Run API and private worker (shared image, separate entrypoints or equivalent), Artifact Registry, Secret Manager, Cloud Logging/Monitoring; Cloud Scheduler authenticated trigger |
| Jobs | Postgres durable job/attempt records and bounded worker, not in-process background goroutines as the source of truth; no Redis/queue service until justified |
| Weather | Google Weather API behind Go adapter; server-only credentials, provider-compliant caching, quota; deterministic local fake |
| Notifications | Expo local notifications for timers; server reminders via Expo Push with receipts; development build testing |
| CI/deploy | GitHub Actions, Docker, EAS, reproducible GCP config/scripts or modest Terraform if consistent with repo; protected deployment, workload identity where available |
| Monitoring | Structured redacted logs, request IDs, bounded error/usage metrics, mobile error reporting if compatible and privacy-preserving |

No Python backend, separate microservices, Kubernetes, Redis, GraphQL, vector DB, custom auth, third-party advertising, or LLM inference in Phase 1. Media tooling may use an appropriate maintained decoder/transcoder binary if necessary. No persistent Cloud Run filesystem for user media. No direct mobile-to-Postgres access.

### Suggested layout

```text
apps/mobile/               Expo application and feature modules
services/backend/          Go module
  cmd/api/                 API process
  cmd/worker/              private authenticated worker
  internal/                auth, users, pieces, media, journal, reminders,
                           weather, notifications, db, config, platform
  migrations/              versioned SQL
api/openapi.yaml           source of truth for API
packages/api-client/        generated TS contract/client
infra/                     compose, deployment config, env examples, IAM notes
scripts/                   bootstrap, migration, seed, verification, backup
.github/workflows/         CI, separately authorized deploy workflow
docs/                      status, ADRs, security model, setup and runbooks
AGENTS.md
README.md
```

Adapt to a better existing structure; avoid excessive package/DI ceremony. Make one root command surface (`make bootstrap`, `dev`, `generate`, `test`, `verify`, etc.). A fresh clone must have a documented no-paid-credentials development path: Docker Postgres, local object store, auth emulator or strictly local test verifier, fake push/weather, seed data using real APIs where possible. Local mode must be impossible in staging/prod. Hosted config validates at startup and fails closed rather than silently falling back to local/test behavior.

### Cloud and database requirements

Use separate environment projects/branches, buckets, service identities and secrets; production DB is never a test target. Runtime uses Neon pooled URL with TLS and bounded connections; dedicated migration identity/direct URL as appropriate, migration job explicitly run once, never on service startup. Distinguish API and worker privileges where feasible. Size DB pools against maximum instances; set request deadlines, cancellation, graceful shutdown, limited worker batches and concurrency. Document scale-to-zero/cold start and free-tier suspension behavior. Avoid keeping DB alive unnecessarily. Use immutable image revisions/digests for deploy/rollback and health checks; include documented safe migration sequencing. Do not blindly copy the Python apps' dependencies or shared personal-app auth shortcuts.

## 3. Domain model and contracts

Design relational schema after enumerating access patterns; preserve simple joins and enforce ownership/reference integrity with constraints where feasible. Suggested entities:

- Users and auth identity, private settings, timezone and unit preferences, optional coarse studio location; account lifecycle state, beta access, entitlement/usage accounting (free only, no payment subsystem).
- Pieces: name/type, technique, clay, current stage, optional dimensions/weight, notes, outcome, cover asset, archive status, revision and timestamps. Collections/tags and reusable clay/glaze records. Explicit relationships to owner and linked objects.
- Progress entries: timestamp, entry kind, note, optional measurements, media links/order, stage change and user confirmation. Separate created time from editable event time. Current stage and history agree transactionally; preserve stage correction history. Avoid full event sourcing.
- Experiments: name, linked piece(s), clay, glaze(s)/layers/order/application notes, firing cone/atmosphere, optional measurements, observed result, failure categories, notes and media. Filter common fields relationally; constrained JSON only for optional flexible data.
- Media: upload reservations, immutable asset ID, owner, server-generated object key, expected and verified size/format, status, thumbnail/normalized derivative references, usage accounting, links; lifecycle state and cleanup job. Private media URLs are ephemeral, not durable fields.
- Reminders: user, piece (optional), due instant, timezone/civil-time intent as appropriate, message, status, revision/schedule generation, source (manual or suggested), delivery attempts/lease, preferences, device tokens and notification receipts.
- Durable operations: idempotency keys/client-generated IDs, job state, bounded retry/backoff, lease expiry and cleanup. Account export/deletion lifecycle. Timer is device-local authoritative state; optional completed timer can be recorded as a progress entry.

All timestamps in UTC for instants; IANA timezone for user and calendar intent. Document behavior around DST ambiguity and nonexistent times. Stable ID and deterministic cursor pagination `(sort_key,id)`; bounded page size and allowed filters. Use transaction boundaries, foreign keys, uniqueness, owner-scoped indexes, revision/optimistic concurrency for edits. Explicitly define archive, failure, deletion, media unlink, cleanup and cascade semantics; test reference sharing within a user's journal. Separate user-authored records from suggestions. No cross-account owner changes or implicit sharing.

REST under `/v1`, auth by default, explicit allowlist for truly unauthenticated routes. OpenAPI describes DTOs/errors/limits, not arbitrary DB serialization. Server derives principal from verified identity; rejects or ignores forbidden fields safely. Use consistent errors (auth, not found, conflict, validation, quota/rate limit, retryable upstream outage), request IDs, safe logging and no sensitive error details. Generate client reproducibly and CI drift check. Suggested endpoint families: `/me`, `/pieces`, nested entries, collections/tags, materials, experiments, reminders, weather, media grant/finalize/read/delete, devices, export/deletion. Actual contract is agent-owned. Make media upload/finalize and retryable creation idempotent; same idempotency key with different payload must not silently mutate an existing resource.

Design future publication as separate selected copies/snapshots, not a visibility flag on the entire private piece graph. Keep a small ADR about Phase 2 seam. Do not implement public posts yet or build speculative generic entitlement/platform abstractions.

## 4. UX and system behavior — implement complete vertical flows

### 4.1 Visual foundation and onboarding

Use a warm editorial but functional style: ivory/cream surfaces, terracotta accent, muted sage, charcoal, restrained typography and generous whitespace. Reference mockup's Today, Studio, Piece Journey and Journal. Choose a coherent native tab structure (suggest Today, Studio, Capture, Journal, Settings/profile via header or tab). Capture should be reachable from all relevant screens. No nonworking Community tab. Include consistent components for stage chips, image cards, empty/error/loading states, inputs, sheets, confirmation, retry banners, queue state and accessible controls. Use appropriate safe areas, keyboard behavior, dynamic text, contrast, reduced motion, screen reader labels, target sizes, small-screen layouts and platform conventions. Dark theme only if fully supported. Avoid decorative UI that obscures urgent work or relies on color alone.

Onboarding: account creation/sign-in, verification/resend, password reset, session refresh, logout, minimal profile/timezone/units, optional manual city and optional notification opt-in in context. Do not request camera/location/notifications all at startup. Explain why permissions are needed; app remains useful on denial, no location, no push or no camera. Invite gating must be enforced on backend before account activation/uploads and support explicit access request/error without enumeration; no global cap bypass via concurrent signup. Handle disabled accounts and deletion pending. No default public profile. Consider first-run empty state with a clear first capture; demo fixtures never mixed with real data.

### 4.2 Studio and capture

Studio: gallery/list, title search, sort by recently updated/created/stage/name, filters type/technique/stage/collection/tag/archived, active filter feedback and reset. User can add/edit/archive/delete pieces and organize into collections. Design stable pagination and avoid expensive unbounded loading. Piece detail: cover, current stage, next task, media timeline, material/firing details, outcome, edit/add entry, add reminder and timer. Link experiments from pieces and vice versa. Confirm destructive operations and clarify what happens to media/linked records. Distinguish archive from delete; provide recovery where implemented.

Default workflow: forming → partial drying/leather-hard check → trimming (optional) → drying → bone-dry check → bisque → glazing → glaze firing → complete. Support handbuilding, skipped/repeated stages, refiring, return to earlier steps, failure/abandonment and user corrections. Stage changes are human-confirmed; stage history and current stage update in one transaction. Do not require all metadata to create or advance. Use sensible default labels and a small technique preset if useful; no general workflow-builder requirement. Keep terminology consistent and explain unfamiliar stages gently.

Quick capture: choose camera/photo/video/gallery, create new piece or add to existing, minimally require title or auto-suggest editable name, choose type/stage optionally, save local draft immediately. Allow multiple photos, short video, optional note and later enrichment. Capture button opens appropriate native camera/picker; support cancel/permission denial, gallery fallback, app interrupted mid-capture and attachment removal. Show upload state at entry level (local/pending/uploading/processing/failed/synced), retry/cancel and a queue view or equivalent. A failed attachment must never lose a note or entire piece. Avoid forcing navigation to settings or multiple forms before capture. Allow entering without media.

### 4.3 Media: real uploads, bounded risk

Private photo and short video capture/import and playback are required. Use platform-supported camera/picker APIs, durable app-owned files (not temporary URIs), normalized images, thumbnails and explicit clip compatibility. Choose a tested format policy (including HEIC/orientation, MP4/MOV and supported codecs); normalize or reject unsupported inputs clearly, without silently pretending upload succeeded. Store only supported media. Client-side compression is an optimization, not a security boundary. Treat file metadata, filenames, MIME and dimensions from client as untrusted.

Prefer direct upload to private object storage through a short-lived, owner-scoped grant. Server allocates random key, reserves quota atomically before issuing grant, limits issuance and validates format/size at upload and finalize. Important: signed PUT by itself may not enforce declared maximum bytes. Inspect provider capabilities; use enforceable signed constraints or another truly bounded ingress path (e.g. controlled streaming for small media) if necessary. Prove limits with adversarial tests; do not claim a post-upload HEAD check prevents ingress/storage cost. If direct grant cannot safely bound exposure, choose bounded streaming for Phase 1 and record tradeoff. Never allow user-supplied key, arbitrary URL import, anonymous bucket, unrestricted list or cross-owner signed reads.

Quarantine untrusted objects, verify actual bytes and decoded content (magic/container, safe image decode and pixel bound, video container/codec/duration, resource limits). Avoid unsafe arbitrary ffmpeg arguments or processing hostile inputs in a privileged process; constrain timeout, memory/concurrency and network access as applicable. Make accepted content immutable: prevent an old upload URL overwriting verified bytes (separate quarantine and final keys or provider-supported conditional/generation mechanism; test overwrite/finalize race). Derivatives must be bounded, included in quota, metadata stripped where appropriate; at least strip GPS/EXIF from normalized image copies. Phase 2 public media will require full sanitation and separately reviewed visibility rules. For private clips keep data minimal, document residual metadata risk and ensure no public access.

Finalize verifies reserved owner/key, actual object, state and quota, is idempotent, commits verified record only after accepted content is durable. Failures leave recoverable pending state or cleanup jobs. Use short-lived signed read URLs after ownership checks; acknowledge already issued grants valid until expiry; do not store them in logs, durable cache or DB. Playback must work on both platforms subject to actual device testing. Delete/unlink and expired reservation cleanup retry safely, account for orphan/derivative bytes until physical deletion confirmed. Reconcile DB/object store divergence conservatively. No unbounded streaming or arbitrary upload size.

### 4.4 Offline capture and sync

Persist drafts and pending operation metadata in SQLite; durable files in app-private storage; queue per authenticated account. Journal draft saves immediately even with no network. Cached summaries available offline with freshness indication; no claim of full offline multi-device editing. Implement a minimal dependable state machine: pending → in-flight → synced or retryable/permanent failure; restart recovery resets abandoned leases; backoff/cancel, retry eligibility, stable client IDs. Use server idempotency to survive lost responses. Reconcile partial media success and duplicate attempts; preserve local drafts until durable server acknowledgement and cleanup safety. Existing server edits require online access or explicit conflict detection/reapply UX; never silently overwrite another device's edits. Show offline state and conflict options; auth expiry pauses queue until correct user reauthenticates.

Scope every cache/query/file path by account; logout/switch cancels active requests/jobs and clears private query state, cached files and notifications or explicitly preserves only safely isolated pending drafts with informed user choice. Never sync one user's draft under another user's token. Warn before discarding unsynced work. Avoid OS backup of sensitive local files where supported; document local threat model and limitations. Do not promise continuous OS background execution: resume-driven sync is acceptable if visible and reliable.

### 4.5 Today assistant and weather

Home is a useful work queue rather than a dashboard of vanity metrics. Show overdue/due/upcoming reminders, stage checks, recent work and quick capture/timer. Clearly differentiate user-scheduled tasks from optional suggested checks; deduplicate, allow dismiss, snooze/complete/edit and open linked piece. No suggestion storm or automatically marking stage ready. Start deterministic suggestions from time in stage, technique/preset and user-confirmed observations. Explain why and allow disabling; weather adjusts context, not safety decisions.

Manual coarse studio location (city or approximate coords), optional foreground permission; no background tracking. Choose practical city selection with no unbounded/chargeable geocoding dependency, or a quota-controlled documented provider. Show outdoor temp/humidity, freshness and optional relevant forecast; separate optional user-entered indoor humidity/conditions and covered/uncovered observation. Weather may be stale/unavailable/denied and should not block Studio or reminders. Provider keys server-only, quota/cache and retention compliant, no per-piece fetch, rate limit across instances; clear stale/fallback UI consistent with provider rules. Do not retain provider data beyond license or imply exact indoor conditions. Use phrases such as “consider checking leather-hardness,” never “ready to fire.”

### 4.6 Reminders and timer

Manual reminders and explicit acceptance of suggested stage checks. Calendar/timezone semantics: handle due time, edit, snooze, complete/cancel, past times, DST boundaries, app time zone changes; choose clear absolute vs local-clock behavior and document. Keep durable Postgres reminder state authoritative. Cloud Scheduler invokes private authenticated worker (OIDC/IAM with dedicated identity); bounded scans, transactional claims and expiring leases, generation/version per schedule, idempotent attempt keys, controlled retries with backoff/jitter. Avoid duplicate sends when possible; external send and DB commit are not atomic, document ambiguous delivery and recover without claiming exactly-once. Handle stale claimed work after edit/delete, invalid tokens, receipt polling, provider outage and worker restart. Deep links verify current account/resource; notifications generic by default on lock screen, preferences and token registration/revocation, avoid stale account delivery. Rate-limit token changes and reminder creation. Show in-app due list even if push fails. Test with fake clock and adapters. Do not keep a worker alive for timer ticks.

Timer: countdown and stopwatch, label/optional piece link, start/pause/resume/reset, persistent target timestamp or accumulated duration, correct display after app kill/resume and background. Use monotonic elapsed time while active where supported and explicit wall-clock reconciliation after restart; test clock changes. Local notifications schedule/cancel/reschedule; permission denial does not block timer. Avoid promising exact alarm timing across OS states. Completion can optionally be attached to a piece, with idempotency. Account changes must not leak timer labels.

### 4.7 Learning journal

Dedicated Journal: recent experiments and lessons, reusable clay/glaze records, structured experiment entry (clay, glaze combinations/order, cone/atmosphere, optional application details, observations, photos, outcome success/mixed/failure/unknown and failure tags), link to piece. Allow failures and incomplete experiments, editable fields, meaningful empty state. Filter/search history by material/cone/result/technique where available. Compare two selected pieces or tests side-by-side with relevant fields and photos, before/after pair with simple selection. Show missing info honestly and descriptive counts only; no AI, causal inference or prescriptive kiln/chemical safety guidance. Reuse successful recipe details via a simple duplicate action if coherent with data ownership. Keep learning flow connected to Studio, not a parallel duplicate database.

### 4.8 Settings, privacy and operational polish

Settings for profile, timezone, units, location, notifications, storage usage/limits, sync status, support, account export/deletion/logout. Export basic machine-readable data and authorized media download flow free of charge; bound work and bytes, async if necessary, short-lived owner-only access; include schema/version and references. Account deletion requires recent reauth, immediate access revocation, durable cleanup of all account data/media/device tokens and identity as appropriate, documented backup retention; safe retries and partial failure visibility. Do not strand user behind an expired quota. Offer a simple private-beta support route and privacy summary draft, not claims of legal review. Instrument minimal opt-out/product events (capture, stage change, reminder action, revisit) without raw text, media, location or third-party ad trackers; defer if not needed to safely measure beta, document decision.

## 5. Security, reliability and free-first safeguards (mandatory)

Build these into vertical flows, not a final retrofit. Threat-model at least anonymous attacker, malicious signed-in user, stolen/expired token, compromised client, malicious media, quota abuse, unsafe operator and lost network/device.

- Auth verifies Firebase signature, issuer/audience, expiry and current app account status; sensitive operations require recent login/revocation policy; role/owner never taken from client. Explicit public route allowlist. Auth emulator/dev bypass unavailable in hosted config. Return no cross-account data, including nested child IDs, list/search, media grants, export and workers. Test using two principals and malicious IDs; enforce joins and ownership in DB queries. Parameterized SQL and bounded input sizes/filter values. No user enumeration in auth/support paths where avoidable.
- Least privilege for IAM, DB roles, R2 tokens, scheduler identity and secrets. TLS for remote connections. Restrict CORS to necessary origins (native not a browser; CORS not authorization). Redact tokens, signed URLs, notes and precise location from logs/crash reports. Restrict public runtime IAM to intended API ingress only; worker endpoints require verified machine identity. No credentials or paid provider keys in client (public Firebase config is not a server secret).
- Abuse and spend: authoritative per-user and global byte reservations/usage, rate and admission limits atomic across API instances; bounded retries, list sizes, timeouts and worker batches; limit weather requests, upload grants, reminder creation and export. Local per-instance throttles defense in depth only. Prevent grant replay/oversized uploads and race conditions. Put global operational ceilings/kill switches on upload, clip processing, weather and admission; allow existing users reads, export and deletion when upload cap reached. Avoid surprise paid fallbacks. Google billing alerts are not hard caps; configure instance max/min=0, API quotas and provider spend controls where available, explain remaining exposure. Count physical pending/quarantine/derivative bytes, not only accepted media; cleanup after expiration and monitor drift.
- Suggested initial tunable policy: 50 activated beta users, 100 MB total per account, 8 GB global R2 budget (including temporary data and derivatives), 5 MB normalized photo max (target 1–2 MB), 25 MB/30-second clip max, 20 grants/day/account. Use actual measured costs/capabilities and conservative configured limits; not permanent product promises or verified free-tier allowances. Make quota failures understandable and recovery straightforward. Include explicit limits for raw upload/processing, dimensions, pending grants, storage retention, exports, scheduler and weather. Do not equate logical reservation limits with provider billing guarantees.
- Backup/restore: encrypted logical DB backups to independent protected destination or documented executable procedure; retention/cleanup, restore to disposable DB with integrity checks, recovery objectives and media consistency limitations. Define media recovery policy (DB-only backups do not recover deleted objects); do not promise recovery absent tested copies. Do not create paid backup schedules without approval. Migrations tested from empty and upgrade fixtures as relevant; avoid destructive automatic rollback or startup migrations. Verify DB integration tests fail closed if target not disposable; never use production URL even if supplied inadvertently.
- Reliability: deterministic idempotency, transaction/concurrency tests, resource bounds, error classification, observability for queue age, failures, quota, provider calls, DB health and cleanup. Avoid logging sensitive fields. Run Go race/vulnerability checks, dependency and secret scans, mobile lint/typecheck and contract generation; triage actual findings. Document external limits and unknowns. No unresolved critical/high issues accepted for private beta.

## 6. Internal execution checkpoints (not separate phases)

1. Audit and bootstrap: inventory existing code, run baseline tests, identify provider/UX constraints, choose compatible versions, establish repo, contracts, schema and local stack; prove mobile/API can communicate in device/emulator setups. Create `docs/phase-1-status.md` and short threat model. Verify security/config foundations before adding sensitive paths.
2. First complete capture vertical: account, first-run, piece and timeline, DB ownership, real local object upload and render, local drafts and recovery. Test both happy and adversarial flows, including partial errors. Extend organization and materials.
3. Assistant + learning verticals: implement reminders/worker, weather, timer, experiments and comparison with integrated navigation. Exercise local fake clock/provider and meaningful fallbacks. Iterate UI in context, not isolated screen mocks.
4. Harden and polish across the app: permissions, cache/account isolation, media races, backup/export/deletion, accessibility and edge states, quotas, cloud templates and runbooks, instrumentation. Inspect actual screenshots/device runs if environment supports them; repair design inconsistencies and incomplete flows.
5. Self-review against actual diff and acceptance matrix. Run verification from clean local config, test failure modes, fix confirmed findings and rerun. Update docs/ADRs/status and report remaining external gates accurately. Continue through all checkpoints without seeking routine approval.

## 7. Acceptance matrix and evidence

Use this as a minimum, expand based on actual design. For every row record Pass / Fail / Not run / External gate / Not applicable (with rationale), commands and evidence in phase status. Code inspection is not execution. No screenshots alone as proof of backend integration.

| Area | Required evidence |
|---|---|
| Fresh checkout | Documented bootstrap, local dependencies, migration, seed, API/mobile startup; no live keys; config fails closed outside local; reproducible client generation and CI drift check. |
| Identity | Signup/verification/reset/login/logout/re-auth, admission cap, account state, two-user isolation, expired/wrong audience token and hosted dev bypass rejected; no credential leakage. |
| Studio | Create/edit/find/filter/organize/archive/delete piece, non-linear stages and progress entries, transactional stage history, restart persistence, conflicts handled. |
| Capture | Photos and supported short videos both work via camera/gallery in actual device checklist; local end-to-end upload/finalize/render verified; permissions/cancel/failure paths, thumbnails, no lost notes. |
| Media abuse | Cross-owner IDs, key tampering, wrong bytes/format, oversized/dimension/duration, replay and overwrite races, expired grants, quota contention, read access, cleanup/derivatives and accounting tested. Prove bounded ingress or identify blocker. |
| Offline | Airplane mode capture, kill/restart, lost response replay, retry/cancel, conflict preservation, partial media failure, account switch and stale response isolation. Real device evidence separate. |
| Assistant/weather | Next steps distinguish suggestions, snooze/complete/dismiss, stale/absent weather, cache/quota/permission and indoor/outdoor distinction; no automated readiness. |
| Reminders/timer | Fake-clock DST, due claim/reclaim, concurrent worker, stale edit, retries/receipts/invalid token, notification denial, pause/resume/restart and clock change; on-device lock-screen/deep-link delivery pending until exercised. |
| Learning | Record experiment/failure, link piece, filter, compare and before/after; missing fields and delete semantics, ownership. |
| Privacy | Owner-only bounded export with media references/downloads, recent-auth deletion/revocation, interrupted cleanup retry, local purge, no sensitive logs, backup retention documented. |
| Operational | Enforced limits, provider failures, worker auth, bounded load/queries, backup restore to disposable target, deployment config validation, staging smoke instructions, clear residual costs/risks. |
| UX/accessibility | All screens usable without demo data, loading/empty/error/offline states, touch targets/labels/contrast/keyboard, consistent navigation, no dead-end placeholders. Real-device results marked separately. |
| Verification | Go unit/integration/race as applicable, SQL migration and ownership tests, mobile lint/typecheck/unit/component tests, a runnable E2E or device smoke checklist with fixtures, secret/dependency/vuln checks, actual commands/results. |

Minimum release blockers: cross-user disclosure, auth bypass, lost/corrupted data, unbounded upload/cost exposure, broken core flows, insecure secrets or production config, high/critical security findings, missing export/deletion, inability to recover queued work, and unverifiable real-device/cloud paths before invite release. Do not waive them to meet a one-shot goal. If a manual external gate is pending, distinguish implementation complete (locally verified) from beta release approved (not yet).

## 8. Deliverables and handoff

Deliver working source, migrations, generated client, tests, CI, config templates and all necessary local integration code. Add/update:

- `README.md` with clean setup, exact commands, simulator/device network notes and environment matrix.
- `AGENTS.md` with invariants, commands, no paid deploy, dependency/contract conventions and phase gates.
- `docs/phase-1-status.md` with base SHA/worktree, actual capability map, matrix results, test evidence, screenshots/walkthrough if obtainable, known issues, incomplete tasks, provider/device checks and owner actions. Record no invented output, no assumed device tests.
- Short ADRs for meaningful deviations, storage/cost design, offline conflict policy, reminder delivery semantics, privacy/account lifecycle and future publish seam. Threat model and tested attack paths; avoid duplicating source contracts into stale docs.
- `docs/ops-runbook.md` with staging provisioning steps, IAM/secrets, Neon pooled/direct URLs, migration/deploy/rollback, quotas and alerts, backup/restore, cleanup, worker schedule, incident and support procedure. Do not include real credentials. Document store enrollment/build tasks for future phase but no public release.

Final report to owner: concise actual implementation summary, key improvements vs plan, commands/results, code and docs locations, confirmed defects fixed, unresolved blockers by severity, exact remaining manual gates, readiness verdict. Preserve user changes; report actual commits/checkpoint if made. Prepare for independent Sol High review, not a perfunctory rubber stamp.

## Copy/paste assignment for Astra Codex

> Read `docs/CLAYDAY_PHASE_1_IMPLEMENTATION.md`, repo instructions, roadmap, PRD and UI reference if available. Implement the complete Phase 1 in one autonomous session. Audit actual repo first, then improve and fill in essential UX/system design decisions rather than blindly following the proposed design. Keep a real Go modular monolith, Expo iOS/Android, GCP Cloud Run + Neon, free-first local integration and production security invariants. Treat checkpoints as internal. Build working end-to-end private pottery workflows, harden them, test adversarial and failure paths, self-review the actual diff, fix issues and rerun verification. Do not provision paid services, deploy to cloud, push or begin Phase 2. Record all actual evidence and unverified external gates in the status report. Do not stop at planning or scaffolding; leave the repo runnable and exact continuation notes if constrained.
