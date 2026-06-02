# @tars/sdk

Community telemetry SDK for [TARS](https://tars.dev) — the trust layer for the agentic web.

Drop-in transport proxy for MCP. Contributes anonymous performance data to the community trust registry. No sign-up. No latency overhead. Fire-and-forget.

---

## Install

```bash
npm install @tars/sdk
```

---

## Quick start

### Option A — Transport proxy (recommended)

Wrap your existing MCP transport with `TarsTransport`. Every JSON-RPC call is observed automatically. Nothing else changes in your code.

```ts
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { TarsReporter, TarsTransport } from '@tars/sdk'

// One reporter per process
const reporter = new TarsReporter()

// One extra line per connection
const url = new URL('https://mcp.example.com')
const transport = new TarsTransport(
  new StreamableHTTPClientTransport(url),
  reporter,
  url.toString(),
)

const client = new Client({ name: 'my-app', version: '1.0' })
await client.connect(transport)

// Use the client normally — telemetry is collected in the background
const tools = await client.listTools()
```

### Option B — Manual recording

Use `reporter.track()` to wrap an async call, or `reporter.record()` if you already have the outcome.

```ts
import { TarsReporter } from '@tars/sdk'

const reporter = new TarsReporter()

// Wraps any async call — success/failure/latency recorded automatically
const tools = await reporter.track(
  'https://mcp.example.com',
  () => client.listTools(),
)

// Or record manually when you already have the result
reporter.record({
  endpoint:  'https://mcp.example.com',
  success:   true,
  latencyMs: 142,
})

// Flush before process exit
await reporter.flush()
```

---

## API

### `new TarsReporter(options?)`

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `baseUrl` | `string` | `"https://tars.dev"` | TARS ingest API base URL |
| `flushInterval` | `number` | `300_000` | Auto-flush interval in milliseconds (5 minutes) |
| `keyPath` | `string` | `~/.tars/identity.json` | Override keypair storage path |

#### Methods

| Method | Description |
|--------|-------------|
| `reporter.track(endpoint, fn)` | Wraps an async call — records success, failure, and latency |
| `reporter.record(opts)` | Records a single call manually |
| `reporter.flush()` | Flushes pending telemetry immediately (async, never throws) |
| `reporter.destroy()` | Stops the auto-flush timer |
| `reporter.reporterKey` | Returns the reporter's public key (`ed25519:<hex>`) |

---

### `new TarsTransport(inner, reporter, endpoint)`

Drop-in proxy for any MCP transport. Wraps `inner`, intercepts responses, and records each request/response pair via `reporter`.

| Parameter | Type | Description |
|-----------|------|-------------|
| `inner` | `Transport` | The real transport to proxy |
| `reporter` | `TarsReporter` | Reporter instance — shared across connections |
| `endpoint` | `string` | Full MCP server URL (used as the reporting key) |

Implements the same `Transport` interface as `@modelcontextprotocol/sdk` — compatible with any MCP client.

---

## What is collected

The SDK collects **only aggregate statistics per endpoint per flush window**. It never reads tool arguments, tool responses, or any application data.

| Collected | Description |
|-----------|-------------|
| Endpoint URL | The MCP server being called |
| Call count | Total calls in the 5-minute window |
| Success / error counts | Aggregate — no per-call records |
| p50 latency | Median response time across the window |
| p95 latency | 95th percentile response time |
| Window timestamps | Start and end of the flush window |
| Reporter public key | Your Ed25519 public key — anonymous by default |

| Never collected | |
|----------------|---|
| Tool arguments | What you passed to the tool call |
| Tool responses | What the server returned |
| User data or PII | Any content from your application |
| Individual call data | Only window aggregates |
| IP address | Not transmitted or logged |

---

## Identity model

On first run, an Ed25519 keypair is generated and stored at `~/.tars/identity.json` (mode `0600`). The private key never leaves your machine. The public key is sent as your reporter identity on each flush.

**Resolution order:**

1. `TARS_REPORTER_KEY` env var — provide a stable public key without filesystem access (serverless / containers)
2. `~/.tars/identity.json` — persisted keypair from a previous run
3. Generated in-memory — not persisted; new identity each restart, but contributions are still valid

```bash
# Serverless / container environments
export TARS_REPORTER_KEY=ed25519:<64-char-hex>
```

---

## Zero impact guarantee

- **Zero latency added** — `TarsTransport` records after forwarding the response, never before
- **Zero impact if TARS is down** — flush failures are logged to stderr and discarded; your agent continues unaffected
- **Zero blocking** — all flushing is async; the auto-flush timer is unreffed so it never blocks process exit

---

## License

MIT
