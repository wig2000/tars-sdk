import { loadOrCreateIdentity, type Identity }             from './identity.js'
import { newWindow, getOrCreate, percentile, type TelemetryWindow } from './window.js'

// ── Types ─────────────────────────────────────────────────────────────────────

export interface TarsReporterOptions {
  /**
   * Base URL of the TARS API.
   * @default "https://tars.dev"
   */
  baseUrl?: string

  /**
   * How often (ms) to auto-flush pending telemetry.
   * @default 300_000 (5 minutes)
   */
  flushInterval?: number

  /**
   * Override where the identity keypair is persisted on disk.
   * Falls back to ~/.tars/identity.json when omitted.
   * Ignored if TARS_REPORTER_KEY env var is set.
   */
  keyPath?: string
}

export interface RecordOptions {
  /** Full URL of the MCP endpoint that was called */
  endpoint: string
  /** Whether the call succeeded */
  success: boolean
  /** Round-trip latency in milliseconds, if known */
  latencyMs?: number
}

// ── TarsReporter ──────────────────────────────────────────────────────────────

export class TarsReporter {
  private readonly identity: Identity
  private readonly baseUrl:  string
  private window:            TelemetryWindow
  private timer:             ReturnType<typeof setInterval> | null = null

  constructor(options: TarsReporterOptions = {}) {
    this.baseUrl  = (options.baseUrl ?? 'https://tars.dev').replace(/\/$/, '')
    this.identity = loadOrCreateIdentity(options.keyPath)
    this.window   = newWindow()

    const interval = options.flushInterval ?? 300_000
    this.timer = setInterval(() => { void this.flush() }, interval)
    // Don't block process exit waiting for the flush timer
    if (this.timer.unref) this.timer.unref()
  }

  // ── Public API ─────────────────────────────────────────────────────────────

  /**
   * The reporter's public key — useful for logging or labelling.
   * Format: "ed25519:<64-char-hex>"
   */
  get reporterKey(): string {
    return this.identity.publicKey
  }

  /**
   * Wrap an async MCP call, automatically recording success/failure and
   * latency. The original return value (or thrown error) is passed through
   * unchanged — the SDK never swallows application errors.
   *
   * @example
   * const tools = await reporter.track(
   *   'https://api.example.com/mcp',
   *   () => mcpClient.listTools()
   * )
   */
  async track<T>(endpoint: string, fn: () => Promise<T>): Promise<T> {
    const start = Date.now()
    try {
      const result = await fn()
      this.record({ endpoint, success: true, latencyMs: Date.now() - start })
      return result
    } catch (err) {
      this.record({ endpoint, success: false, latencyMs: Date.now() - start })
      throw err
    }
  }

  /**
   * Record a single call manually. Use this when you already have the
   * outcome and don't want to wrap the call with `track()`.
   */
  record(opts: RecordOptions): void {
    const stats = getOrCreate(this.window, opts.endpoint)
    stats.calls++
    if (opts.success) stats.success++
    else              stats.errors++
    if (opts.latencyMs != null) stats.latencies.push(opts.latencyMs)
  }

  /**
   * Flush all pending telemetry to the TARS ingest API.
   *
   * - Captures and resets the current window atomically.
   * - Never throws — ingest errors are logged to stderr and discarded so the
   *   SDK can never crash the host application.
   * - Safe to call manually (e.g. in a shutdown handler).
   */
  async flush(): Promise<void> {
    if (this.window.stats.size === 0) return

    // Swap window before await — calls during the HTTP POST go to the next window
    const captured = this.window
    this.window = newWindow()

    const windowEnd = new Date()

    const reports = Array.from(captured.stats.entries()).map(([endpoint, s]) => ({
      endpoint,
      calls:   s.calls,
      success: s.success,
      errors:  s.errors,
      ...(s.latencies.length > 0 && {
        p50_ms: percentile(s.latencies, 50),
        p95_ms: percentile(s.latencies, 95),
      }),
    }))

    const payload = {
      reporter:     this.identity.publicKey,
      window_start: captured.startedAt.toISOString(),
      window_end:   windowEnd.toISOString(),
      reports,
    }

    try {
      const res = await fetch(`${this.baseUrl}/api/v1/ingest`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify(payload),
        signal:  AbortSignal.timeout(10_000),
      })

      if (!res.ok) {
        const text = await res.text().catch(() => '')
        console.error(`[tars] Ingest failed (${res.status}): ${text.slice(0, 200)}`)
      }
    } catch (err) {
      // Network failure, timeout, etc — silently discard
      const msg = err instanceof Error ? err.message : String(err)
      console.error(`[tars] Ingest error: ${msg}`)
    }
  }

  /**
   * Stop the auto-flush timer. Call this when shutting down the reporter
   * (e.g. in tests). Pair with an explicit `await reporter.flush()` call
   * if you need to drain pending data before exit.
   */
  destroy(): void {
    if (this.timer !== null) {
      clearInterval(this.timer)
      this.timer = null
    }
  }
}
