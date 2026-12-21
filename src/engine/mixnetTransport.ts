import {
  createMixFetch,
  disconnectMixTunnel,
  getTunnelState,
  type SetupMixTunnelOpts,
} from '@nymproject/mix-fetch';
import { BSC_DEFAULT_RPC } from './bscMulticall.js';

export type TunnelStatus = 'connected' | 'disconnected' | 'degraded' | 'connecting';
/** live-nym = real Nym mixnet. demo-direct = plain fetch (IP NOT hidden). none = not connected. */
export type TunnelMode = 'live-nym' | 'demo-direct' | 'none';

export const UNIFORM_BLOCK_BYTES = 2048;
const IP_ECHO_URL = 'https://api.ipify.org?format=json';

export class FailClosedBlockedError extends Error {
  readonly blockedCount: number;

  constructor(message: string, blockedCount: number) {
    super(message);
    this.name = 'FailClosedBlockedError';
    this.blockedCount = blockedCount;
  }
}

export interface PaddedBody {
  payloadBytes: number;
  paddedBytes: number;
  blockMultiple: number;
  paddingBytes: number;
  /** Valid JSON-RPC text: original JSON + trailing spaces (JSON allows trailing whitespace). */
  body: string;
}

/**
 * Pads a JSON-RPC request body with trailing spaces to an exact multiple of `blockSize` bytes.
 * The padded text is still valid JSON, so RPC nodes accept it as-is. This is what goes on the wire.
 */
export function padJsonRpcBody(raw: string, blockSize: number = UNIFORM_BLOCK_BYTES): PaddedBody {
  const safeBlock = Math.max(256, blockSize);
  const payloadBytes = new TextEncoder().encode(raw).byteLength;
  const blockMultiple = Math.max(1, Math.ceil(payloadBytes / safeBlock));
  const paddedBytes = blockMultiple * safeBlock;
  const paddingBytes = paddedBytes - payloadBytes;
  return { payloadBytes, paddedBytes, blockMultiple, paddingBytes, body: raw + ' '.repeat(paddingBytes) };
}

export function unpadJsonRpcBody(padded: string): string {
  const trimmed = padded.trimEnd();
  JSON.parse(trimmed); // throws if the text is not valid JSON
  return trimmed;
}

/** Bounded exponential (Poisson-style) delay in ms, applied before each request to blur timing. */
export function computePoissonJitterMs(seed: number, meanMs = 180, maxMs = 650): number {
  const normalized = ((Math.abs(Math.sin(seed * 12.9898 + 78.233)) * 43758.5453) % 1) || 0.0001;
  const u = Math.min(0.9999, Math.max(0.0001, normalized));
  const delay = Math.round(-meanMs * Math.log(1 - u));
  return Math.max(15, Math.min(maxMs, delay));
}

export async function sha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
  return '0x' + Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export interface IpProof {
  mode: TunnelMode;
  directIp: string;
  nymIp: string | null;
  /** true only when the Nym exit IP was fetched and differs from the direct IP. */
  hidden: boolean;
}

export interface MixnetControllerState {
  status: TunnelStatus;
  mode: TunnelMode;
  shieldEnabled: boolean;
  /** Requests sent straight to the internet (non-Nym). Always 0 in live-nym mode. */
  clearnetLeaks: number;
  blockedLeakAttempts: number;
  lastEnvelopeBytes: number;
  lastJitterMs: number;
  lastEnvelopeHash: string;
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface TransportOptions {
  /** Apply the random pre-request delay. Default true. */
  applyJitter?: boolean;
}

/**
 * Fail-closed JSON-RPC transport.
 * - live-nym: every request goes through @nymproject/mix-fetch. No clearnet fallback, ever.
 * - demo-direct: plain fetch for offline demos/tests (IP NOT hidden, counted as direct requests).
 * - none / dropped tunnel: every request is blocked.
 */
export class NymFailClosedTransport {
  private status: TunnelStatus = 'disconnected';
  private mode: TunnelMode = 'none';
  private shieldEnabled = true;
  private clearnetLeaks = 0;
  private blockedLeakAttempts = 0;
  private lastEnvelopeBytes = 0;
  private lastJitterMs = 0;
  private lastEnvelopeHash = '';
  private liveMixFetch: FetchLike | null = null;
  private rpcId = 1;
  private readonly applyJitter: boolean;

  constructor(
    private readonly rpcUrl: string = BSC_DEFAULT_RPC,
    opts: TransportOptions = {}
  ) {
    this.applyJitter = opts.applyJitter ?? true;
  }

  getState(): MixnetControllerState {
    return {
      status: this.status,
      mode: this.mode,
      shieldEnabled: this.shieldEnabled,
      clearnetLeaks: this.clearnetLeaks,
      blockedLeakAttempts: this.blockedLeakAttempts,
      lastEnvelopeBytes: this.lastEnvelopeBytes,
      lastJitterMs: this.lastJitterMs,
      lastEnvelopeHash: this.lastEnvelopeHash,
    };
  }

