import { isAddress, type Address } from 'viem';
import { DEFAULT_DEMO_WALLET, fetchBscPortfolioBatched } from '../engine/bscMulticall.js';
import { FailClosedBlockedError, NymFailClosedTransport, type IpProof } from '../engine/mixnetTransport.js';

const SAMPLE_SIGNED_BSC_TX =
  '0x02f8733882012a8459682f008459682f00825208948894e0a0c962cb723c1976a4421c95949be2d4e3872386f26fc1000080c001a08f3d4f92b41ce05b76d1a4c2e97351b4d8e71a92c4d65e3b09f2a1c8d7e6f501a04a1b2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abcdef01';

const transport = new NymFailClosedTransport();
let lastIpProof: IpProof | null = null;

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

function shortHex(h: string): string {
  if (!h || h.length < 18) return h || '—';
  return `${h.slice(0, 10)}…${h.slice(-8)}`;
}

/** Public screenshots/videos must not leak the user's real IP: show only the first two parts. */
function maskIp(ip: string): string {
  const v4 = ip.split('.');
  if (v4.length === 4) return `${v4[0]}.${v4[1]}.•••.•••`;
  return ip.slice(0, 9) + '…';
}

function renderStatus(): void {
  const st = transport.getState();
  const live = st.status === 'connected' && st.mode === 'live-nym';
  const demo = st.status === 'connected' && st.mode === 'demo-direct';

  const pill = $('status-pill');
  pill.classList.toggle('pill-red', !live && !demo);
  pill.classList.toggle('pill-amber', demo);
  $('status-pill-text').textContent = live
    ? 'IP Hidden · Live Nym Mixnet · Kill-Switch ON'
    : demo
      ? 'DEMO MODE · IP NOT hidden'
      : st.status === 'connecting'
        ? 'Connecting to Nym…'
        : 'Not connected · All traffic blocked';

  const tunnel = $('tunnel-status');
  tunnel.textContent = live
    ? 'Connected (Live Nym)'
    : demo
      ? 'Demo (direct, no Nym)'
      : st.status === 'connecting'
        ? 'Connecting…'
        : 'Offline (fail-closed)';
  tunnel.classList.toggle('ok-text', live);
  tunnel.classList.toggle('err-text', !live && !demo);

  $('tunnel-route').textContent = live
    ? 'You → Nym mixnet → BSC RPC'
    : demo
      ? 'You → BSC RPC (direct)'
      : 'All traffic blocked';

  const leaks = $('clearnet-leaks');
  leaks.textContent = String(st.clearnetLeaks);
  leaks.classList.toggle('ok-text', st.clearnetLeaks === 0);
  leaks.classList.toggle('err-text', st.clearnetLeaks > 0);
  $('blocked-attempts').textContent = String(st.blockedLeakAttempts);

  $('m-mode').textContent = live ? 'Live Nym' : demo ? 'Demo (direct)' : 'Not connected';
  $('m-bytes').textContent = st.lastEnvelopeBytes ? `${st.lastEnvelopeBytes} B (padded)` : '—';
  $('m-ipproof').textContent = lastIpProof ? (lastIpProof.hidden ? 'IP hidden ✔' : 'Not proven') : 'Not run';
}

async function handleConnect(): Promise<void> {
  const demo = ($('chk-demo') as HTMLInputElement).checked;
  if (demo) {
    await transport.connect({ live: false });
    setFeedback('shield-feedback', 'Demo mode: requests go direct. Your IP is NOT hidden.', true);
    renderStatus();
    return;
  }
  setFeedback('shield-feedback', 'Starting Nym tunnel… about 15 seconds.');
  $('status-pill-text').textContent = 'Connecting to Nym…';
  const t0 = Date.now();
  try {
    await transport.connect({ live: true });
    setFeedback(
      'shield-feedback',
      `Nym tunnel ready in ${Math.round((Date.now() - t0) / 1000)}s. Click "Show My IP vs Nym IP" to prove it.`
    );
  } catch (err) {
    setFeedback('shield-feedback', err instanceof Error ? err.message : 'Nym connect failed.', true);
  }
  renderStatus();
}

