# Phase 1 decisions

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

No analytics SDK or optional product events for the first cohort. Use aggregate service and backlog logs and opt-in interviews. Weather is manual, ephemeral and visually attributed. No automatic geocoder, GPS permission, drying prediction or safety conclusion. Suggestions depend on stage age, technique and covering. A scheduled check suppresses another suggestion while open.

Export uses the same owner-bound pages and a versioned JSON document, with individual full-resolution downloads through the authenticated app. Account deletion marks the account unavailable and removes device bindings immediately. Cleanup removes both object variants, identity and database records. A failed step remains retryable. See the runbook for retention.

Any future publication would require an explicit selection and a separate reviewed sanitized copy. There is no public visibility toggle on private records.


## 6. Review changes

API 1.1 uses X-Clayday-id, X-Clayday-target, X-Clayday-thumb and X-Clayday-after headers to keep identifiers out of normal access URLs. Disable header capture as well. Rebuild clients together. Migration 002 keeps owner-scoped retired record and attachment UUIDs until account deletion, preventing stale retries from silently targeting replacements. New accepted objects include separate SHA-256 digests checked before serving either variant. Older objects require an operator inventory. Downloads charge a conservative byte budget even on failed or partial reads. No presigned URL is issued.

Each new queued file depends on one operation UUID. Legacy queues infer the closest preceding change for that target. Files already acknowledged by the server can be retried safely with the same ID and bytes. A failed connection before job execution also backs off, with manual refresh or foreground resume available. Android pending picker results require a persisted account and draft binding. Local and staging native identifiers are distinct. No automatic migration of device-only data between installations.
