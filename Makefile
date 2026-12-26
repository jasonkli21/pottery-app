.PHONY: bootstrap db migrate dev mobile generate seed test verify scan
bootstrap:
	cd services/backend && go mod download
	cd apps/mobile && pnpm install --frozen-lockfile
db:
	docker compose -f infra/compose.yaml up --wait -d
migrate dev seed:
	scripts/local $@
mobile:
	cd apps/mobile && EXPO_PUBLIC_LOCAL=yes EXPO_PUBLIC_API=http://$(or $(HOST),127.0.0.1):8080 pnpm exec expo start --dev-client
generate:
	node api/schema.mjs
	cd apps/mobile && pnpm generate
test:
	scripts/integration
	cd apps/mobile && pnpm test
# Check against the working copy, including intentional uncommitted contract edits.
.PHONY: check-generated
check-generated:
	@before="$$(shasum -a 256 api/openapi.json apps/mobile/contract.ts)" && \
	  $(MAKE) generate && printf '%s\n' "$$before" | shasum -a 256 -c -
verify: check-generated test
	cd services/backend && go vet ./... && test -z "$$(gofmt -l *.go)"
	cd apps/mobile && pnpm check
	bash -n scripts/local && bash -n scripts/integration && bash -n infra/stage && bash -n scripts/smoke && bash -n scripts/native-check
scan:
	cd services/backend && go run golang.org/x/vuln/cmd/govulncheck@v1.11.0 $(if $(GOVULNDB),-db "$(GOVULNDB)") ./...
	cd apps/mobile && pnpm audit --audit-level high
	gitleaks dir --redact --no-banner .

.PHONY: smoke
smoke:
	scripts/smoke
