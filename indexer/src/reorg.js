/**
 * reorg.js — reorg (chain reorganisation) detection for the Soroban indexer.
 *
 * fetchLedgerHashes fetches ledger hashes from the Soroban RPC node for a
 * range of ledger sequence numbers. The indexer compares these hashes against
 * its own database to detect whether a fork has occurred.
 *
 * Hardening notes
 * ───────────────
 * • AbortSignal.timeout(timeoutMs) cancels the fetch if the RPC node hangs.
 * • res.ok is checked before calling res.json(), preventing opaque parse
 *   errors when the node returns an HTML gateway-error page.
 * • JSON-RPC -32600 "ledger out of retention" errors are reported as a
 *   structured LedgerPrunedError so callers can narrow the window rather
 *   than aborting the entire reorg check.
 * • A jittered exponential back-off is applied between retries to avoid
 *   thundering-herd problems when multiple indexer instances restart at once.
 */

/** @typedef {{ sequence: number, hash: string }} LedgerEntry */

/**
 * Thrown when the RPC node has pruned the requested ledger range.
 * Callers should narrow their window to ledger sequences within the
 * node's retention window and retry.
 */
export class LedgerPrunedError extends Error {
  /**
   * @param {string} message
   * @param {{ code: number, data?: unknown }} rpcError
   */
  constructor(message, rpcError) {
    super(message);
    this.name = "LedgerPrunedError";
    this.rpcError = rpcError;
  }
}

/**
 * Thrown when the RPC node returns a non-2xx HTTP response.
 */
export class HttpError extends Error {
  /**
   * @param {number} status
   * @param {string} statusText
   */
  constructor(status, statusText) {
    super(`RPC HTTP error: ${status} ${statusText}`);
    this.name = "HttpError";
    this.status = status;
  }
}

// JSON-RPC error codes that indicate a ledger is outside the node's
// retention window (Soroban nodes prune old ledgers).
const LEDGER_OUT_OF_RETENTION_CODES = new Set([-32600]);

// Default options for fetchLedgerHashes.
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_RETRIES = 3;
const DEFAULT_BASE_DELAY_MS = 200;
const DEFAULT_MAX_DELAY_MS = 5_000;

/**
 * Sleep for `ms` milliseconds.
 *
 * @param {number} ms
 * @returns {Promise<void>}
 */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Compute a jittered exponential back-off delay.
 *
 * The delay is `baseMs * 2^attempt` capped at `maxMs`, then multiplied by a
 * random factor in [0.5, 1.5] to spread retries across instances.
 *
 * @param {number} attempt - Zero-indexed retry attempt number.
 * @param {number} baseMs
 * @param {number} maxMs
 * @returns {number} Milliseconds to wait before the next attempt.
 */
export function jitteredDelay(attempt, baseMs = DEFAULT_BASE_DELAY_MS, maxMs = DEFAULT_MAX_DELAY_MS) {
  const exp = Math.min(baseMs * 2 ** attempt, maxMs);
  const jitter = 0.5 + Math.random(); // [0.5, 1.5)
  return Math.min(exp * jitter, maxMs);
}

/**
 * Fetch ledger hashes from a Soroban RPC node.
 *
 * Makes a JSON-RPC `getLedgers` call for `count` ledgers starting at
 * `startSequence` and returns an array of `{ sequence, hash }` entries.
 *
 * @param {string} rpcUrl - Soroban RPC endpoint.
 * @param {number} startSequence - First ledger sequence to fetch.
 * @param {number} count - Number of ledgers to fetch.
 * @param {object} [opts]
 * @param {number} [opts.timeoutMs=10000] - Per-request abort timeout in ms.
 * @param {number} [opts.maxRetries=3] - Maximum retry attempts on transient errors.
 * @param {number} [opts.baseDelayMs=200] - Base delay for exponential back-off.
 * @param {number} [opts.maxDelayMs=5000] - Maximum back-off delay cap.
 * @returns {Promise<LedgerEntry[]>}
 * @throws {LedgerPrunedError} When the node has pruned the requested range.
 * @throws {HttpError} When the node returns a non-2xx HTTP status.
 */
