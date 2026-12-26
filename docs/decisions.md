# Clayday architecture · API 1.3 / schema 005

One Expo 58 / React Native 0.88 app, one Go module with three entry modes and one PostgreSQL schema. [Status and evidence](final-review.md) covers the freeze. [Security](security.md) defines trust boundaries and [operations](ops-runbook.md) owns current limits and switches.

| Area | Start here |
|---|---|
| App | App gates sign-in. Studio owns navigation and synchronization. Catalog preserves independent Studio and Journal filters. Editor owns the current draft. Timer and Media wrap device capabilities. Shared controls in ui use neutral surfaces, wrapping actions and explicit selection. |
| Persistence | session.ts binds the account, SQLite partition, requests and outbox. model.ts holds local rules. api/schema.mjs generates both OpenAPI and contract.ts. |
| API | main.go selects role, authenticates and meters. domain.go owns private revisions, media.go controls ingress and delivery. worker.go serves internal ticks for reminders and cleanup. Local disk substitutes for private R2. |
| Members | Community and CommunityMedia manage separate drafts and online previews. selection.ts assembles ordered snapshots. community.go and card.go enforce visibility. review.go provides the restricted offline CLI. |
| Private tools | Pro and Plan use preset.go, story.go and plan.go. revenuecat.go accepts hints and fetches external evidence. The report role reads fixed aggregates. |

## 1. One bounded journal per account

Reads are an account catalog, one piece with children, open tasks by due time, media by owner and ID, and material and experiment lookup. Postgres owns the identifiers, revision, kind, timestamps, schedules, links, unique profile, accounting and job state. A constrained JSON object holds allowlisted string fields. One parent relationship covers entries, tasks and experiments. A test can link to one piece. Material names and ordered layers are copied into historical observations so editing a recipe does not rewrite old experiments. Collections and tags are editable piece labels.

A single typed change operation and a catalog reduce mobile recovery cases. See api/schema.mjs, generated api/openapi.json and apps/mobile/contract.ts. The Expo fetch adapter uses these generated operations and response types. pgx uses parameterized SQL with DescribeExec for the pooled connection. A small explicit migration is appropriate for the first schema. No startup migration.

We fetch at most ten populated pages by UUID, 100 per request, sort deterministically on device and render the catalog incrementally. This enables offline search and comparison. A conservative creation cutoff at 998 rows leaves room for a new piece plus initial stage. History counts. This is a beta constraint. Revisit indexed server filters and incremental sync before raising it. Pages reflect successive reads. Refresh after concurrent writes or export again while other devices are idle.

A user-confirmed piece update increments its revision and inserts a protected stage entry in the same transaction. Initial stage is recorded. Backdating an observation never rewrites stage history. Archive hides the piece from active Studio and suggestions. Existing user reminders continue until cancelled. Failure and abandonment are stages. Delete removes child tasks, entries and associated attachments. Experiments become independent with a revision bump. Deleting a material leaves its copied names intact.

## 2. Native app and offline ownership

A small explicit screen switch and back handling avoid duplicating a router stack for five destinations. Notification taps open Today for the current account. No foreign resource ID is accepted. A SQLite account partition is the single cache, draft and outbox. Firebase session data uses SecureStore. There is one active draft per identity plus queued changes. Save moves the draft into the outbox transactionally. File paths use app-owned storage with stable IDs. The queue sends the journal record before files. A process-local claim leaves its durable item pending until acknowledgement, so no expired lease must be guessed after a kill. Backoff stops at six attempts. Permanent errors need review. Operations are deduplicated by owner, operation UUID and normalized request digest. Stale revisions return 409. Compare the two copies before explicitly reopening changes over the current revision.

Archive, delete and fast reminder actions require connectivity. Airplane mode supports drafts and cached data after first sign-in. Sync runs on save, resume and while open. No promise of background service. Logout warns and purges the partition, cached attachments, timer and local notifications. An offline logout may leave generic remote notifications registered until account settings are updated.

## 3. Controlled media ingress

