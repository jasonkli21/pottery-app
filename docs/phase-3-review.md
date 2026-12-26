# Independent Phase 3 audit · 2026-12-26

Reviewed the implementation at `7a47c402099d57735624039a4f31216890ac20fe` and tested the repairs in the same changeset as this report. The [final review](final-review.md) records findings, [P3-00 through P3-09](final-review.md#phase-3-audit), regression evidence, tool versions and release decisions. This closes the local review assignment. Store, device, image and hosted evidence are outstanding.

## API 1.3 authority map

| Actor | Interface and decision |
|---|---|
| Active owner | GET /v1/me returns evidence and effective limit. GET /v1/plan exports plan and activity days. POST /v1/plan handles revisioned consent, identification and refresh. Only the local fixture accepts simulation commands. |
| Journal owner | POST /v1/change creates or applies workflows against owner revisions. GET /v1/records and GET /v1/export include saved workflows. POST /v1/story returns a private JPEG. Existing media and member staging check the same account limit. Community gains no plan privileges. |
| Provider | POST /provider/revenuecat uses its own credential. A hint can schedule a refresh or quarantine a customer. It cannot identify a new owner or grant access. |
| Internal worker | POST /tick claims one due lookup after ordinary work. Only a current generation and lease can commit evidence from a verified customer and product. A failed lookup leaves the previous period subject to its original expiry and freshness cutoff. |
| Reporting operator | Run scripts/report.sql with clayday_report for service_health and studio_report. The offline moderator has no billing or measurement access. |
| Deleting owner and restricted operator | DELETE /v1/me withdraws access and queues nonlocal customer cleanup. Deleting a studio does not cancel store renewal. Support must direct the owner to store management and verify the original login privately when identities conflict. Never merge accounts or grant access from a receipt sent to support. |

Schema 005 remains current. [Reapply the corrected grants](ops-runbook.md#phase-3-operating-procedure) on existing restricted-role installations. Keep hosted billing and increased storage closed. Follow the [ordered external gates](release-checklist.md#owner-gates-in-order).
