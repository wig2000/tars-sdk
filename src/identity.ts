/**
 * Reporter identity — a stable Ed25519 public key used to identify this SDK
 * instance across flushes. The private key is retained locally for future
 * request signing; the public key is the reporter credential sent to the
 * ingest API.
 *
 * Resolution order:
 *   1. TARS_REPORTER_KEY env var  (public key only, no signing)
 *   2. ~/.tars/identity.json      (persisted keypair)
 *   3. Generated in-memory         (not persisted — new identity each restart)
 */

import { generateKeyPairSync }       from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { homedir }                   from 'node:os'
import { join }                      from 'node:path'

export interface Identity {
  /** "ed25519:<64-char-hex>" — sent as `reporter` in every ingest payload */
  publicKey:  string
  /** PKCS#8 PEM — stored locally for future request signing */
  privateKey: string
}

function defaultKeyPath(): string {
  return join(homedir(), '.tars', 'identity.json')
}

function generate(): Identity {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519', {
    publicKeyEncoding:  { type: 'spki',  format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  })
  // SPKI DER for Ed25519 is 44 bytes; last 32 are the raw public key bytes
  const rawHex = Buffer.from(publicKey).subarray(-32).toString('hex')
  return {
    publicKey:  `ed25519:${rawHex}`,
    privateKey: privateKey as unknown as string,
  }
}

export function loadOrCreateIdentity(keyPath?: string): Identity {
  // 1. Env var — public key only (no local signing capability)
  const envKey = process.env['TARS_REPORTER_KEY']
  if (envKey) {
    if (!envKey.startsWith('ed25519:')) {
      throw new Error(
        `TARS_REPORTER_KEY must start with "ed25519:" — got: ${envKey.slice(0, 20)}…`
      )
    }
    return { publicKey: envKey, privateKey: '' }
  }

  const path = keyPath ?? defaultKeyPath()

  // 2. Persisted file
  try {
    if (existsSync(path)) {
      const parsed = JSON.parse(readFileSync(path, 'utf-8')) as Identity
      if (typeof parsed.publicKey === 'string' && parsed.publicKey.startsWith('ed25519:')) {
        return parsed
      }
    }
  } catch { /* corrupt or missing — fall through to generate */ }

  // 3. Generate new keypair and persist
  const identity = generate()
  try {
    mkdirSync(join(homedir(), '.tars'), { recursive: true })
    writeFileSync(path, JSON.stringify(identity, null, 2), { mode: 0o600 })
  } catch { /* can't persist — use in-memory for this session */ }

  return identity
}
