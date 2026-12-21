# Mainnet Launch Checklist

> **Purpose:** A single go/no-go gate for deploying PERO-J to Stellar Mainnet.
> Every item must be signed off by the named owner before launch proceeds.
> Re-run any item marked ⚠️ if its dependency changes after initial sign-off.

---

## How to use this checklist

1. Work through each section in order — later sections depend on earlier ones.
2. Record the sign-off date, the person who verified the item, and (where applicable) the output of the verification command.
3. A section is "green" only when every item in it carries a date and owner.
4. The Go/No-Go call in [Section 10](#10-gono-go-sign-off) may only be made after all nine preceding sections are green.

---

## 1. Multisig admin setup

**Goal:** Admin key is never a single point of failure before contract deployment.

| # | Check | Verification command | Owner | Date |
|---|-------|----------------------|-------|------|
| 1.1 | 3-of-5 multisig policy created and confirmed with all co-signers | `stellar keys show <policy-name>` — confirm threshold = 3, signers = 5 | | |
| 1.2 | Hardware wallets (or equivalent HSMs) hold all five signing keys | Confirm device type and custody location out-of-band | | |
| 1.3 | Test multisig by signing a dry-run no-op transaction on testnet | `stellar tx sign --sign-with <hw1> <tx.xdr>` × 3 signers → submit; confirm success | | |
| 1.4 | Emergency recovery procedure documented and accessible offline | Link to offline document: | | |

---

## 2. Contract WASM hash verification

**Goal:** The deployed WASM binary matches the audited source exactly.

| # | Check | Verification command | Owner | Date |
|---|-------|----------------------|-------|------|
| 2.1 | Build contract from clean checkout on mainnet target | `make build` — note output WASM path | | |
| 2.2 | Compute SHA-256 of the WASM binary | `sha256sum target/wasm32-unknown-unknown/release/explorer.wasm` | | |
| 2.3 | Hash matches the hash on record from the security review | Compare against hash recorded in `docs/SECURITY_AUDIT.md` or audit report | | |
| 2.4 | Deploy contract to mainnet | `stellar contract deploy --wasm <path> --network mainnet --source <admin>` — record `CONTRACT_ID` | | |
| 2.5 | Verify on-chain WASM hash matches local hash | `stellar contract info --id <CONTRACT_ID> --network mainnet` → compare `wasm_hash` | | |
| 2.6 | Update `EXPLORER_CONTRACT_ID` in production `.env` and K8s `configmap.yaml` | `grep EXPLORER_CONTRACT_ID k8s/configmap.yaml` | | |

---

## 3. SEP-1 `stellar.toml` validation

**Goal:** `stellar.toml` is reachable, parses correctly, and references mainnet values.

| # | Check | Verification command | Owner | Date |
|---|-------|----------------------|-------|------|
| 3.1 | `stellar.toml` served over HTTPS at the domain root | `curl -s https://<domain>/.well-known/stellar.toml \| head -20` | | |
| 3.2 | `NETWORK_PASSPHRASE` matches mainnet passphrase | Expected value: `Public Global Stellar Network ; September 2015` | | |
| 3.3 | `contract` field in `[[CURRENCIES]]` matches deployed `CONTRACT_ID` from step 2.4 | `grep contract stellar.toml` | | |
| 3.4 | `ORG_URL` resolves to the live production frontend | `curl -sI https://<ORG_URL>` → `HTTP/2 200` | | |
| 3.5 | SEP-1 validation passes via Stellar Lab | Open `https://laboratory.stellar.org/#validator` → paste domain → all fields green | | |

---

## 4. Oracle and price-feed dry-run soak test

**Goal:** Any oracle or external data feed operates correctly against mainnet endpoints for ≥ 24 hours before launch traffic arrives.

| # | Check | Verification command | Owner | Date |
|---|-------|----------------------|-------|------|
| 4.1 | Indexer configured to point at mainnet RPC (`https://soroban-rpc.stellar.org`) | `grep SOROBAN_RPC_URL .env` | | |
| 4.2 | `NETWORK_PASSPHRASE` set to mainnet in production environment | `grep NETWORK_PASSPHRASE k8s/configmap.yaml` | | |
| 4.3 | Indexer network passphrase validation passes on startup | Confirm startup log: `Network passphrase validated` (no exit-code 1) | | |
| 4.4 | 24-hour soak test: indexer polls mainnet for 24 h with no fatal errors | Monitor `GET /health` every 60 s; confirm `lag_seconds < 30` throughout | | |
| 4.5 | Soak test produces decoded events (at least one `transfer` or `swap`) | `GET /api/events?page=1` → `total > 0` | | |

---

## 5. Database PITR (point-in-time recovery) drill

**Goal:** A full backup-and-restore cycle succeeds before production data is at risk.

| # | Check | Verification command | Owner | Date |
|---|-------|----------------------|-------|------|
| 5.1 | Automated backup cron job active and producing daily dumps | `crontab -l \| grep backup.sh` — confirm schedule | | |
| 5.2 | Most-recent dump is > 512 bytes (not empty) | `ls -lh backups/ \| head -5` | | |
| 5.3 | PITR drill: restore latest dump to a staging database | `pg_restore -h <host> -U <user> -d soroban_explorer_restore --clean --if-exists <dump>` → exit 0 | | |
| 5.4 | Row counts match between production and restored DB | `psql -c 'SELECT COUNT(*) FROM events'` on both; counts must match | | |
| 5.5 | Cloud provider PITR enabled with ≥ 7-day retention | Confirm in provider console (AWS RDS / Cloud SQL / Supabase / Neon) | | |
| 5.6 | Offsite dump copy verified in object storage (S3 / GCS) | `aws s3 ls s3://<bucket>/backups/ \| tail -3` or equivalent | | |

See [`docs/backup.md`](backup.md) for the full backup and restore procedure.

---

## 6. Live invariant audit

**Goal:** On-chain contract state is internally consistent before the first mainnet user interactions.

| # | Check | Verification command | Owner | Date |
|---|-------|----------------------|-------|------|
| 6.1 | `init()` called exactly once; `Admin` key set to multisig address | `stellar contract invoke --id <ID> --network mainnet -- get_admin` → returns multisig address | | |
| 6.2 | Indexer allowlist contains only the intended hot-wallet address(es) | `stellar contract invoke --id <ID> --network mainnet -- get_indexers` → review list | | |
| 6.3 | No unexpected contracts registered in the ABI registry | `GET /api/contracts?page=1` → review list; remove any test entries | | |
| 6.4 | `event_count()` on-chain matches `SELECT COUNT(*) FROM events` in DB (within tolerance of 1 batch) | `stellar contract invoke --id <ID> --network mainnet -- event_count` vs DB count | | |
| 6.5 | Contract upgrade path confirmed: WASM is upgradeable only by admin | Verify `transfer_admin` requires current admin signature per `SECURITY.md` | | |

---

## 7. Kubernetes deployment readiness

**Goal:** Production K8s manifests are correct and all pods reach `Running` / `Ready` state.

| # | Check | Verification command | Owner | Date |
|---|-------|----------------------|-------|------|
| 7.1 | `k8s/configmap.yaml` updated with mainnet `SOROBAN_RPC_URL` and `NETWORK_PASSPHRASE` | `grep -E 'RPC_URL\|PASSPHRASE' k8s/configmap.yaml` | | |
| 7.2 | `k8s/secret.yaml` populated with production `DATABASE_URL` (not committed to git) | Confirm secret applied via `kubectl get secret pero-secrets` | | |
| 7.3 | All manifests applied cleanly | `kubectl apply -f k8s/ --dry-run=server` → no errors | | |
| 7.4 | Indexer pod reaches `Running` within 2 minutes | `kubectl rollout status deployment/indexer` | | |
| 7.5 | Frontend pod reaches `Running` and serves the UI | `kubectl rollout status deployment/frontend` → `curl -sI https://<domain>` → `200` | | |
| 7.6 | HPA operational: CPU-based autoscaling active for frontend | `kubectl get hpa` → `MINPODS` and `MAXPODS` correct | | |
| 7.7 | Liveness and readiness probes pass | `kubectl describe pod <indexer-pod>` → no probe failures in Events | | |

See [`docs/kubernetes-deployment.md`](kubernetes-deployment.md) for full deployment steps.

---

## 8. Monitoring and alert drill

**Goal:** On-call team receives alerts within 5 minutes of a simulated incident before launch.

| # | Check | Verification command | Owner | Date |
|---|-------|----------------------|-------|------|
| 8.1 | External uptime monitor configured to poll `GET /health` every 60 s | Confirm monitor URL in UptimeRobot / Better Uptime / equivalent | | |
| 8.2 | Alert fires when `lag_seconds > 30` (HTTP 503 response) | Simulate: stop indexer for 90 s → confirm alert received within 5 min | | |
| 8.3 | Alert fires when pod crashes (liveness probe fails) | Simulate: `kubectl delete pod <indexer-pod>` → confirm alert and auto-restart | | |
| 8.4 | On-call rotation documented and all pages acknowledged during drill | Record drill time and responder: | | |
| 8.5 | Log aggregation shipping logs from all pods | `kubectl logs -f deployment/indexer` → confirm logs appear in aggregator (Datadog / Grafana / CloudWatch) | | |
| 8.6 | Runbook index linked in alert notification body | Confirm alert message contains a link to this checklist or `docs/` | | |

---

## 9. Final pre-launch verification

**Goal:** End-to-end smoke test against the live mainnet deployment immediately before opening to users.

| # | Check | Verification command | Owner | Date |
|---|-------|----------------------|-------|------|
| 9.1 | At least 5 mainnet contracts registered in the ABI registry | `GET /api/contracts?limit=10` → `total >= 5` | | |
| 9.2 | Decoded events appear in the event feed for ≥ 2 registered contracts | `GET /api/events?page=1` → events present for ≥ 2 distinct `contract_id` values | | |
| 9.3 | `/wallet/:address` returns events for a known mainnet address | Use a known active address; confirm `total > 0` | | |
| 9.4 | Volume endpoint returns a non-zero figure for a registered SEP-41 token | `GET /api/tokens/<id>/volume` → `volume` field is a positive number | | |
| 9.5 | Frontend loads without JS errors in a production browser | Open Chrome DevTools → Console → no errors on page load | | |
| 9.6 | `stellar.toml` `contract` field matches the live `CONTRACT_ID` from step 2.4 | ⚠️ Re-verify if `CONTRACT_ID` changed since step 3.3 | | |
| 9.7 | Backfill of historical ledgers completed or scheduled | Confirm `npm run backfill` completed or is running in a one-off pod | | |

---

## 10. Go/No-Go sign-off

All sections 1–9 must be green before this table is completed.

| Role | Name | Signature / Date | Decision |
|------|------|------------------|----------|
| Engineering Lead | | | ☐ Go  ☐ No-Go |
| Security / Ops | | | ☐ Go  ☐ No-Go |
| Product Owner | | | ☐ Go  ☐ No-Go |

**Launch is authorised only when all three roles record "Go".**

---

## Related documents

| Document | Purpose |
|----------|---------|
| [`SECURITY.md`](../SECURITY.md) | Admin model, `transfer_admin` procedure, indexer allowlist management |
| [`docs/backup.md`](backup.md) | PostgreSQL backup configuration and restore procedure |
| [`docs/kubernetes-deployment.md`](kubernetes-deployment.md) | Full K8s manifest reference and deployment steps |
| [`docs/register-contract.md`](register-contract.md) | How to register a contract in the ABI registry |
| [`docs/rest-api.md`](rest-api.md) | REST API endpoint reference |
| [`docs/abi-schema.md`](abi-schema.md) | ABI schema reference for contract registration |
| [`ROADMAP.md`](../ROADMAP.md) | Tranche 3 (Mainnet) deliverables and timeline |
| [`indexer/src/handlers/README.md`](../indexer/src/handlers/README.md) | Indexer event-handling pipeline architecture |
