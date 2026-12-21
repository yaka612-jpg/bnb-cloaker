import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_DEMO_WALLET, BSC_DEFAULT_RPC, fetchBscPortfolioBatched } from '../src/engine/bscMulticall.js';
import {
  FailClosedBlockedError,
  NymFailClosedTransport,
  UNIFORM_BLOCK_BYTES,
  computePoissonJitterMs,
  padJsonRpcBody,
  unpadJsonRpcBody,
} from '../src/engine/mixnetTransport.js';
import { buildPrivacySummary, computeShannonEntropyBits } from '../src/engine/privacyMetrics.js';

const noJitter = { applyJitter: false };

describe('BNB Cloaker — Nym transport, padding, fail-closed, BSC Multicall3', () => {
  it('1. pads small JSON-RPC bodies to exactly 2048 bytes and stays valid JSON', () => {
    const raw = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] });
    const p = padJsonRpcBody(raw, UNIFORM_BLOCK_BYTES);
    assert.equal(new TextEncoder().encode(p.body).byteLength, 2048);
    assert.deepEqual(JSON.parse(p.body), JSON.parse(raw)); // RPC nodes can parse it as-is
    assert.equal(unpadJsonRpcBody(p.body), raw);
  });

  it('2. pads larger bodies to exact 2048-byte multiples', () => {
    const large = JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'eth_sendRawTransaction', params: ['0x' + 'ab'.repeat(1200)] });
    const p = padJsonRpcBody(large, UNIFORM_BLOCK_BYTES);
    assert.equal(p.paddedBytes % UNIFORM_BLOCK_BYTES, 0);
    assert.ok(p.blockMultiple >= 2);
    assert.equal(new TextEncoder().encode(p.body).byteLength, p.paddedBytes);
  });

  it('3. unpad rejects invalid JSON', () => {
    assert.throws(() => unpadJsonRpcBody('{"bad":'));
  });

  it('4. a fresh transport is NOT connected and blocks everything', async () => {
    const t = new NymFailClosedTransport(BSC_DEFAULT_RPC, noJitter);
    await assert.rejects(() => t.rpcCall('eth_chainId', []), FailClosedBlockedError);
    const st = t.getState();
    assert.equal(st.mode, 'none');
    assert.equal(st.clearnetLeaks, 0);
    assert.equal(st.blockedLeakAttempts, 1);
  });

  it('5. kill-switch blocks reads and tx relay after a tunnel drop', async () => {
    const t = new NymFailClosedTransport(BSC_DEFAULT_RPC, noJitter);
    await t.connect({ live: false });
    t.simulateTunnelDrop();
    await assert.rejects(() => t.rpcCall('eth_chainId', []), FailClosedBlockedError);
    await assert.rejects(() => t.dryRunRelaySignedTx('0x' + '11'.repeat(64)), FailClosedBlockedError);
    assert.equal(t.getState().blockedLeakAttempts, 2);
    assert.equal(t.getState().clearnetLeaks, 0);
  });

  it('6. @nymproject/mix-fetch SDK exports are wired', () => {
    const sdk = NymFailClosedTransport.getSdkExports();
    assert.equal(sdk.hasCreateMixFetch, true);
    assert.equal(sdk.hasDisconnectMixTunnel, true);
    assert.equal(sdk.hasGetTunnelState, true);
  });

  it('7. dry-run relay builds a padded body, reports route honestly, broadcasts nothing', async () => {
    const t = new NymFailClosedTransport(BSC_DEFAULT_RPC, noJitter);
    await t.connect({ live: false });
    const res = await t.dryRunRelaySignedTx('0x' + 'ab'.repeat(80));
    assert.equal(res.envelopeBytes % 2048, 0);
    assert.match(res.envelopeHash, /^0x[0-9a-f]{64}$/);
    assert.match(res.route, /Direct/); // demo mode must not claim Nym
  });

  it('8. jitter stays in bounds', () => {
    for (let i = 1; i <= 25; i++) {
      const ms = computePoissonJitterMs(i);
      assert.ok(ms >= 15 && ms <= 650, `jitter out of bounds: ${ms}`);
    }
  });

  it('9. privacy summary never claims IP privacy in demo or offline mode', () => {
    assert.equal(computeShannonEntropyBits([1, 1, 1, 1]), 2);
    const base = { separateCalls: 5, batchedCalls: 1, packetBytes: 2048, blockedAttempts: 0, directRequests: 1 };
    const demo = buildPrivacySummary({ ...base, mode: 'demo-direct' }).bullets.join(' ');
    assert.match(demo, /NOT hidden/);
    const off = buildPrivacySummary({ ...base, mode: 'none' }).bullets.join(' ');
    assert.match(off, /blocked/i);
    const live = buildPrivacySummary({ ...base, mode: 'live-nym', directRequests: 0 }).bullets.join(' ');
    assert.match(live, /Nym/);
  });

  it('10. live BSC Mainnet read: padded body is accepted by the node and merged into 1 call', async () => {
    const t = new NymFailClosedTransport(BSC_DEFAULT_RPC, noJitter);
    await t.connect({ live: false }); // demo mode: Node has no browser tunnel
    const snap = await fetchBscPortfolioBatched(DEFAULT_DEMO_WALLET, (m, p) => t.rpcCall(m, p));
    assert.equal(snap.chainId, 56);
    assert.equal(snap.rpcCallsBatched, 5);
    assert.equal(snap.rpcCallsSent, 1);
    assert.ok(snap.bnbUsdPrice > 50 && snap.bnbUsdPrice < 10000, `unexpected BNB price: ${snap.bnbUsdPrice}`);
    assert.equal(t.getState().lastEnvelopeBytes % UNIFORM_BLOCK_BYTES, 0);
    assert.equal(t.getState().clearnetLeaks, 1); // demo mode is counted as a direct request
  });
});
