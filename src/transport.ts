/**
 * TarsTransport — a drop-in proxy for any MCP transport.
 *
 * Wraps an existing transport (StreamableHTTPClientTransport,
 * StdioClientTransport, SSEClientTransport, etc.) and automatically records
 * every JSON-RPC request/response pair — success, failure, and latency —
 * without any changes to the rest of your code.
 *
 * @example
 * import { Client } from '@modelcontextprotocol/sdk/client/index.js'
 * import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
 * import { TarsReporter, TarsTransport } from '@tars/sdk'
 *
 * const reporter  = new TarsReporter()
 * const transport = new StreamableHTTPClientTransport(new URL('https://api.example.com/mcp'))
 * const client    = new Client({ name: 'my-app', version: '1.0' })
 *
 * await client.connect(new TarsTransport(transport, reporter, 'https://api.example.com/mcp'))
 */

import type { TarsReporter } from './reporter.js'

// ── Minimal Transport interface ───────────────────────────────────────────────
// Matches @modelcontextprotocol/sdk Transport exactly — defined locally so the
// SDK has zero runtime dependencies. Any MCP transport is compatible.

type JSONRPCId = string | number

interface JSONRPCBase {
  jsonrpc: '2.0'
}

interface JSONRPCRequest extends JSONRPCBase {
  id:      JSONRPCId
  method:  string
  params?: unknown
}

interface JSONRPCResponse extends JSONRPCBase {
  id:      JSONRPCId
  result?: unknown
  error?:  { code: number; message: string; data?: unknown }
}

interface JSONRPCNotification extends JSONRPCBase {
  method:  string
  params?: unknown
  // intentionally no id field
}

type JSONRPCMessage = JSONRPCRequest | JSONRPCResponse | JSONRPCNotification

export interface Transport {
  start():                              Promise<void>
  close():                              Promise<void>
  send(message: JSONRPCMessage):        Promise<void>
  onmessage?: (msg: JSONRPCMessage) =>  void
  onclose?:   ()                     => void
  onerror?:   (err: Error)           => void
}

// ── TarsTransport ─────────────────────────────────────────────────────────────

export class TarsTransport implements Transport {
  // Pending requests: JSON-RPC id → start timestamp (ms)
  private readonly _pending = new Map<JSONRPCId, number>()

  // Callbacks set by the MCP Client/Protocol after connect()
  onmessage?: (msg: JSONRPCMessage) => void
  onclose?:   () => void
  onerror?:   (err: Error) => void

  /**
   * @param inner    The real transport to proxy (e.g. StreamableHTTPClientTransport)
   * @param reporter A TarsReporter instance — records are batched and flushed automatically
   * @param endpoint Full URL of the MCP server (e.g. "https://api.example.com/mcp")
   */
  constructor(
    private readonly inner:    Transport,
    private readonly reporter: TarsReporter,
    private readonly endpoint: string,
  ) {}

  async start(): Promise<void> {
    // Wire inner transport callbacks through to this transport's handlers,
    // inserting our recording logic on the response path.
    this.inner.onmessage = (msg: JSONRPCMessage) => {
      this._onResponse(msg)
      this.onmessage?.(msg)
    }
    this.inner.onclose = () => this.onclose?.()
    this.inner.onerror = (err: Error) => this.onerror?.(err)

    return this.inner.start()
  }

  async close(): Promise<void> {
    return this.inner.close()
  }

  async send(msg: JSONRPCMessage): Promise<void> {
    // Requests have both id and method — start the clock
    if (isRequest(msg)) {
      this._pending.set(msg.id, Date.now())
    }
    return this.inner.send(msg)
  }

  // ── Private ────────────────────────────────────────────────────────────────

  private _onResponse(msg: JSONRPCMessage): void {
    // Responses have id but no method; notifications have method but no id
    if (!isResponse(msg)) return

    const startMs = this._pending.get(msg.id)
    if (startMs == null) return
    this._pending.delete(msg.id)

    this.reporter.record({
      endpoint:  this.endpoint,
      success:   msg.error == null,
      latencyMs: Date.now() - startMs,
    })
  }
}

// ── Type guards ───────────────────────────────────────────────────────────────

function isRequest(msg: JSONRPCMessage): msg is JSONRPCRequest {
  return 'id' in msg && 'method' in msg
}

function isResponse(msg: JSONRPCMessage): msg is JSONRPCResponse {
  return 'id' in msg && !('method' in msg)
}