async function handleIpProof(): Promise<void> {
  setFeedback('shield-feedback', 'Checking the IP that a server sees…');
  try {
    const proof = await transport.proveExitIp();
    lastIpProof = proof;
    $('ip-direct').textContent = `${maskIp(proof.directIp)} (masked)`;
    $('ip-nym').textContent = proof.nymIp ?? 'n/a (not in live Nym mode)';
    const verdict = $('ip-verdict');
    verdict.textContent = proof.hidden ? 'Different IP ✔ hidden' : 'Not proven';
    verdict.classList.toggle('ok-text', proof.hidden);
    verdict.classList.toggle('err-text', !proof.hidden);
    setFeedback(
      'shield-feedback',
      proof.hidden
        ? 'A server sees the Nym exit IP, not your home IP.'
        : 'Connect in live Nym mode first to run the proof.',
      !proof.hidden
    );
  } catch (err) {
    const msg = err instanceof FailClosedBlockedError ? err.message : `IP check failed: ${err instanceof Error ? err.message : 'unknown'}`;
    setFeedback('shield-feedback', msg, true);
  }
  renderStatus();
}

function handleDrop(): void {
  transport.simulateTunnelDrop();
  setFeedback('shield-feedback', 'Tunnel dropped. Try a balance check: it will be blocked, nothing is sent.', true);
  renderStatus();
}

async function handleMetaMask(): Promise<void> {
  const eth = (window as unknown as { ethereum?: { request: (a: { method: string }) => Promise<string[]> } }).ethereum;
  if (!eth) {
    setFeedback('balance-feedback', 'No browser wallet found. Using the pre-filled address.');
    return;
  }
  try {
    const accounts = await eth.request({ method: 'eth_requestAccounts' });
    if (accounts[0]) {
      ($('wallet-input') as HTMLInputElement).value = accounts[0];
      setFeedback('balance-feedback', `Wallet ${shortHex(accounts[0])} loaded. Click Check Balances Privately.`);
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
  setFeedback('balance-feedback', 'Sending 1 padded Multicall3 request to BSC Mainnet…');
  try {
    const snap = await fetchBscPortfolioBatched(target, (m, p) => transport.rpcCall(m, p));
    $('bal-bnb').textContent = Number(snap.bnbBalance).toLocaleString('en-US', { maximumFractionDigits: 4 });
    $('bal-usdt').textContent = Number(snap.usdtBalance).toLocaleString('en-US', { maximumFractionDigits: 2 });
    $('bal-usdc').textContent = Number(snap.usdcBalance).toLocaleString('en-US', { maximumFractionDigits: 2 });
    $('bal-wbnb').textContent = Number(snap.wbnbBalance).toLocaleString('en-US', { maximumFractionDigits: 4 });
    $('bnb-price').textContent = `$${snap.bnbUsdPrice.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    $('total-usd').textContent = `$${snap.totalUsdValue.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const st = transport.getState();
    const via = st.mode === 'live-nym' ? 'through Nym' : 'DIRECT (demo, IP not hidden)';
    setFeedback('balance-feedback', `Live BSC #56 data in 1 request ${via}. Padded body: ${st.lastEnvelopeBytes} B.`, st.mode !== 'live-nym');
  } catch (err) {
    const msg = err instanceof FailClosedBlockedError ? err.message : `Lookup failed: ${err instanceof Error ? err.message : 'unknown'}`;
    setFeedback('balance-feedback', msg, true);
  }
  renderStatus();
}

function handleSampleTx(): void {
  ($('tx-input') as HTMLTextAreaElement).value = SAMPLE_SIGNED_BSC_TX;
  setFeedback('relay-feedback', 'Sample test value loaded. Click Build Private Request.');
}

async function handleBroadcast(): Promise<void> {
  const rawTx = ($('tx-input') as HTMLTextAreaElement).value.trim() || SAMPLE_SIGNED_BSC_TX;
  ($('tx-input') as HTMLTextAreaElement).value = rawTx;
  try {
    const res = await transport.dryRunRelaySignedTx(rawTx);
    $('proof-route').textContent = res.route;
    $('proof-packet').textContent = `${res.envelopeBytes} B`;
    $('proof-jitter').textContent = `up to ${res.jitterMs} ms`;
    $('proof-hash').textContent = shortHex(res.envelopeHash);
    setFeedback('relay-feedback', `Dry-run OK via ${res.route}. Padded to ${res.envelopeBytes} B. Nothing was broadcast.`);
  } catch (err) {
    setFeedback('relay-feedback', err instanceof Error ? err.message : 'Blocked.', true);
  }
  renderStatus();
}

function init(): void {
  $('btn-connect').addEventListener('click', () => void handleConnect());
  $('btn-ip-proof').addEventListener('click', () => void handleIpProof());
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
