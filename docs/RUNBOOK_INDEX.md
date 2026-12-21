# Runbook Index

Operational runbooks and reference documents for the PERO-J Soroban Smart Block Explorer.

---

## Launch & deployment

| Document | Description |
|----------|-------------|
| [MAINNET_LAUNCH_CHECKLIST.md](MAINNET_LAUNCH_CHECKLIST.md) | Go/no-go checklist: multisig setup, WASM hash verification, SEP-1 validation, DB PITR drill, alert drill, and final sign-off |
| [kubernetes-deployment.md](kubernetes-deployment.md) | K8s manifest structure, environment configuration, health probes, and `kubectl apply` walkthrough |

## Data & backups

| Document | Description |
|----------|-------------|
| [backup.md](backup.md) | PostgreSQL backup via `scripts/backup.sh`: configuration, cron schedule, restore procedure, and cloud provider options |

## Security & access control

| Document | Description |
|----------|-------------|
| [../SECURITY.md](../SECURITY.md) | Admin model, `transfer_admin` auth envelope, emergency recovery when admin key is lost, indexer allowlist management |

## Developer reference

| Document | Description |
|----------|-------------|
| [register-contract.md](register-contract.md) | How to register a Soroban contract in the ABI registry (REST API and CLI) |
| [rest-api.md](rest-api.md) | REST API endpoint reference (`/api/events`, `/api/contracts`, `/api/wallet`, `/health`, `/api/tokens`) |
| [abi-schema.md](abi-schema.md) | ABI schema reference: `Function`, `Event`, `Param`, and all `ParamKind` values |
| [../indexer/src/handlers/README.md](../indexer/src/handlers/README.md) | Indexer event-handling pipeline: decode → extract → submit → persist |

## Maintainer notes

| Document | Description |
|----------|-------------|
| [maintainer-notes/](maintainer-notes/) | Per-contributor architecture notes and design decisions |
