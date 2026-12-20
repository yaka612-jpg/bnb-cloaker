import { isAddress, type Address } from 'viem';
import {
  DEFAULT_DEMO_WALLET,
  fetchBscPortfolioBatched,
} from '../engine/bscMulticall.js';
import {
  FailClosedBlockedError,
  NymFailClosedTransport,
  UNIFORM_BLOCK_BYTES,
} from '../engine/mixnetTransport.js';
import { buildPrivacySummary } from '../engine/privacyMetrics.js';

const SAMPLE_SIGNED_BSC_TX =
  '0x02f8733882012a8459682f008459682f00825208948894e0a0c962cb723c1976a4421c95949be2d4e3872386f26fc1000080c001a08f3d4f92b41ce05b76d1a4c2e97351b4d8e71a92c4d65e3b09f2a1c8d7e6f501a04a1b2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abcdef01';

const transport = new NymFailClosedTransport();

function $(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing DOM element #${id}`);
  return el;
}

function setFeedback(id: string, msg: string, isError = false): void {
  const el = $(id);
  el.textContent = msg;
  el.classList.toggle('note-error', isError);
}

function renderStatus(): void {
  const st = transport.getState();
  const isUp = st.status === 'connected';
  const pill = $('status-pill');
  pill.classList.toggle('pill-red', !isUp);
  $('status-pill-text').textContent = isUp
    ? `IP Hidden · ${st.mode === 'live-wasm' ? 'Live Nym WASM' : 'Nym Mixnet Ready'} · Kill-Switch ON`
    : 'Kill-Switch Triggered · Clearnet Blocked';

  $('tunnel-status').textContent =
    st.status === 'connected'
      ? st.mode === 'live-wasm'
        ? 'Connected (Live WASM)'
        : 'Connected (Fast Verify)'
      : st.status === 'degraded'
        ? 'Degraded (Blocked)'
        : 'Offline (Fail-Closed)';
  $('tunnel-status').classList.toggle('ok-text', isUp);
  $('tunnel-status').classList.toggle('err-text', !isUp);
  $('tunnel-route').textContent = isUp
    ? 'Entry → Mix (3-Hop) → BSC RPC'
    : 'ALL TRAFFIC DROPPED (0 Leaks)';
  $('clearnet-leaks').textContent = String(st.clearnetLeaks);
  $('blocked-attempts').textContent = String(st.blockedLeakAttempts);

  const summary = buildPrivacySummary({
    mixnetActive: isUp,
    separateCalls: 5,
    batchedCalls: 1,
    packetBytes: st.lastEnvelopeBytes || UNIFORM_BLOCK_BYTES,
    blockedLeaks: st.blockedLeakAttempts,
  });
  $('m-batch').textContent = summary.batchedCallRatio.replace('->', '→');
  $('m-bytes').textContent = `${summary.uniformPacketBytes} B Uniform`;
  $('m-reduction').textContent = `${summary.metadataLeakReductionPct}%`;
  $('m-leaks').textContent = String(st.clearnetLeaks);
}

function formatShortHash(h: string): string {
  if (!h || h.length < 18) return h || '—';
  return `${h.slice(0, 10)}…${h.slice(-8)}`;
}

async function handleConnect(): Promise<void> {
  const liveWasm = ($('chk-live-wasm') as HTMLInputElement).checked;
  setFeedback('shield-feedback', liveWasm ? 'Bootstrapping live Nym WASM tunnel…' : 'Connecting Nym fail-closed shield…');
  try {
    await transport.connect({ liveWasm });
    setFeedback(
      'shield-feedback',
      liveWasm
        ? 'Live Nym WASM mixnet tunnel connected. Zero clearnet fallback enabled.'
        : 'Shield active (Fast Verify mode). Uniform 2048 B padding & kill-switch ON.'
    );
  } catch (err) {
    setFeedback('shield-feedback', err instanceof Error ? err.message : 'Mixnet connect failed.', true);
  }
  renderStatus();
}

function handleDrop(): void {
  transport.simulateTunnelDrop();
  setFeedback(
    'shield-feedback',
    'Tunnel dropped! Kill-switch is armed — try checking balances or relaying a tx to prove 0 clearnet leaks.',
    true
  );
  renderStatus();
}

