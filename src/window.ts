/**
 * In-memory telemetry window.
 *
 * Accumulates per-endpoint stats (calls, success, errors, latencies) for
 * one time window. On flush the window is replaced atomically — any calls
 * recorded between the snapshot and the HTTP POST land in the next window.
 */

export interface EndpointStats {
  calls:     number
  success:   number
  errors:    number
  latencies: number[]  // ms values; used to compute p50/p95 on flush
}

export interface TelemetryWindow {
  startedAt: Date
  stats:     Map<string, EndpointStats>
}

export function newWindow(): TelemetryWindow {
  return { startedAt: new Date(), stats: new Map() }
}

export function getOrCreate(window: TelemetryWindow, endpoint: string): EndpointStats {
  let stats = window.stats.get(endpoint)
  if (!stats) {
    stats = { calls: 0, success: 0, errors: 0, latencies: [] }
    window.stats.set(endpoint, stats)
  }
  return stats
}

/** Compute the p-th percentile of a set of latency values (0–100). */
export function percentile(values: number[], p: number): number | undefined {
  if (values.length === 0) return undefined
  const sorted = [...values].sort((a, b) => a - b)
  const idx    = Math.ceil((p / 100) * sorted.length) - 1
  return sorted[Math.max(0, idx)]
}
