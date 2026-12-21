# BNB Cloaker

Check BNB Chain balances without showing your home IP to the RPC node.

Built for the **BNB Chain Privacy Hackathon — Nym Track**.

## What It Does
- Sends BNB Chain RPC requests through the **Nym mixnet** (`@nymproject/mix-fetch`, runs in your browser).
- Merges 5 lookups (BNB, USDT, USDC, WBNB, BNB/USD price) into **1 request** using `Multicall3` on BSC Mainnet.
- Pads every request body to a fixed **2048-byte block** and adds a short random delay.
- **Fail-closed**: if the tunnel is not connected or drops, nothing is sent.

## Proof Inside The App
- Button **"Show My IP vs Nym IP"** compares the IP a server sees directly vs through Nym.
- Example from a real run: direct IP `49.130.x.x`, Nym exit IP `54.37.231.74` (different = hidden).
- Your real IP is masked on screen.

## Live App
- https://yaka612-jpg.github.io/bnb-cloaker/

## How To Use
- **1.** Click **Connect Nym Mixnet** (about 15 seconds the first time).
- **2.** Click **Show My IP vs Nym IP**.
- **3.** Click **Check Balances Privately**.
- Optional **Demo mode** sends directly (IP is NOT hidden). The app says so in amber.

## Honest Limits
- Step 3 (private tx relay) is a **dry-run**: it builds the padded request but never broadcasts.
- Padding hides request size from the network. It does not make you anonymous if you reuse the same wallet address everywhere.
- The first load is large (about 17 MB) because the Nym WASM client is bundled.

## Run And Verify
```bash
npm install
npm run verify        # typecheck + build + 10 tests (live BSC Mainnet read)
npm run verify:live   # real Chrome run: Nym connect, IP proof, balance via Nym, kill-switch
```

## Screenshots
![Not connected](./docs/screenshots/01_not_connected_blocked.png)
![Nym connected](./docs/screenshots/02_nym_connected.png)
![IP proof](./docs/screenshots/03_ip_proof.png)
![Balance via Nym](./docs/screenshots/04_balance_via_nym.png)
![Kill-switch](./docs/screenshots/05_kill_switch.png)
