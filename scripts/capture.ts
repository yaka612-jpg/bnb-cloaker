import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const root = path.resolve('docs');
const outDir = path.join(root, 'screenshots');
fs.mkdirSync(outDir, { recursive: true });

const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  const filePath = path.join(root, urlPath === '/' ? 'index.html' : urlPath);
  if (!filePath.startsWith(root) || !fs.existsSync(filePath)) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  const ext = path.extname(filePath);
  res.writeHead(200, { 'Content-Type': mime[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
});

await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
const port = (server.address() as { port: number }).port;
const baseUrl = `http://127.0.0.1:${port}/`;

const browser = await chromium.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  args: ['--no-sandbox', '--disable-gpu-sandbox'],
});

try {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(baseUrl, { waitUntil: 'networkidle' });

  // 1. Landing state (IP Shield Ready)
  await page.screenshot({ path: path.join(outDir, '01_shield_ready.png') });

  // 2. Live BSC Mainnet (#56) Multicall3 batched lookup
  await page.click('#btn-check-balances');
  await page.waitForFunction(() => {
    const el = document.getElementById('bnb-price');
    return el && el.textContent && el.textContent.startsWith('$');
  }, { timeout: 15000 });
  await page.screenshot({ path: path.join(outDir, '02_live_bsc_multicall.png') });

  // 3. Dry-run signed tx relay with uniform 2048 B padded envelope
  await page.click('#btn-sample-tx');
  await page.click('#btn-broadcast');
  await page.waitForFunction(() => {
    const el = document.getElementById('proof-hash');
    return el && el.textContent && el.textContent.startsWith('0x');
  }, { timeout: 10000 });
  await page.screenshot({ path: path.join(outDir, '03_private_tx_relay.png') });

  // 4. Simulate Tunnel Drop -> Fail-Closed Kill-Switch Triggered & blocks balance read
  await page.click('#btn-drop');
  await page.click('#btn-check-balances');
  await page.waitForFunction(() => {
    const el = document.getElementById('blocked-attempts');
    return el && Number(el.textContent) >= 1;
  }, { timeout: 5000 });
  await page.screenshot({ path: path.join(outDir, '04_fail_closed_killswitch.png') });

  // 5. Reconnect shield & confirm 0 clearnet leaks
  await page.click('#btn-connect');
  await page.waitForFunction(() => {
    const el = document.getElementById('status-pill');
    return el && !el.classList.contains('pill-red');
  }, { timeout: 5000 });
  await page.screenshot({ path: path.join(outDir, '05_reconnected_zero_leaks.png') });

  if (errors.length > 0) {
    console.error('PAGE_ERRORS:', errors);
    process.exitCode = 1;
  } else {
    console.log('CAPTURED_5_SCREENSHOTS:', outDir);
  }
} finally {
  await browser.close();
  server.close();
}
