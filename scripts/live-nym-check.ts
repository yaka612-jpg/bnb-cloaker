import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

/**
 * Real end-to-end check in Chrome: connects the live Nym tunnel, proves the exit IP differs,
 * runs a balance check THROUGH Nym, then checks the kill-switch. Exits non-zero on any failure.
 * Usage: npx tsx scripts/live-nym-check.ts [--shots]   (--shots writes docs/screenshots/*.png)
 */
const shots = process.argv.includes('--shots');
const root = path.resolve('docs');
const outDir = path.join(root, 'screenshots');
fs.mkdirSync(outDir, { recursive: true });
const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
};
const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  const filePath = path.join(root, urlPath === '/' ? 'index.html' : urlPath);
  if (!filePath.startsWith(root) || !fs.existsSync(filePath)) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  res.writeHead(200, { 'Content-Type': mime[path.extname(filePath)] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
const port = (server.address() as { port: number }).port;

const browser = await chromium.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  args: ['--no-sandbox'],
});
let failed = false;
const fail = (m: string) => {
  failed = true;
  console.error('FAIL:', m);
};
try {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle' });
  const shot = async (name: string) => {
    if (shots) await page.screenshot({ path: path.join(outDir, name) });
  };
  const text = async (id: string) => ((await page.textContent(`#${id}`)) || '').trim();

  // 1. Not connected: blocked
  await shot('01_not_connected_blocked.png');
  await page.click('#btn-check-balances');
  await page.waitForFunction(() => Number(document.getElementById('blocked-attempts')?.textContent) >= 1, null, { timeout: 5000 });
  if (!/not connected/i.test(await text('status-pill-text'))) fail('pill should say not connected');

  // 2. Live Nym connect
  const t0 = Date.now();
  await page.click('#btn-connect');
  await page.waitForFunction(() => /Live Nym/i.test(document.getElementById('tunnel-status')?.textContent || ''), null, { timeout: 120000 });
  console.log('NYM_CONNECT_S', Math.round((Date.now() - t0) / 1000));
  await shot('02_nym_connected.png');

  // 3. IP proof
  await page.click('#btn-ip-proof');
  await page.waitForFunction(() => /hidden/i.test(document.getElementById('ip-verdict')?.textContent || ''), null, { timeout: 120000 });
  console.log('IP_DIRECT', await text('ip-direct'), 'IP_NYM', await text('ip-nym'), 'VERDICT', await text('ip-verdict'));
  if ((await text('ip-direct')) === (await text('ip-nym'))) fail('Nym IP equals direct IP');
  await shot('03_ip_proof.png');

  // 4. Balance check THROUGH Nym
  await page.click('#btn-check-balances');
  await page.waitForFunction(() => (document.getElementById('bnb-price')?.textContent || '').startsWith('$'), null, { timeout: 150000 });
  const fb = await text('balance-feedback');
  console.log('BALANCE_FEEDBACK', fb);
  if (!/through Nym/i.test(fb)) fail('balance check did not go through Nym');
  if ((await text('clearnet-leaks')) !== '0') fail('direct request counter should be 0 in live mode');
  await shot('04_balance_via_nym.png');

  // 5. Dry-run relay + kill-switch
  await page.click('#btn-sample-tx');
  await page.click('#btn-broadcast');
  await page.waitForFunction(() => (document.getElementById('proof-hash')?.textContent || '').startsWith('0x'), null, { timeout: 10000 });
  await page.click('#btn-drop');
  const before = Number(await text('blocked-attempts'));
  await page.click('#btn-check-balances');
  await page.waitForFunction((b) => Number(document.getElementById('blocked-attempts')?.textContent) > b, before, { timeout: 5000 });
  if (!/not connected/i.test(await text('status-pill-text'))) fail('pill should turn red after drop');
  await shot('05_kill_switch.png');

  if (errors.length) fail('page errors: ' + errors.join(' | '));
} catch (e) {
  fail(String(e));
} finally {
  await browser.close();
  server.close();
}
console.log(failed ? 'LIVE_NYM_CHECK: FAILED' : 'LIVE_NYM_CHECK: PASSED');
process.exit(failed ? 1 : 0);
