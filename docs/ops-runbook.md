# Operating a closed beta

**No resources created.** These are future owner-controlled operations. No provider allowance is assumed. Review spend, retention, residency, identity permissions and current provider terms before doing any of this. Use synthetic accounts until the gates pass.

## Provision a separate staging environment

1. Use an isolated GCP/Firebase project ending in -staging. Enable required APIs only after approval. Create a regional Artifact Registry repository, Cloud Run API/worker identities named clayday-api and clayday-worker and a clayday-scheduler identity. Use short-lived operator credentials or workload identity federation scoped to a protected repository/environment. No exported service keys. Protect push, registry and deployment permissions separately. Install budget and anomaly alerts first. Set alerts at 50, 80 and 100 percent of an approved budget. Alerts do not stop billing.
2. Create an independent Neon project or isolated branch with PostgreSQL 16. Give a direct migration account ownership of a dedicated database. Create non-owner, non-superuser login roles clayday_api, clayday_worker and clayday_moderator with separate strong credentials. Create clayday_report as a NOLOGIN group with no inherited rights. Run migrations 001, 002, 003, 004 and 005 in order once with psql and ON_ERROR_STOP, then infra/grants.sql as the owner. Use a protected PGSERVICEFILE with verify-full and direct host for the operator. Check schema_version before running. Never put a direct URL or privileged credential in the containers.
3. Use runtime URLs of the form `postgresql://ROLE:ENCODED_PASSWORD@ENDPOINT-pooler.REGION.neon.tech/DATABASE?sslmode=verify-full`. Set GOOGLE_CLOUD_PROJECT and FIREBASE_PROJECT to the same project. Runtime roles must match clayday_api or clayday_worker respectively. Staging requires the -staging suffix and production rejects it. Startup rejects an emulator, extra options and non-pooled remote hosts. The [Neon pool](https://neon.com/docs/connect/connection-pooling) uses transaction boundaries. Five connections per process, two API instances and one worker imply a nominal 15 client connections. Allow extra headroom for revisions and temporary scaling. Minimum instances zero. Cold starts and database wake-up can cause transient errors. SDK retries and the mobile outbox cannot guarantee continuous availability. Five-minute ticks may prevent database suspension. Adjust cadence to budget and disclose resulting delays.
4. Enable email/password auth, password policy, email enumeration protection, verified sender and approved reset/verification domains. Configure signup abuse quotas. Grant API only the Firebase permissions required for [revoked token checks](https://firebase.google.com/docs/auth/admin/manage-sessions), including firebaseauth.users.get. Worker requires firebaseauth.users.delete. Validate least privilege in staging. Insert a single lowercase verified email using a bound operator variable into invite. Remove unclaimed invitations when rescinded. Activation consumes the invite under a global lock. Creating a Firebase identity alone grants no journal access. Review and clean abandoned unactivated identities under an approved policy.
5. Create a private R2 Standard bucket per environment. Disable public URLs, public domains, client CORS and unnecessary history. Use scoped object credentials, no account-wide administrative token. See [S3 compatibility](https://developers.cloudflare.com/r2/api/s3/api/). Enable no automatic expiry on accepted objects. Configure an inventory check with separate operator access. Reconcile object UUID and UUID.jpg with asset rows and actual sizes. Investigate missing variants, unlinked keys and overage. Quarantine discrepancies for manual review before deleting anything.
6. Create Secret Manager versions for db-api, db-worker, r2-account, r2-bucket, r2-api-access, r2-api-secret, r2-worker-access, r2-worker-secret and expo-token. Grant each service access only to its own DB secret and its role-specific storage credentials plus shared bucket/account names, plus expo-token only for the worker. The template assumes equal numeric version labels. Adjust explicit mappings if rotations diverge. Use an Expo project with enhanced push security, APNs and FCM credentials. Validate [tickets and receipts](https://docs.expo.dev/push-notifications/sending-notifications/). If weather is approved, add a server-only Weather API restricted key through a separate WEATHER_KEY secret, set a provider quota and review [Weather policies](https://developers.google.com/maps/documentation/weather/policies), including attribution and applicable regional terms. Keep disabled pending approval.
7. Build services/backend/Dockerfile with services/backend as context. Use the Alpine 3.25 runtime with distribution FFmpeg, prlimit and CA roots. Verify the supported branch and available security updates, run the constrained clip test from the CI workflow, and scan the final image and decoder libraries. Never waive an image failure. Sign and push only after approval. Record the exact Artifact Registry digest, source revision, migrations and secret versions. A protected operator runs infra/stage with STAGING_PROJECT, matching APPROVED_STAGING, REGION, IMAGE including @sha256 digest and SECRET_VERSION. Review the script before use. It deploys both services with admission, uploads, video and weather off. It installs a [Scheduler OIDC invocation](https://docs.cloud.google.com/run/docs/triggering/using-scheduler) targeting /tick with the bare worker URL as audience. Require same-project internal ingress, IAM invoker check enabled and only the scheduler invoker binding. Verify Scheduler service agent permissions. Direct unauthenticated and unrelated authenticated invocations must fail. No worker URL in the app.
8. Confirm only the API is publicly invokable. Before the first request exclude request headers and URLs from Cloud Run log storage and any downstream sinks. Disable verbose HTTP/SQL traces. Use request IDs, response status, delivery state and aggregate backlog only. Check log samples for leakage. Use GET /health for process liveness and an authenticated GET /v1/me for DB/identity readiness. Rehearse rollback, then enable each switch independently on the API revision with approval. Preserve all other revision settings. Never enable local mode in hosting.

## Limits, alarms and incidents

| Resource | Initial ceiling or behavior |
|---|---|
| Activation | 50 accounts including disabled and deleting accounts. ADMISSION=off blocks new accounts. |
| Catalog | 100 records per page. At 998 records creation and new stage history stop. JSON request 16 KiB, body 10,000 encoded bytes, individual values 2,048 bytes. |
| Requests | 35/s per instance, burst 70. Per account per UTC day the private 4,000 envelope splits into 3,800 ordinary (last 20 reserved for GET /v1/me), 120 combined GET /v1/export and GET /v1/plan, 60 plan commands and 20 separate opt-out attempts. Other sublimits include 300 changes, 60 task writes, 15 device registrations and 40 plan refresh/identity or simulation actions. Account deletion bypasses the daily request counter. |
| Storage | 100 MB per owner, 8 GB global decimal, 500 assets per owner and 12 per target. Trash and reservations count. UPLOAD=off pauses ingestion. CLIPS=off pauses video. Existing downloads and deletions remain available. |
| Media | 60 accepted ingress attempts per account per UTC day, 1,000 global, 20 reservations per account. JPEG 5 MB and 12 MP. MP4/MOV 25 MB, 30 seconds, H.264 or HEVC, at most 1920 on either axis and 2,073,600 pixels. Thumbnail reservation 300 kB. 15-minute pending expiry. One decode at a time per instance. 25-second clip timeout. |
| Downloads | 300,000 decimal kB per owner and 5,000,000 global per UTC day. Charge before reads, including failures and ranges, using the smaller of combined stored size and format ceiling, rounded up. Check downloadKB and owner suffix :downloadKB. JSON export has a separate page limit. |
| Weather | WEATHER=off by default in hosted template. Ten calls per user and 300 global per UTC day. No storage of readings. |
| Worker | Five devices per account. One tick attempts one identity cleanup, generation of up to 50 deliveries, six sends or receipt polls and ten asset cleanups. Account removal follows the last asset cleanup on a later tick. Unsent reminders expire 24 hours after due time. First receipt after 15 minutes. Four attempts per send or poll stage. Failed deletes retry after ten minutes. |

Track provider usage and physical bytes independently. Include network ingress and egress, object operations, logging, DB compute/storage, container builds, identity lookups, secrets, scheduler, email and EAS. No application setting is a guarantee against external billing. Set alarms for 5xx above 2% over 10 minutes, sustained 429 or 507, missed two ticks, any final delivery failures, cleanup overdue 30 minutes, oldest waiting delivery older than 15 minutes, account deletion beyond 24 hours and 75% byte/call utilization. Inspect counts without identifiers:

```sql
select status,count(*),sum(bytes),min(cleanup) from asset group by status;
select state,count(*),min(wake) from delivery group by state;
select count(*) from account where state='deleting';
select bucket,sum(n) from counter where bucket in ('weather','ingress','downloadKB') and period=(now() at time zone 'UTC')::date group by bucket;
```

On outage, pause affected switches, keep reads/export/account deletion available where safe and reduce scheduler concurrency. For suspected disclosure isolate ingress, revoke affected sessions, disable compromised accounts, rotate secrets, preserve minimal audit evidence and follow the owner's incident process. Do not replay ambiguous sends by hand. Escalate stuck deletes with the request ID, verify identity removal and object absence before closing. Never request a password, token, media file or database dump in a support message.

## Backup, restore and rollback

Proposed RPO 24 hours and RTO 8 hours for DB records only. No schedule or recovery promise exists yet. Use a protected independent destination with access logging and deletion after 30 days, separate from the runtime project. Store the age identity offline. Run as an approved read-only backup operator from a private machine using an isolated PGSERVICEFILE entry with verified TLS. The following Bash procedure requires age and PostgreSQL 16 tools.

```bash
set -euo pipefail
umask 077
out="$PROTECTED_DEST/clayday-$(date -u +%Y%m%dT%H%M%SZ).dump.age"
pg_dump --dbname='service=clayday_backup' --format=custom --no-owner --no-acl |
  age -r "$AGE_RECIPIENT" > "$out.partial"
mv "$out.partial" "$out"
shasum -a 256 "$out" > "$out.sha256"
```

For a drill, use a fresh isolated encrypted machine, no app services or network integrations. Destroy the disposable machine after verification. Restore only to the new socket and never connect a restored worker to live providers.

```bash
set -euo pipefail
unset PGHOSTADDR PGSERVICE PGSERVICEFILE PGPORT PGOPTIONS PGDATABASE PGUSER PGHOST PGPASSWORD PGPASSFILE
shasum -a 256 -c "$out.sha256"
tmp=$(mktemp -d /tmp/clayrestore.XXXXXXXX)
initdb -D "$tmp/db" -U postgres -A trust
pg_ctl -D "$tmp/db" -l "$tmp/log" -o "-k $tmp -h ''" start
export PGHOST="$tmp" PGUSER=postgres
createdb review
psql -Xv ON_ERROR_STOP=1 review -c 'create role clayday_api nologin; create role clayday_worker nologin; create role clayday_report nologin; create role clayday_moderator nologin'
age -d -i "$AGE_IDENTITY" "$out" | pg_restore -e --no-owner --no-acl -d review
psql -Xv ON_ERROR_STOP=1 review -f infra/grants.sql
test "$(psql -XAt review -c "select not has_function_privilege('clayday_api','decide(uuid,uuid,int,text,text)','execute') and not has_table_privilege('clayday_moderator','record','select')")" = t
psql -Xv ON_ERROR_STOP=1 review -c 'table schema_version' -c 'select kind,count(*) from record group by kind' -c 'select count(*) from asset'
pg_ctl -D "$tmp/db" stop
```

Restoration without ACLs can expose privileged functions to PUBLIC. Keep the target isolated until the matching grants and role tests pass. Restore production ownership only to a dedicated non-runtime migration role. Compare counts and FK integrity, verify material and stage history with synthetic fixtures and reconcile private media inventory. A logical dump contains no media bytes. Missing or deleted objects cannot be recovered without separately approved encrypted copies. Honor post-backup deletion requests before any recovery goes live. Reconcile Firebase identities separately. Suppress restored reminders and device tokens until reviewed.

Use additive changes and a compatible previous revision. Take and verify a backup before migration. With writers stopped, check schema_version first. On a fresh database only, run `psql 'service=clayday_migration' -Xv ON_ERROR_STOP=1 -f services/backend/migrations/001.sql`. From v1 run `psql 'service=clayday_migration' -Xv ON_ERROR_STOP=1 -f services/backend/migrations/002.sql -f services/backend/migrations/003.sql -f services/backend/migrations/004.sql -f services/backend/migrations/005.sql -f infra/grants.sql`. From v2 apply 003 through 005. From v3 apply 004 and 005. From v4 apply only 005. Finish with infra/grants.sql in every case. Require exactly versions 1 through 5. Reapply grants alone if interrupted after schema commit. Inventory any older ready rows lacking hashes against a trusted source before opening traffic. Prior hard-deleted IDs cannot be reconstructed. API 1.1 requires matching clients with header parameters. Do not mix v1.0 writers or route new clients to old revisions. If no compatible hardened revision exists, isolate traffic and fix forward. Smoke test synthetic data before traffic. To roll back, pause Scheduler, switch each service's traffic to the previously verified immutable revision with its compatible secret versions, run checks and resume Scheduler. Never automatically reverse DDL or replay an old dump over a live database.

## Build and acceptance

Configure separate native identifiers and EAS projects for environments. Set verified support contact and privacy policy, private iOS test enrollment, Apple credentials and Android signing before internal distribution. Verify push entitlements, platform privacy disclosures, permission strings, backup rules, decoder versions and build logs. Use internal distribution only. No public release or enrollment was performed. Run the [release checklist](release-checklist.md) and retain redacted evidence.

## Member community

Stop both writers before migrating. Starting at v2, create the separate non-owner clayday_moderator login and clayday_report NOLOGIN group, take a verified backup, then run the following through the direct migration service.

```sh
psql 'service=clayday_migration' -Xv ON_ERROR_STOP=1 -f services/backend/migrations/003.sql -f services/backend/migrations/004.sql -f services/backend/migrations/005.sql -f infra/grants.sql -c 'select max(version) from schema_version'
```

Require 5. All three binaries check the full version chain at startup. Keep schema ownership outside all three runtime roles. Confirm no inherited grants and no public function execution on decide, take_preview, preview_pair or prune_reviews. Keep public schema CREATE restricted. Test on a disposable clone first. Old binaries are unsafe once pins exist because they do not detach them on account removal. Roll back by closing switches and forward-fixing a compatible revision. No automatic downgrade. Use `bash -n infra/stage` and inspect its flags offline. Executing that script deploys services and requires separate authorization.

| Server switch | Scope |
|---|---|
| ADMISSION=off | No new seats. Use on for verified invites after approval. Only verified plus APPROVE_SIGNUP=bounded-50 opens verified admission, still capped at 50 accounts and five new seats per UTC day. Configure Firebase signup protections first. |
| COMMUNITY=on | Browse reviewed eligible content. Off preserves personal management, export, reports, blocks and withdrawal. |
| SOCIAL_WRITE=on | Enable terms and participation. |
| PUBLISH=on and MODERATION=on | Both plus the preceding two switches required for submissions, edits and staging. Disable PUBLISH immediately on a moderation gap. |
| SOCIAL_CLIPS=on | Permit clip selection and member playback. New staged clips also need UPLOAD=on and CLIPS=on. Author file export remains available. |
| FILTER_WORDS | Optional comma-separated additional prohibited substrings. Use a protected configuration file if values contain separators. |
| WEATHER, UPLOAD, CLIPS | Existing private gates. Hosted template starts all launch flags off. |

No flags change access to the private worker. Replace all serving revisions when closing a switch and check stale clients against each revision. For an active incident isolate ingress immediately. Review Firebase quotas, account churn, IP throttling at a trusted perimeter, private bucket policy, anonymous invoker settings and request logs before allowing traffic. No forwarded address is trusted for app quotas.

### Human review

Local only, with the developer database running, use a new protected directory each time. Use an encrypted temporary volume on an operator machine. Do not commit, synchronize or paste output.

```sh
umask 077
export REVIEW_DIR="$(mktemp -d /tmp/clayreview.XXXXXXXX)"
printf '%s\n' '{"action":"queue","page":0}' | scripts/local review
```

Open queue.json locally as plain text. Reports precede pending submissions. Removed targets retain the reported revision, public references and category without text or files. Never infer a violation from a report alone. Look up the maker separately if still present. Check pages of 12, then return to page zero after decisions. Look up one known subject with a queue command containing its id. For each listed media ID request a file in a new directory. Examples below show the **stdin format**. Use a private editor and pipe input from a mode 600 file. Never put real identifiers in command history. Generate a fresh UUID per decision and reuse the same command after an ambiguous response.

```json
{"action":"file","id":"MEDIA_UUID"}
{"action":"approve","id":"PUBLICATION_UUID","rev":1,"op":"OPERATION_UUID","reason":"reviewed"}
```

Send one object per invocation. Review poster.jpg and either preview.jpg or preview.mp4 offline with a patched viewer. Watch all frames. Check text, imagery, background details, privacy, rights, age concerns, harmful content and spam. Never approve on missing or failed media, an unreadable language or uncertain consent. Review every change. Permanently remove temporary files after the decision, including any viewer caches. Review access is capped at 250 preview calls per UTC day. The tool exits on unsafe output permissions, existing files, missing or corrupt data or stale revisions.

Use hide to reject pending or remove live content from view. Restore only after full re-review of a hidden item. Use suspend or reinstate against the current profile ID and revision, never the journal. Resolve a report using its report ID and reported revision after acting or deciding to dismiss it. A changed version requires fresh review. A report stores the reason category and revision, no private attachment. A withdrawal cannot be restored by the operator. For appeals obtain the current version and an independent decision. Use short lowercase reason codes with underscores. Audit stores DB session identity, action, target UUID, revision, previous state, time and reason. No direct audit writes by runtime logins. Expiry runs in bounded batches at worker ticks.

For hosted operation use the same built executable, ROLE=review, MODE and REVIEW_ENV equal to staging or production, APPROVED_REVIEW_HOST matching the verified pooled Neon hostname, MODERATION=on and only the dedicated moderator DATABASE_URL. Approval and restoration additionally need the three matching community/write/publish gates. The binary does not listen for HTTP. Provide separate read-only R2_ACCOUNT, R2_BUCKET, R2_ACCESS and R2_SECRET through a protected operator launcher only for file requests. Bind operator invocations to individual IAM identities with protected audit trails. Never hand bucket secrets to a human reviewer. The shared DB login alone cannot attribute decisions to a specific person. Require isolated launcher and file handling tests before enablement. Do not use local mode or a service-account key. No hosted review runtime has been provisioned.

Owner must appoint a trained adult reviewer and backup. Check at least daily, aim for decisions in 24 hours, escalate imminent danger and suspected exploitation immediately under an approved reporting procedure. Never redistribute suspected illegal material. Pause on missing coverage, 50 pending, oldest over 24 hours, more than ten new reports in an hour, or abuse trends. The server refuses new submissions at 100 pending, oldest pending over 48 hours or 100 unresolved reports. Reports age out after 30 days, audit and pseudonymous handle holds after 90 days. Confirm retention and legal processes before use.

### Capacity and recovery

Per owner/day allow five profile and five post submissions including edits, three pending posts at once, 30 comments, 100 changes each for likes, saves and follows, 10 reports, 300 browse pages and 700 ordinary change attempts. Reserve 1,200 separate safety attempts, 200 management pages and 180 community export pages per account per UTC day. The other 1,420 of 3,000 JSON attempts cover ordinary changes, queries and malformed bodies. Ordinary browsing and binary work share a further 1,000 per owner. New login-only cancellations have a separate 20/day global limit. They occupy a deleting row until worker completion and can temporarily constrain admission. Escalate cancellations to verified support during an outage. Limit 100 comments per thread, 1,000 publications and 1,000 non-block edges per account. Shared daily ceilings include 3,000 ordinary changes, 6,000 browse requests, 500 reports and 50,000 ordinary browse and binary requests. Staging has sublimits of 20 attempts and 10 new reservations per account and 300 attempts globally per day within shared ingress limits. Storage includes all reservations, staged uploads and trash. Standalone staged assets including pinned uploads have a 40 MB owner sublimit. Staged files expire after 24 hours if unused. Pinned journal media count once and continue to count if detached. With 50 seats, the 100 MB account cap yields at most 5 GB of tracked objects within 8 GB. No allowance for provider overhead, backups or untracked variants is assumed. Inventory both variants and compare bytes and hashes to DB under restricted operator access. Never broadly expire or delete assets based only on null target. Track pending inventory and stalled deletes separately.

Member delivery charges at most 100 MB per viewer and 1 GB globally, plus 5,000 reads per day inside the private delivery caps. Each progress card reserves 5 MB of delivery even for small originals. A 12-card page costs at most 12 poster reads and 3.6 MB charged. Fifty people opening four full pages daily would consume up to 2,400 reads and 720 MB before detail views. Full videos can exhaust the remainder quickly. Review previews have their own limit of 250 pairs or up to 6.325 GB per day and 500 logical object reads. Keep clips closed until measured. Measure cold and warm p95 at ten concurrent reads, target warm under 750 ms and cold under 5 s. Test 1 Mbps connections, full 12-card pages, memory across 20 pages, storage and egress alarms at 75%, and no background video loading. These are targets, not billing guarantees.

```sql
select state,kind,count(*),min(changed) from publication group by state,kind;
select count(*),min(filed),count(*) filter(where filed>now()-interval '1 hour') from complaint;
select staged,status,count(*),sum(bytes),min(cleanup) from asset group by staged,status;
select count(*) from pin f join asset a on (a.owner,a.id)=(f.owner,f.source)
 where a.status<>'ready' or a.content_hash is null or a.poster_hash is null or a.cleanup is not null;
select bucket,n from counter where period=current_date and bucket in ('communityAttempts','social','browse','reports','socialKB','socialReads','reviewReads','signup');
```

Expect zero invalid pins. In an isolated restore keep API, worker, review and scheduler disconnected. Reconcile all later account deletions, unpublishes, source removals, suspensions, blocks, reports, review decisions and identity changes against an independent protected history. Rebuild the physical inventory before attempting any cleanup. A dump cannot restore missing object bytes. If history is incomplete, keep community closed and require fresh consent and review. Never automatically send restored deliveries. Rehearse encrypted backup, credential rotation, notification reset and deletion replay before admitting anyone.

## Phase 3 operating procedure

Start with the [release gates](release-checklist.md). Nothing here authorizes deployment. Before opening traffic, verify an isolated backup, stop API writers and scheduler, close ingress and review access, and create the non-login group once. For a verified schema 004 installation only, use the protected direct owner service.

```sh
psql 'service=clayday_migration' -Xv ON_ERROR_STOP=1 -c 'create role clayday_report nologin'
psql 'service=clayday_migration' -Xv ON_ERROR_STOP=1 -f services/backend/migrations/005.sql -f infra/grants.sql -c 'table schema_version'
```

For an existing **005** installation, keep writers stopped, verify the same backup and roles, and reapply only the grants before starting the revised binaries. This adds the column privilege needed by the provider backlog check. Never rerun 005.

```sh
psql 'service=clayday_migration' -Xv ON_ERROR_STOP=1 -f infra/grants.sql -c 'table schema_version' \
  -c "select has_column_privilege('clayday_api','provider_cleanup','requested','select') and not has_column_privilege('clayday_api','provider_cleanup','customer','select') and not has_column_privilege('clayday_api','provider_cleanup','scope','select') as expected"
```

Require true and versions 1–5 exactly. For no-ACL restores create all four roles in the isolated target before applying grants. Verify the access assertions in scripts/integration including denial of API grant-column updates and moderator access. The fake purchase table is ungranted in hosted environments. All binaries and clients must move together. Use a forward fix if there is no separately verified compatible revision. Avoid OTA-only upgrades.

| Server variable | Scope when on |
|---|---|
| PRO | Enable verified Pro tools. Turning this off leaves records, manual edits, removal and export available. |
| SALES | Allow explicit initiation with Pro and reconciliation enabled. Hosted also requires webhook ingestion. Production fails startup. |
| RECONCILE | Authenticated identity, restore and refresh plus worker lookups. Keep running through sale pauses. |
| WEBHOOK | API-only authorization secret and restricted provider POST. Independent of worker availability. |
| PRO_STORAGE | Local synthetic 250 MB only. Hosted enablement fails startup. |
| METRICS | Permit opt-in and committed activity sampling. Turn off on both services. Withdrawal and erasure still work. |

All default off. Use infra/stage as the closed template. For an approved isolated sandbox only, map the same RC_STAGING_PROJECT (proj ID), RC_IOS_APP and RC_ANDROID_APP (app IDs), RC_IOS_MONTHLY, RC_IOS_ANNUAL, RC_ANDROID_MONTHLY and RC_ANDROID_ANNUAL (four distinct RevenueCat prod IDs, distinct from store SKUs) to API and worker. Configuration changes invalidate the scope. Do not rename identifiers to bypass an old mapping. Supply RC_READ to worker alone via pinned Secret Manager version, with customer_information:subscriptions:read and project_configuration:products:read. Supply RC_WEBHOOK to API alone, a separate random 32-byte or longer base64url value. Use a dedicated project-specific sandbox webhook configured for POST /provider/revenuecat with Authorization Bearer followed by that secret. Never reuse a dashboard secret across projects. All secrets must stay out of Expo, command lines, logs and evidence.

### Incidents and recovery

1. Disable SALES first, replace every serving revision and verify initiation refusal on fresh and cached clients. Keep RECONCILE, WEBHOOK and ordinary access available unless compromised. During provider failure check retry age, hold count and expiry. No manual grants. Keep restore support available. To rotate the read key, issue a restricted replacement, update worker versions, confirm reconciliation, then revoke the prior key.
2. On webhook compromise disable ingestion, rotate the dashboard and API secret together and reject the old header before reopening. No overlap. With writers and ticks paused, the migration owner can reschedule the bounded queue with `update billing set due=clock_timestamp(),lease=null,failures=0,generation=generation+1 where not hold`. Verify original project and all identities first. Resume the worker and independently compare authoritative state, then reopen ingestion and finally consider sales. Reordered notifications never change a period directly.
3. A transfer, subscriber alias event or multiple distinct customer UUIDs quarantine matched accounts. If scope changed, suspend new transactions and verify the original mapping before reconciliation. Verify both accounts privately via ordinary identity recovery and provider support. Require proof of original sign-in and store ownership in approved secure channels, never passwords or raw receipts by email. Keep the original identified account. Never merge studios. Require owner review of any exceptional transfer and revalidation of both accounts. With access isolated, invalidate both grants before clearing a hold and resyncing, using the restore procedure below. A different original customer remains ineligible. Escalate to provider support or the store for recovery or refund. Do not advertise transfers.
4. After any restore keep all services isolated. Reconcile independently preserved deletion and opt-out history, provider cleanup, moderation decisions, pins, hashes, retired IDs and identity state. Clear device registrations and suppress old deliveries. Invalidate every cached plan before starting services with `update billing set state='pending',valid_until=null,product='',checked=null,generation=generation+1,due=clock_timestamp(),lease=null,failures=0`. Preserve holds. If consent history is uncertain erase optional events and reset consent with a revision bump. With worker-only access to the correct environment reconcile each eligible account. Require fresh receipts of state and no unexplained gaps before traffic. Never use an old snapshot as proof of payment.
5. Deletion disables access immediately. Operations checks provider_cleanup daily, investigates outstanding requests at 24 hours, processes the opaque ID through the correct project's restricted customer deletion workflow and removes that row only after confirmation. Target completion within 30 days, escalate unresolved requests before then and record legal exceptions under restricted retention. No vendor deletion key is in the runtime. Confirm subscription cancellation independently with the store. Maintain the existing encrypted deletion ledger outside the recovery set and expire backups within 30 days. Do not admit accounts while cleanup cannot be staffed.

### Aggregate reporting and costs

An operator with only the report group runs `psql 'service=clayday_reporting' -Xv ON_ERROR_STOP=1 -f scripts/report.sql`. No app or moderation login should inherit that group. Review daily. Escalate any holds, stale evidence, delayed cleanup or growing failures, queue age above 15 minutes, unexpected unknown-event spikes or sustained 429/503. Page before 70% and pause optional work at 85% of each budget. Include daily 1,500 lookups (up to two HTTP requests each), 2,000 hints, 200 stories and 5 GB charged delivery. At a minute per tick only 1,440 single lookups fit a day even without other work. Lower volume before any scheduler change. Monitor deployment limits, cold starts, latency, logs and upstream billing separately.

The following scenarios assume one active person per registered seat, one independent full media backup, existing poster-inclusive accounting and four 12-poster pages per day at 300 kB per poster. The last two exceed current admission. They are arithmetic only.

| Seats / active | Free primary + copy | 250 MB primary + copy | Daily poster reads / charge | Six-hour checks per day |
|---|---|---|---|---|
| 50 / 50 | 5 + 5 GB | 12.5 + 12.5 GB | 2,400 / 0.72 GB | 200 |
| 200 / 200 | 20 + 20 GB | 50 + 50 GB | 9,600 / 2.88 GB | 800 |
| 1,000 / 1,000 | 100 + 100 GB | 250 + 250 GB | 48,000 / 14.4 GB | 4,000 |

At 50 seats, 3 GB of primary headroom remains at free caps. Full Pro allocation exceeds the 8 GB guard even before backup. Do not sell storage. A future change requires guaranteed bounded allocation, additional backup and pending-write headroom, and proved support for normal delivery. Even 200 users exceed the 1 GB and 5,000 reads social sublimits. The single decoder slot per instance, human reviews, serialized social changes, quota locks, 1,000-row catalog and worker throughput are early constraints.

For a monthly worksheet, divide invoiced recurring cost by distinct active accounts under an approved definition. Separately model storage GB-months, two writes per successful upload plus retries, deletes, private/shared/reviewer GETs, backup copies, Go CPU seconds and GiB-seconds, ingress buffering and egress, Neon CU-hours, storage and transfer, logging volume, Firebase verification, push tickets, weather, store commission, RevenueCat and support hours. Use actual invoices and usage for each term. No usage or cost forecast from the synthetic timings. With $50 illustrative fixed spend the three per-seat costs are $1, $0.25 and $0.05. At an illustrative 15% commission, $29.99 × 0.85 / 12 yields about $2.12 a month before other costs. Covering $50 would take 24 annual subscribers before taxes, refunds and support. $3.99 monthly and $29.99 annual are interview hypotheses only.

Recheck [RevenueCat pricing](https://www.revenuecat.com/pricing) at provisioning (confirm tracked revenue threshold and effective rate), [Apple eligibility](https://developer.apple.com/app-store/small-business-program/), [Play fees](https://support.google.com/googleplay/android-developer/answer/112622), [Cloud Run](https://cloud.google.com/run/pricing), [Neon](https://neon.com/pricing) and [R2](https://developers.cloudflare.com/r2/pricing/). Verify regional, account and effective-date terms, including R2 rate changes, against the owner's actual settings. Free allowances and alarms are not spending limits.