Bearer-authorized upload and finalize are one call. A signed PUT would leave ingress enforcement dependent on storage semantics. Go checks length and enforces a maximum during reads even with unknown length. One process slot limits buffer and decoder concurrency. A durable Postgres reservation covers normalized output plus thumbnail before any external write. Owner and global locks serialize quota checks. Pending, ready and trash bytes count. No client keys or permanent bearer links. Random storage IDs and a locked status transition protect finalized bytes. A lost acknowledgement can replay the same file. A failed write keeps a charged pending reservation for cleanup. Private disk exercises the same interface without running an S3 daemon. Hosted R2 still requires a real adapter check.

The picker converts supported stills, including device-decodable HEIC, to JPEG. The backend decodes and re-encodes, stripping EXIF, and creates a JPEG thumbnail. For MOV/MP4 we restrict container, codecs, pixels, duration, input, output, protocols, frame count, runtime and allocations. FFmpeg transcodes to silent H.264 24 fps with metadata removal and creates a poster. Silent clips are a deliberate privacy/compatibility tradeoff. Sound is discarded. Raw picker originals may contain metadata and audio before processing. No claim of forensic metadata elimination. Hosted decoding runs unprivileged with resource limits and a cleared environment. Treat a decoder compromise as a residual service risk. Validate limits and provider access in staging before enabling clips.

## 4. Time and delivery

Enter local civil time in the device zone. The app rejects skipped times and selects the earlier occurrence of a fold. It sends an absolute instant and IANA zone. Travel changes the displayed local time. The instant stays fixed. Profile timezone records the studio preference, independent of the device editor. Past reminders become overdue. Push starts only for open tasks within the prior day. Snooze adds one hour to the later of now and the current due time. A suggestion already scheduled for the current stage stays suppressed after completion or cancellation.

The private worker persists attempt state per task revision and device. A short FOR UPDATE SKIP LOCKED claim spans the bounded external call. Transaction end or disconnect releases the claim. Concurrent edits serialize with sending. A committed edit removes prior generations. An already dispatched message cannot be recalled. Ambiguous response or crash after send can duplicate a generic notification. Receipt success means provider acceptance, never proof of viewing. Retry delays increase with jitter. Today remains authoritative even on total delivery failure.

The timer is local, with monotonic updates while visible and wall-clock reconciliation on resume. Clock changes across restarts can affect elapsed time. Counts backwards clamp at zero. OS scheduling can be delayed. The timer is unsuitable as a safety alarm.

## 5. Privacy and future boundary

No analytics SDK. Optional activity measurement requires both the server switch and per-account consent. Service and backlog counts operate independently. Weather is manual, ephemeral and visually attributed. No automatic geocoder, GPS permission, drying prediction or safety conclusion. Suggestions depend on stage age, technique and covering. A scheduled check suppresses another suggestion while open.

Export uses the same owner-bound pages and a versioned JSON document, with individual full-resolution downloads through the authenticated app. Account deletion marks the account unavailable and removes device bindings immediately. Cleanup removes both object variants, identity and database records. A failed step remains retryable. See the runbook for retention.

Member publication requires explicit selection and a separately reviewed snapshot. There is no public visibility toggle on private records.


## 6. Review changes

API 1.1 uses X-Clayday-id, X-Clayday-target, X-Clayday-thumb and X-Clayday-after headers to keep identifiers out of normal access URLs. Disable header capture as well. Rebuild clients together. Migration 002 keeps owner-scoped retired record and attachment UUIDs until account deletion, preventing stale retries from silently targeting replacements. New accepted objects include separate SHA-256 digests checked before serving either variant. Older objects require an operator inventory. Downloads charge a conservative byte budget even on failed or partial reads. No presigned URL is issued.

Each new queued file depends on one operation UUID. Legacy queues infer the closest preceding change for that target. Files already acknowledged by the server can be retried safely with the same ID and bytes. A failed connection before job execution also backs off, with manual refresh or foreground resume available. Android pending picker results require a persisted account and draft binding. Local and staging native identifiers are distinct. No automatic migration of device-only data between installations.

## Phase 2 · independent member publications

