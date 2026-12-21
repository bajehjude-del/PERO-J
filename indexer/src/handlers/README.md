# Indexer Event-Handling Pipeline

This document describes how a raw Soroban RPC event travels from the network through decoding, address extraction, on-chain submission, and database persistence.

## Pipeline overview

```
SorobanRpc.getEvents()
        │
        ▼
  isExplorerUpdateEvent()?
  ├─ yes → evictContractMeta(contractId)   [invalidate ABI cache]
  └─ no  ──────────────────────────────────────────────────────┐
                                                               │
        ▼                                                      │
   decode(ev)   [decoder.js]                                   │
   ├─ scValToJs(topic[])  → fnName, args                       │
   ├─ scValToJs(value)    → data                               │
   ├─ db.getContractMeta(contractId)  [LRU-cached, 60 s TTL]  │
   ├─ detectSac(contractId)           [sac.js]                 │
   └─ buildDescription / genericDescription                    │
                                                               │
        ▼                                                      │
   extractAddresses([topics, data])  [index.js / backfill.js] │
   └─ collect G… strkeys for wallet-event index               │
                                                               │
        ▼                                                      │
   submitEvent(decoded)   [contract.js]                        │
   └─ optional: writes decoded event to on-chain ExplorerContract
      returns onchain_seq, or null on failure / disabled       │
                                                               │
        ▼                                                      │
   db.upsertEvent(decoded)  [db.js]                            │
   └─ INSERT … ON CONFLICT DO NOTHING  (idempotent)           ◄┘
```

## Modules

### `decoder.js`

Converts a raw `SorobanRpc` event object into a `DecodedEvent` record.

- **Topic decoding:** calls `scValToJs(topic)` for each XDR `ScVal` topic. The first topic is taken as the function name.
- **ABI lookup:** fetches `ContractMeta` from the database via `db.getContractMeta`. Positive results are cached with a 60-second LRU TTL; negative (not-registered) results are cached for 2 seconds so newly registered contracts are discovered quickly.
- **SAC detection:** `detectSac` checks whether the contract is a Stellar Asset Contract and, if so, substitutes the asset code as the contract display label.
- **Description generation:** `buildDescription` handles known function names (`swap`, `transfer`, `mint`, `burn`, `stake`, etc.) with explicit argument formatting. Unknown function names fall back to `genericDescription`, which sanitises and truncates argument values before including them in the output string.
- **Address extraction:** `extractAddresses` walks the decoded topics and data, collecting all 56-character `G…` Stellar public keys for the `event_addresses` GIN-indexed column.

### `sac.js`

Detects whether a contract address is a Stellar Asset Contract (SAC) for a known classic asset. The SAC map is loaded at startup from environment variables and can be reloaded on `SIGHUP` via `reloadSacMap()`.

### `scval.js`

Converts Soroban `ScVal` XDR values to native JavaScript types. Handles all primitive and composite types: booleans, integers (including 64-bit and 128-bit values via `BigInt`), strings, bytes, symbols, addresses, vectors, maps, and structs.

### `contract.js`

Optionally submits a decoded event to the on-chain `ExplorerContract` via `soroban contract invoke`. Returns the on-chain `EventSeq` number on success, or `null` when submission is disabled (no `SOROBAN_EXPLORER_CONTRACT_ID` / `SOROBAN_EXPLORER_ADMIN_SECRET`) or fails. Failures are logged as warnings and never propagate to the main indexer loop.

### `db.js` — event persistence

`db.upsertEvent` writes a `DecodedEvent` to the `events` table using `INSERT … ON CONFLICT DO NOTHING`, making re-indexing and restarts idempotent. The `event_addresses` column is indexed with GIN for fast wallet-event lookups.

## Backfill pipeline

Historical event ingestion uses the same decode/persist pipeline via `backfill.js`. The key difference is that `runBackfill` issues one `getEvents` RPC call per batch of ledgers (default 100) rather than one call per ledger, then checkpoints progress in `indexer_state` after each committed batch.

See [`../backfill.js`](../backfill.js) for the full implementation and [`../../../docs/MAINNET_LAUNCH_CHECKLIST.md`](../../../docs/MAINNET_LAUNCH_CHECKLIST.md) for pre-launch verification steps.

## Adding a new event handler

To handle a new function name with a custom description:

1. Add a `case` for the function name in the `buildDescription` switch in `decoder.js`.
2. Destructure the expected topic arguments and `data` value.
3. Return a human-readable string.
4. Add a test in `test/decoder.test.js` covering the new case.

No other files need to change for a new function name.