  /** Verifies the @nymproject/mix-fetch SDK is wired in. */
  static getSdkExports() {
    return {
      hasCreateMixFetch: typeof createMixFetch === 'function',
      hasDisconnectMixTunnel: typeof disconnectMixTunnel === 'function',
      hasGetTunnelState: typeof getTunnelState === 'function',
    };
  }

  /** live=true boots the real Nym tunnel; live=false selects demo-direct (IP NOT hidden). */
  async connect(opts: { live: boolean; mixTunnelOpts?: SetupMixTunnelOpts }): Promise<MixnetControllerState> {
    this.shieldEnabled = true;
    if (!opts.live) {
      this.liveMixFetch = null;
      this.mode = 'demo-direct';
      this.status = 'connected';
      return this.getState();
    }
    this.status = 'connecting';
    try {
      const mf = await createMixFetch(opts.mixTunnelOpts);
      this.liveMixFetch = mf as unknown as FetchLike;
      this.mode = 'live-nym';
      this.status = 'connected';
      return this.getState();
    } catch (err) {
      this.liveMixFetch = null;
      this.mode = 'none';
      this.status = 'degraded';
      throw new FailClosedBlockedError(
        `Blocked: Nym tunnel failed (${err instanceof Error ? err.message : 'unknown'}). Nothing was sent.`,
        ++this.blockedLeakAttempts
      );
    }
  }

  simulateTunnelDrop(): MixnetControllerState {
    this.status = 'disconnected';
    this.liveMixFetch = null;
    try {
      void disconnectMixTunnel();
    } catch {
      // tunnel was never started
    }
    return this.getState();
  }

  assertFailClosed(): void {
    if (this.shieldEnabled && this.status !== 'connected') {
      this.blockedLeakAttempts += 1;
      throw new FailClosedBlockedError('Blocked: tunnel offline. 0 packets sent.', this.blockedLeakAttempts);
    }
  }

  private async prepare(method: string, params: unknown[]) {
    const raw = JSON.stringify({ jsonrpc: '2.0', id: this.rpcId++, method, params });
    const padded = padJsonRpcBody(raw, UNIFORM_BLOCK_BYTES);
    const jitterMs = computePoissonJitterMs(this.rpcId + raw.length);
    const hash = await sha256Hex(padded.body);
    this.lastEnvelopeBytes = padded.paddedBytes;
    this.lastJitterMs = jitterMs;
    this.lastEnvelopeHash = hash;
    return { padded, jitterMs, hash };
  }

  async rpcCall(method: string, params: unknown[]): Promise<unknown> {
    this.assertFailClosed();
    const { padded, jitterMs } = await this.prepare(method, params);
    if (this.applyJitter) await new Promise((r) => setTimeout(r, jitterMs));

    let fetcher: FetchLike;
    if (this.mode === 'live-nym' && this.liveMixFetch) {
      fetcher = this.liveMixFetch;
    } else if (this.mode === 'demo-direct') {
      this.clearnetLeaks += 1; // demo mode is a direct request: count it honestly
      fetcher = globalThis.fetch.bind(globalThis);
    } else {
      this.blockedLeakAttempts += 1;
      throw new FailClosedBlockedError('Blocked: no tunnel selected. 0 packets sent.', this.blockedLeakAttempts);
    }

    const resp = await fetcher(this.rpcUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: padded.body, // the padded body IS what goes on the wire
    });
    if (!resp.ok) throw new Error(`RPC HTTP ${resp.status}`);
    const json = (await resp.json()) as { result?: unknown; error?: { message: string } };
    if (json.error) throw new Error(json.error.message);
    return json.result;
  }

  /** Compares the IP a server sees directly vs through Nym. Proof is only true in live-nym mode. */
  async proveExitIp(): Promise<IpProof> {
    const direct = (await (await globalThis.fetch(IP_ECHO_URL)).json()) as { ip: string };
    if (this.mode !== 'live-nym' || !this.liveMixFetch) {
      return { mode: this.mode, directIp: direct.ip, nymIp: null, hidden: false };
    }
    this.assertFailClosed();
    const viaNym = (await (await this.liveMixFetch(IP_ECHO_URL)).json()) as { ip: string };
    return { mode: this.mode, directIp: direct.ip, nymIp: viaNym.ip, hidden: viaNym.ip !== direct.ip };
  }

  /** Dry-run only: builds the padded eth_sendRawTransaction body. Nothing is broadcast. */
  async dryRunRelaySignedTx(signedRawTx: string): Promise<{
    txValidFormat: boolean;
    envelopeBytes: number;
    jitterMs: number;
    envelopeHash: string;
    route: string;
  }> {
    this.assertFailClosed();
    const trimmed = signedRawTx.trim();
    if (!/^0x[0-9a-fA-F]{40,}$/.test(trimmed)) {
      throw new Error('Please paste a valid signed raw hex transaction starting with 0x.');
    }
    const { padded, jitterMs, hash } = await this.prepare('eth_sendRawTransaction', [trimmed]);
    return {
      txValidFormat: true,
      envelopeBytes: padded.paddedBytes,
      jitterMs,
      envelopeHash: hash,
      route: this.mode === 'live-nym' ? 'Nym mixnet' : 'Direct (demo, IP not hidden)',
    };
  }
}