A journal entry never becomes a post. A submission carries allowlisted strings, a private root ID and revision when applicable, up to six ordered event references and only the selected attachment IDs. Text can be edited independently. The server verifies the source tree and immutable attachments under the same account lock as private changes. Only the selected strings survive on the publication. The first attachment or explicit cover is shown in discovery. Other media retain their step ordinal. A standalone upload uses the existing bounded decoder with no record target. It is ineligible for journal reads. Private and social drafts have separate SQLite keys and picker bindings.

Each public attachment receives a fresh logical UUID. A composite foreign key pins the already normalized object and poster. This avoids a second object write, a copy queue and an interval where a copy could be exposed before finalization. Both normalized hashes are mandatory. Read authorization uses the publication path independently of any record. Removing a private source retires its ID and detaches pinned bytes from the journal. Last release of a detached object queues deletion. Profile avatar replacement releases its old pin. Hidden, withdrawn and pending copies remain charged until deletion. This tradeoff preserves author exports and appeals. Actual copies sent to other apps cannot be recalled.

One table holds three bounded publication types with common lifetime and review rules. Profile handles are permanent and lowercase. A 90-day digest hold after account deletion deters immediate reuse. It is pseudonymous and susceptible to dictionary lookup. There are no profile redirects, public links, engagement notifications, tracking SDKs or personalized ranking. Browse without a profile, accept version 1 before contributing, wait for profile approval before interaction. Deactivation withdraws the profile and removes incoming follows. Reactivation requires review and can make previously approved work visible again. Blocking removes bilateral edges and suppresses comments across the boundary. Unblocking never refollows, though previously approved comments can reappear. Editing or withdrawing a post clears its thread, likes and bookmarks so old interactions cannot endorse a replacement. Media stay fixed on edit. Use a new submission to change them.

A short PostgreSQL advisory lock (403) orders social mutations, review and account withdrawal before account locks. No object operations take place under it. Queries use a unique increasing moderation position for keyset pagination. A restored or newly approved revision sorts as new. Pages are live views, so restart pagination after changes. Public content is online only. All UGC enters manual review. A durable owner/op digest makes submission replay safe. There is no asynchronous publication step that can republish after deletion. Local upload retries are explicit. Resolving a report records a decision and drops the category. Support must check revision numbers because a reported version may have changed or been removed. The service does not preserve UGC as separate evidence.

## Independent review · schema 004

A resolved or expired report needs no second content archive. An unresolved report must survive removal of its target, including thread removal by another maker. Keep the public target and maker IDs, revision and reason in the restricted inbox. Release the target FK on removal and keep the existing expiry and reporter-account cascade. A removed case has no preview. Separate poster and main hashes must both verify in the CLI. Actual inspection is the reviewer's responsibility.

Keep account cancellation available before admission. The admission lock serializes cancellation with the first studio request. A login-only cancellation creates a deleting row within the transaction so the same retryable identity worker handles it. It grants no journal access. A verified, recently authenticated owner is still required to delete an active studio. Member reads expire on the device without polling. Dedicated management and safety budgets protect withdrawal and reporting from normal browsing and interaction exhaustion.

## Phase 3 · schema 005

Keep the existing bounded catalog and outbox. A workflow is another record. An application is an optional operation on one existing piece, with both revisions, a positive list of empty fields and up to three independently confirmed absolute checks. Creating a new piece first preserves quick capture. No hidden stage or media writes. Manual entries and repeated stage changes retain their original semantics. A plan conflict must not trigger the session's revoked-identity handler.

A subscription row doubles as the coalescing work queue. The customer UUID is server-generated and separate from login, social and journal identifiers. Only the worker can write a verified period. The current server clock and subscription evidence constrain every paid write. History runs over the local account catalog, with no claim of client-side DRM. A separate image route reads only selected private posters. No publication or pin is created. A verified active, grace or nonrenewing period must still be current, less than 24 hours since the last check, in scope and free of holds. Expiration preserves the free core and saved workflow maintenance. Sales and increased storage remain closed.

Separate sales, entitlement maintenance, feature availability, storage policy and first-party measurement. No product SDK for analytics. A narrow best-effort post-commit write allows us to measure distinct activity days without identifying a piece, reading a journal for research or affecting journal commits. An experiment revisit means a second day of experiment work. It cannot establish a return to the very same experiment.