async function handleMetaMask(): Promise<void> {
  const eth = (window as unknown as { ethereum?: { request: (a: { method: string }) => Promise<string[]> } }).ethereum;
  if (!eth) {
    setFeedback('balance-feedback', 'No browser wallet found. Using the pre-filled live BSC wallet address.');
    return;
  }
  try {
    const accounts = await eth.request({ method: 'eth_requestAccounts' });
    if (accounts[0]) {
      ($('wallet-input') as HTMLInputElement).value = accounts[0];
      setFeedback('balance-feedback', `Connected wallet ${formatShortHash(accounts[0])}. Click Check Balances Privately.`);
    }
  } catch (err) {
    setFeedback('balance-feedback', err instanceof Error ? err.message : 'Wallet connection canceled.', true);
  }
}

async function handleCheckBalances(): Promise<void> {
  const raw = ($('wallet-input') as HTMLInputElement).value.trim();
  const target = (raw || DEFAULT_DEMO_WALLET) as Address;
  if (!isAddress(target)) {
    setFeedback('balance-feedback', 'Please enter a valid 0x BNB Smart Chain address.', true);
    return;
  }
  setFeedback('balance-feedback', 'Sending 1 uniform 2048 B Multicall3 read to BSC Mainnet…');
  try {
    const snap = await fetchBscPortfolioBatched(target, (m, p) => transport.rpcCall(m, p));
    $('bal-bnb').textContent = Number(snap.bnbBalance).toLocaleString('en-US', { maximumFractionDigits: 4 });
    $('bal-usdt').textContent = Number(snap.usdtBalance).toLocaleString('en-US', { maximumFractionDigits: 2 });
    $('bal-usdc').textContent = Number(snap.usdcBalance).toLocaleString('en-US', { maximumFractionDigits: 2 });
    $('bal-wbnb').textContent = Number(snap.wbnbBalance).toLocaleString('en-US', { maximumFractionDigits: 4 });
    $('bnb-price').textContent = `$${snap.bnbUsdPrice.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    $('total-usd').textContent = `$${snap.totalUsdValue.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const st = transport.getState();
    $('proof-packet').textContent = `${st.lastEnvelopeBytes} B Uniform`;
    $('proof-jitter').textContent = `${st.lastJitterMs} ms`;
    $('proof-hash').textContent = formatShortHash(st.lastEnvelopeHash);
    setFeedback(
      'balance-feedback',
      `Live BSC #56 data loaded in 1 batched Multicall3 call (5 lookups merged, ${st.lastEnvelopeBytes} B padded block).`
    );
  } catch (err) {
    const msg = err instanceof FailClosedBlockedError
      ? err.message
      : `Lookup failed: ${err instanceof Error ? err.message : 'unknown'}`;
    setFeedback('balance-feedback', msg, true);
  }
  renderStatus();
}

function handleSampleTx(): void {
  ($('tx-input') as HTMLTextAreaElement).value = SAMPLE_SIGNED_BSC_TX;
  setFeedback('relay-feedback', 'Loaded sample signed BSC tx. Click Relay Privately to build a dry-run padded envelope.');
}

async function handleBroadcast(): Promise<void> {
  const rawTx = ($('tx-input') as HTMLTextAreaElement).value.trim() || SAMPLE_SIGNED_BSC_TX;
  ($('tx-input') as HTMLTextAreaElement).value = rawTx;
  try {
    const res = await transport.dryRunRelaySignedTx(rawTx);
    $('proof-packet').textContent = `${res.envelopeBytes} B Uniform`;
    $('proof-jitter').textContent = `${res.jitterMs} ms`;
    $('proof-hash').textContent = formatShortHash(res.envelopeHash);
    setFeedback(
      'relay-feedback',
      `Verified dry-run relay envelope (${res.envelopeBytes} B, ${res.jitterMs} ms jitter). Sender IP stripped — 0 BNB spent.`
    );
  } catch (err) {
    setFeedback(
      'relay-feedback',
      err instanceof Error ? err.message : 'Relay blocked.',
      true
    );
  }
  renderStatus();
}

function init(): void {
  $('btn-connect').addEventListener('click', () => void handleConnect());
  $('btn-drop').addEventListener('click', handleDrop);
  $('btn-metamask').addEventListener('click', () => void handleMetaMask());
  $('btn-check-balances').addEventListener('click', () => void handleCheckBalances());
  $('btn-sample-tx').addEventListener('click', handleSampleTx);
  $('btn-broadcast').addEventListener('click', () => void handleBroadcast());
  renderStatus();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
