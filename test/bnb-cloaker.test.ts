import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_DEMO_WALLET,
  BSC_DEFAULT_RPC,
  fetchBscPortfolioBatched,
} from '../src/engine/bscMulticall.js';
import {
  FailClosedBlockedError,
  NymFailClosedTransport,
  UNIFORM_BLOCK_BYTES,
  computePoissonJitterMs,
  padRpcEnvelope,
  unpadRpcEnvelope,
} from '../src/engine/mixnetTransport.js';
import {
  buildPrivacySummary,
  computeMetadataLeakReductionPct,
  computeShannonEntropyBits,
} from '../src/engine/privacyMetrics.js';

describe('BNB Cloaker — Nym Mixnet Transport & BSC Multicall3', () => {
  it('1. pads small JSON-RPC calls to exact 2048-byte uniform blocks', () => {
    const raw = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] });
    const env = padRpcEnvelope(raw, UNIFORM_BLOCK_BYTES);
    assert.equal(env.paddedBytes, 2048);
    assert.equal(env.blockMultiple, 1);
    assert.equal(unpadRpcEnvelope(env.encoded), raw);
  });

  it('2. pads larger payloads to exact 2048-byte multiples', () => {
    const large = JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'eth_sendRawTransaction', params: ['0x' + 'ab'.repeat(1200)] });
    const env = padRpcEnvelope(large, UNIFORM_BLOCK_BYTES);
    assert.equal(env.paddedBytes % UNIFORM_BLOCK_BYTES, 0);
    assert.ok(env.blockMultiple >= 2);
    assert.equal(unpadRpcEnvelope(env.encoded), large);
  });

  it('3. unpad rejects invalid envelopes', () => {
    assert.throws(() => unpadRpcEnvelope('{"bad":true}'));
  });

  it('4. fail-closed kill-switch blocks 100% of RPC requests when mixnet drops', async () => {
    const transport = new NymFailClosedTransport(BSC_DEFAULT_RPC);
    transport.simulateTunnelDrop();
    await assert.rejects(
      () => transport.rpcCall('eth_chainId', []),
      (err: unknown) => err instanceof FailClosedBlockedError && err.clearnetLeaks === 0
    );
    const st = transport.getState();
    assert.equal(st.clearnetLeaks, 0);
    assert.equal(st.blockedLeakAttempts, 1);
  });

  it('5. fail-closed kill-switch blocks signed tx relay when offline', async () => {
    const transport = new NymFailClosedTransport(BSC_DEFAULT_RPC);
    transport.simulateTunnelDrop();
    await assert.rejects(
      () => transport.dryRunRelaySignedTx('0x' + '11'.repeat(64)),
      FailClosedBlockedError
    );
    assert.equal(transport.getState().blockedLeakAttempts, 1);
    assert.equal(transport.getState().clearnetLeaks, 0);
  });

  it('6. @nymproject/mix-fetch SDK exports are wired cleanly', () => {
    const sdk = NymFailClosedTransport.getSdkExports();
    assert.equal(sdk.hasCreateMixFetch, true);
    assert.equal(sdk.hasDisconnectMixTunnel, true);
    assert.equal(sdk.hasGetTunnelState, true);
  });

  it('7. dry-run signed tx relay generates uniform envelope & strips IP metadata', async () => {
    const transport = new NymFailClosedTransport(BSC_DEFAULT_RPC);
    const res = await transport.dryRunRelaySignedTx('0x' + 'ab'.repeat(80));
    assert.equal(res.txValidFormat, true);
    assert.equal(res.envelopeBytes, 2048);
    assert.ok(res.jitterMs >= 15 && res.jitterMs <= 650);
    assert.match(res.envelopeHash, /^0x[0-9a-f]{64}$/);
    assert.equal(res.senderIpHeader, 'NONE (Stripped)');
  });

  it('8. Poisson timing jitter stays inside strict bounds', () => {
    for (let i = 1; i <= 25; i++) {
      const ms = computePoissonJitterMs(i);
      assert.ok(ms >= 15 && ms <= 650, `jitter out of bounds: ${ms}`);
    }
  });

  it('9. Shannon entropy & leak reduction metrics stay sane', () => {
    const bits = computeShannonEntropyBits([1, 1, 1, 1]);
    assert.equal(bits, 2);
    const reduction = computeMetadataLeakReductionPct(5, 1, 3);
    assert.ok(reduction > 90 && reduction < 100);
    const summary = buildPrivacySummary({
      mixnetActive: true,
      separateCalls: 5,
      batchedCalls: 1,
      packetBytes: 2048,
      blockedLeaks: 0,
    });
    assert.equal(summary.bullets.length, 3);
  });

  it('10. live BSC Mainnet (#56) Multicall3 batched lookup reads balances & BNB/USD price in 1 call', async () => {
    const transport = new NymFailClosedTransport(BSC_DEFAULT_RPC);
    const snap = await fetchBscPortfolioBatched(DEFAULT_DEMO_WALLET, (m, p) => transport.rpcCall(m, p));
    assert.equal(snap.chainId, 56);
    assert.equal(snap.rpcCallsBatched, 5);
    assert.equal(snap.rpcCallsSent, 1);
    assert.ok(snap.bnbUsdPrice > 50 && snap.bnbUsdPrice < 10000, `unexpected BNB price: ${snap.bnbUsdPrice}`);
    assert.ok(Number(snap.bnbBalance) >= 0);
    assert.ok(Number(snap.totalUsdValue) >= 0);
    assert.equal(transport.getState().lastEnvelopeBytes % UNIFORM_BLOCK_BYTES, 0);
    assert.ok(transport.getState().lastEnvelopeBytes >= UNIFORM_BLOCK_BYTES);
  });
});
