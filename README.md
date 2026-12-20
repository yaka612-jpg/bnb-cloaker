# BNB Cloaker

Hide your IP when checking BNB balances or sending transactions.

Built for the **BNB Chain Privacy Hackathon — Nym Track**.

## What It Does
- Routes BNB Chain wallet calls through the 3-hop Nym mixnet (`@nymproject/mix-fetch`).
- Merges 5 balance and price checks into 1 single batched call (`Multicall3` on BSC Mainnet).
- Blocks all traffic automatically if the mixnet disconnects — zero clearnet IP leaks.

## Problem Solved
- Normal wallets send your home IP address straight to public RPC nodes.
- Nodes can link your IP address directly to your BNB wallet and balances.
- BNB Cloaker removes your IP metadata and pads packet sizes so observers cannot track reads.

## Live App
- Open in browser: https://yaka612-jpg.github.io/bnb-cloaker/

## 3-Step Usage
- **Step 1 — IP Shield & Kill-Switch**: Keep the shield ON. Click **Simulate Tunnel Drop** anytime to verify 0 clearnet leaks.
- **Step 2 — Private BNB Balance Check**: Enter any BSC address (or connect MetaMask) and click **Check Balances Privately**.
- **Step 3 — Private Signed Tx Relay**: Paste a signed raw BSC tx (or load the sample dry-run tx) and click **Relay Privately**.

## How Privacy Works Under the Hood
- Uses `@nymproject/mix-fetch` for 3-hop Sphinx mixnet transport.
- Uses `Multicall3` (`0xcA11bde05977b3631167028862bE2a173976CA11`) + Chainlink `BNB/USD` (`0x0567F2323251f0Aab15c8dFb1967E4e8A7D42aeE`) on BSC Mainnet (`Chain ID 56`).
- Pads outgoing JSON-RPC payloads to uniform `2048`-byte multiples and adds bounded Poisson timing jitter.
- Enforces a fail-closed kill-switch: no fallback to clearnet `fetch` is permitted while the shield is active.

## Run & Verify Locally
```bash
npm install
npm run verify
```
- `npm run verify` runs TypeScript typecheck, browser bundling, and 10 automated tests (including live BSC Mainnet `Multicall3` reads and fail-closed kill-switch checks).
- Note: Fast-verify mode checks real BSC Mainnet data while keeping padding and kill-switch checks active; toggle **Attempt live browser WASM gateway bootstrap** to initialize a live browser mixnet tunnel via `@nymproject/mix-fetch`.

## Screenshots
![IP Shield Ready](./docs/screenshots/01_shield_ready.png)
![Live BSC Multicall](./docs/screenshots/02_live_bsc_multicall.png)
![Private Tx Relay](./docs/screenshots/03_private_tx_relay.png)
![Fail-Closed Kill-Switch](./docs/screenshots/04_fail_closed_killswitch.png)
![Reconnected Zero Leaks](./docs/screenshots/05_reconnected_zero_leaks.png)
