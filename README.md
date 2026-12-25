# Clayday

Private pottery journal for independent makers. Today holds studio checks. Studio tracks pieces from first form through corrections, repeated firings and failures. Journal keeps reusable materials, experiments and comparisons. Community is optional. Only signed-in, admitted members can see approved submissions. Studio edits never publish automatically. No live payments or automatic readiness assessments.

**Local development only until release gates pass.** Start with the [Phase 3 status and acceptance gates](docs/phase-3-status.md), then the [independent Phase 2 review](docs/phase-2-review.md) and [implementation ledger](docs/phase-2-status.md). Read [independent review and release gates](docs/phase-1-review.md), [original status and evidence](docs/phase-1-status.md), [decisions](docs/decisions.md), [security](docs/security.md) and [operations](docs/ops-runbook.md).

## Run without a provider account

Use macOS or Linux, Go 1.27.5, Node 24.24, pnpm 11.25, GNU/BSD Make, Docker Compose v2, PostgreSQL 16 client and server tools on PATH, FFmpeg with libx264 and ffprobe, curl and openssl. Run as a non-root user. Use an updated FFmpeg build. On macOS with Homebrew PostgreSQL add its bin directory to PATH. Install matching native tooling for the platform you run, including Xcode with an installed simulator and CocoaPods or Android Studio with a configured SDK, JDK and emulator.

```sh
make bootstrap
make db
make migrate
make dev
```

Another terminal can run `make seed` to add one synthetic practice bowl to Alice. Skip seed for the empty state. The local API uses only Alice and Bob. Example health check and authenticated request are `curl -f http://127.0.0.1:8080/health` and `curl -f -H 'Authorization: Bearer alice' http://127.0.0.1:8080/v1/records`. Worker listens on 8081 and receives local ticks every 30 seconds. DB listens on 127.0.0.1 port 55439. Objects live under ignored .local/objects. Stop with Ctrl+C and `docker compose -f infra/compose.yaml stop`. The DB volume persists.

Run `make migrate` on existing local v1 through v4 databases before restarting both processes. Schema 005 and the regenerated mobile client go together. API 1.1 moves media and cursor parameters into X-Clayday headers. Old clients must be rebuilt. Local builds use studio.clayday.app.local and beta builds studio.clayday.app.staging. Changing app identifiers creates separate app storage. Sync or export unsent work in the original build first.

Build the development client once per platform and after native dependency changes. In apps/mobile run one of

```sh
EXPO_PUBLIC_LOCAL=yes EXPO_PUBLIC_API=http://127.0.0.1:8080 pnpm exec expo run:ios --no-bundler
EXPO_PUBLIC_LOCAL=yes EXPO_PUBLIC_API=http://10.0.2.2:8080 pnpm exec expo run:android --no-bundler
```

Then run `make mobile` at the root for iOS or `make mobile HOST=10.0.2.2` for Android. For USB Android use `adb reverse tcp:8080 tcp:8080` and localhost. A physical iPhone should use an approved HTTPS staging build. Keep the local verifier loopback-only. Never expose the development server through a tunnel to other users. Expo Go is insufficient for push validation.

| Mode | Identity, data and integrations |
|---|---|
| Local | Development build with EXPO_PUBLIC_LOCAL=yes. Local Postgres, private disk, deterministic weather and fake server push. Local timer alerts use the OS. |
| Staging | Separate native beta build with EXPO_PUBLIC_ENV=staging, EXPO_PUBLIC_LOCAL=no, HTTPS EXPO_PUBLIC_API, public EXPO_PUBLIC_FIREBASE_KEY, EXPO_PUBLIC_FIREBASE_PROJECT ending in -staging, EXPO_PUBLIC_FIREBASE_APP, EAS EXPO_PUBLIC_PROJECT_ID HTTPS EXPO_PUBLIC_POLICY root and verified EXPO_PUBLIC_SUPPORT email. Firebase Auth email/password, Neon, R2. Set GOOGLE_SERVICES_JSON to an Android configuration file supplied at build time. Configure push credentials in EAS. |
| Production | Separate project, credentials, builds, data and review. No production deployment workflow is enabled. |

Use a clean checkout for hosted builds so local native networking settings cannot persist. No API secrets or database URLs belong in Expo. See [operator configuration](docs/ops-runbook.md).

## Verify

- `make generate` emits OpenAPI and the TypeScript operations and DTOs used by the client. Change api/schema.mjs, regenerate, update Go and run the journey.
- `make test` starts a disposable socket-only PostgreSQL cluster, migrates, runs Go with race detection, drives HTTP and React tests, restores a dump and runs the mobile tests. No Docker needed. Never point tests at a shared database.
- `make smoke` checks the two built executables against a second disposable cluster. Reserve loopback ports 55438, 58080 and 58081.
- `make verify` includes test, generation, drift check, TypeScript, ESLint, vet, formatting and shell checks. `make scan` adds govulncheck, pnpm audit and Gitleaks 8.30 on PATH. Use a regular Node executable capable of loading native ESLint resolver modules.
- In apps/mobile run `EXPO_PUBLIC_API=https://staging.invalid pnpm exec expo export --platform all` to verify both JS bundles. This does not sign, submit or publish a build.

## Try the maker community locally

Run the local migration and restart both binaries. In a synthetic journal, go to Community → My work, accept the guidelines and create a profile. Alternatively, run `scripts/local community-seed` to submit a synthetic Alice profile. Follow the [review instructions](docs/ops-runbook.md#member-community) to approve it, repeat the seed for the demo bowl and review that post. Sign in as Bob to browse. The seed never takes a snapshot of an existing journal. A real piece or experiment starts in its detail view under Share process. Review is a separate command with no network listener. Keep review files outside this repository.

API 1.2 adds five authenticated community routes. Use version 005 of the database, update grants and restart worker and API together. Hosted switches remain off. See the [release checklist](docs/release-checklist.md) and [unconfigured support template](support/index.html). No credential, admission approval or public address is bundled.

## Private studio tools · API 1.3

Rebuild both development clients after installing the locked native SDK. Run `scripts/native-check` to export both bundles and generate temporary native projects with synthetic staging settings. No store account needed. Database operators must create the restricted report group before applying [grants](infra/grants.sql). See [operations](docs/ops-runbook.md).

For a synthetic local session only, after local migration, run `PRO=on RECONCILE=on SALES=on METRICS=on PRO_STORAGE=on make dev`. All five switches default off. In Settings → Studio plan & privacy, choose Simulate purchase, wait for a worker tick, then Check status. Try Journal → Workflow, open a piece to apply it or make a still story, then compare recorded outcomes in History. Cancel keeps the current period. Refund ends the fixture at the next verification. A paused sale switch leaves restore and verification available. These controls never contact a store. No production purchases or hosted storage increases are supported.
