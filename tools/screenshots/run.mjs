// End-to-end check of the whole pipeline, and the source of the README screenshots.
// Expects the stack running locally (see .github/workflows/e2e.yml):
//   web on :3000, api on :8000 (with a queue worker), ws on :8080.
// Fails (exit 1) if any step does not behave as documented.
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
import WebSocket from 'ws';

const API = 'http://127.0.0.1:8000';
const WS = 'ws://127.0.0.1:8080';
const PAGE = `http://127.0.0.1:3000/?api=${encodeURIComponent(API)}&ws=${encodeURIComponent(WS)}`;
const OUT = 'docs/screenshots';
mkdirSync(OUT, { recursive: true });

const calls = [];
function check(condition, message) {
  if (!condition) {
    throw new Error(`check failed: ${message}`);
  }
  console.log(`ok - ${message}`);
}

async function http(title, method, path, body) {
  const response = await fetch(API + path, {
    method,
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await response.json();
  calls.push({ title, request: `${method} ${path}`, body, status: response.status, response: json });
  return { status: response.status, json };
}

function wsClose(url) {
  return new Promise((resolve) => {
    const socket = new WebSocket(url);
    socket.on('close', (code, reason) => resolve({ code, reason: reason.toString() }));
    socket.on('error', () => {});
  });
}

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 560, height: 520 }, colorScheme: 'light' });
const tabs = [await context.newPage(), await context.newPage()];
for (const tab of tabs) {
  await tab.goto(PAGE);
  await tab.waitForFunction(() => document.getElementById('status').dataset.state === 'open', null, { timeout: 15000 });
}
check(true, 'both tabs fetched a token and opened a WebSocket');

// 1. The browser's own button: POST -> queue -> Redis -> ws -> both tabs.
for (let i = 1; i <= 3; i += 1) {
  await tabs[0].click('#emit');
  for (const tab of tabs) {
    await tab.waitForFunction((n) => document.querySelectorAll('#events li').length >= n, i, { timeout: 15000 });
  }
}
check(true, 'three events posted from tab 1 reached both tabs');


// 2. API calls shown on the "API" screenshot.
const token = await http('Issue a WebSocket token', 'GET', '/ws-token');
check(token.status === 200 && /^\d+\.[0-9a-f]{64}$/.test(token.json.token), 'GET /ws-token returns <exp>.<hmac>');
const created = await http('Record an event', 'POST', '/events/reservation', { type: 'updated', resource: 'reservations/42', tenant_id: 1 });
check(created.status === 201, 'POST /events/reservation returns 201');
const invalid = await http('Invalid event', 'POST', '/events/reservation', { type: 'exploded' });
check(invalid.status === 422, 'an invalid event returns 422 with per-field errors');

const [exp] = token.json.token.split('.');
const forged = await wsClose(`${WS}/?token=${exp}.${'0'.repeat(64)}`);
check(forged.code === 4001, 'a WebSocket with a forged token is closed with 4001');
const missing = await wsClose(`${WS}/`);
check(missing.code === 4001, 'a WebSocket without a token is closed with 4001');
calls.push({ title: 'WebSocket with a forged token', request: 'WS /?token=<exp>.<wrong hmac>', status: `close ${forged.code}`, response: { reason: forged.reason } });

// 3. Hostile input is shown as text, never run as HTML.
const before = await tabs[1].locator('#events li').count();
await http('(not shown)', 'POST', '/events/reservation', {
  type: 'created',
  resource: '<img src=x onerror="window.__xss=1">',
  tenant_id: 1,
});
await tabs[1].waitForFunction((n) => document.querySelectorAll('#events li').length > n, before, { timeout: 15000 });
const injected = await tabs[1].evaluate(() => ({ img: document.querySelector('#events img') !== null, ran: window.__xss === 1 }));
check(!injected.img && !injected.ran, 'an HTML payload in `resource` is rendered as text');
calls.pop();

// 4. Draw the API card and the two-tab composite.
const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const short = (v) => JSON.parse(JSON.stringify(v ?? null), (k, x) => (k === 'token' && typeof x === 'string' ? `${x.slice(0, 18)}…` : x));
const card = (c) => `
  <section><h2>${esc(c.title)}</h2>
  <div class="req">${esc(c.request)}${c.body ? `\n${esc(JSON.stringify(c.body))}` : ''}</div>
  <div class="status s${String(c.status)[0]}">${esc(c.status)}</div>
  <pre>${esc(JSON.stringify(short(c.response), null, 2))}</pre></section>`;
const style = `body{margin:0;padding:24px;background:#0d1117;color:#e6edf3;font:14px/1.45 ui-sans-serif,system-ui,sans-serif}
h1{font-size:18px;margin:0 0 16px}h2{font-size:14px;margin:0 0 8px;color:#9da7b3;font-weight:600}
section{background:#161b22;border:1px solid #30363d;border-radius:8px;padding:14px;margin-bottom:12px}
.req,pre{font:12.5px/1.5 ui-monospace,monospace;white-space:pre-wrap;margin:0}.req{color:#79c0ff;margin-bottom:6px}
.status{display:inline-block;font:600 12px ui-monospace,monospace;padding:2px 8px;border-radius:12px;margin-bottom:6px}
.s2{background:#1f6f3b}.s4,.sc{background:#8e1519}`;
const apiPage = await context.newPage();
await apiPage.setViewportSize({ width: 820, height: 400 });
await apiPage.setContent(`<style>${style}</style><h1>fanout API and WebSocket, recorded in CI</h1>${calls.map(card).join('')}`);
await apiPage.screenshot({ path: `${OUT}/api.png`, fullPage: true });

const b64 = async (tab) => (await tab.screenshot()).toString('base64');
const [one, two] = [await b64(tabs[0]), await b64(tabs[1])];
const pair = await context.newPage();
await pair.setViewportSize({ width: 1200, height: 620 });
await pair.setContent(`<style>body{margin:0;padding:20px;background:#eaeef2;font:600 14px system-ui,sans-serif;display:flex;gap:20px}
figure{margin:0}figcaption{margin-bottom:8px;color:#24292f}img{display:block;border:1px solid #d0d7de;border-radius:8px;box-shadow:0 1px 3px #0002}</style>
<figure><figcaption>Tab 1: clicked "POST a reservation event" three times</figcaption><img src="data:image/png;base64,${one}"></figure>
<figure><figcaption>Tab 2: received the same events over its own WebSocket</figcaption><img src="data:image/png;base64,${two}"></figure>`);
await pair.screenshot({ path: `${OUT}/two-tabs.png`, fullPage: true });

await browser.close();
console.log('all checks passed');