export async function fetchLedgerHashes(rpcUrl, startSequence, count, opts = {}) {
  const {
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxRetries = DEFAULT_MAX_RETRIES,
    baseDelayMs = DEFAULT_BASE_DELAY_MS,
    maxDelayMs = DEFAULT_MAX_DELAY_MS,
  } = opts;

  const body = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "getLedgers",
    params: {
      startLedger: startSequence,
      count,
    },
  });

  let lastError;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (attempt > 0) {
      const delay = jitteredDelay(attempt - 1, baseDelayMs, maxDelayMs);
      await sleep(delay);
    }

    let res;
    try {
      res = await fetch(rpcUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      // AbortError means the request timed out or was aborted.
      if (err.name === "AbortError" || err.name === "TimeoutError") {
        lastError = new Error(`RPC request timed out after ${timeoutMs}ms`);
        lastError.name = "TimeoutError";
        // Timeouts are transient — retry.
        continue;
      }
      // Network-level error (ECONNREFUSED, etc.) — retry.
      lastError = err;
      continue;
    }

    if (!res.ok) {
      // Non-2xx HTTP responses are not retried: a 502 may persist and
      // content-type is likely HTML, so we avoid calling res.json().
      throw new HttpError(res.status, res.statusText);
    }

    let payload;
    try {
      payload = await res.json();
    } catch (err) {
      // Malformed JSON is a transient error (partial body, proxy mangling).
      lastError = new Error(`Failed to parse RPC response as JSON: ${err.message}`);
      continue;
    }

    if (payload.error) {
      const { code, message, data } = payload.error;

      if (LEDGER_OUT_OF_RETENTION_CODES.has(code)) {
        // The node has pruned these ledgers. Callers should narrow the window.
        throw new LedgerPrunedError(
          `Ledger ${startSequence} is outside the node's retention window (code ${code}: ${message})`,
          { code, data },
        );
      }

      // Other JSON-RPC errors are transient (rate limit, internal error).
      lastError = new Error(`JSON-RPC error ${code}: ${message}`);
      continue;
    }

    const ledgers = payload.result?.ledgers ?? [];
    return ledgers.map((entry) => ({
      sequence: entry.sequence,
      hash: entry.hash,
    }));
  }

  throw lastError ?? new Error("fetchLedgerHashes failed after all retries");
}

/**
 * Detect whether a reorg has occurred by comparing the RPC node's ledger
 * hashes against the hashes stored in the database for the same range.
 *
 * Returns the first sequence number at which the hashes diverge, or null
 * when no fork is detected.
 *
 * @param {string} rpcUrl
 * @param {Array<{ sequence: number, hash: string }>} dbEntries - Entries from the database, sorted ascending.
 * @param {object} [opts] - Options forwarded to fetchLedgerHashes.
 * @returns {Promise<number|null>} First forked sequence, or null.
 */
export async function detectReorg(rpcUrl, dbEntries, opts = {}) {
  if (dbEntries.length === 0) {
    return null;
  }

  const start = dbEntries[0].sequence;
  const count = dbEntries.length;

  let rpcEntries;
  try {
    rpcEntries = await fetchLedgerHashes(rpcUrl, start, count, opts);
  } catch (err) {
    if (err instanceof LedgerPrunedError) {
      // The node has pruned entries we hold — we cannot compare, so skip.
      console.warn(`[reorg] skipping reorg check: ${err.message}`);
      return null;
    }
    throw err;
  }

  const rpcBySeq = new Map(rpcEntries.map((e) => [e.sequence, e.hash]));

  for (const { sequence, hash } of dbEntries) {
    const rpcHash = rpcBySeq.get(sequence);
    if (rpcHash !== undefined && rpcHash !== hash) {
      return sequence;
    }
  }

  return null;
}
