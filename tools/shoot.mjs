/* Полностраничные скриншоты: node tools/shoot.mjs [file] [widths...]
   Пример: node tools/shoot.mjs index.html 390 1440 */
import http from "node:http";
import { spawn } from "node:child_process";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 8127;
const DEBUG_PORT = 9337;
const SHOTS = path.join(ROOT, "shots");
fs.mkdirSync(SHOTS, { recursive: true });

const page = process.argv[2] || "index.html";
const widths = (process.argv.slice(3).length ? process.argv.slice(3) : ["390", "1440"]).map(Number);
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const MIME = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".webmanifest": "application/manifest+json", ".json": "application/json",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".ico": "image/x-icon",
};

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (p === "/") p = "/" + page;
  const file = path.join(ROOT, p);
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404); res.end("not found"); return;
  }
  res.writeHead(200, { "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout = 15000, step = 200) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    try { const v = await fn(); if (v) return v; } catch {}
    await sleep(step);
  }
  throw new Error("timeout");
}

async function main() {
  await new Promise((r) => server.listen(PORT, "127.0.0.1", r));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "zcode-shoot-"));
  const chrome = spawn(CHROME, [
    "--headless=new", `--remote-debugging-port=${DEBUG_PORT}`,
    `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check",
    "--disable-gpu", "--hide-scrollbars", "about:blank",
  ], { stdio: "ignore" });

  try {
    const targets = await waitFor(async () => {
      const r = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`);
      const list = await r.json();
      return list.find((t) => t.type === "page" && t.webSocketDebuggerUrl) || null;
    });
    const ws = new WebSocket(targets.webSocketDebuggerUrl);
    await new Promise((r) => (ws.onopen = r));
    let id = 0; const pending = new Map();
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    };
    const send = (method, params = {}) => new Promise((res) => {
      const mid = ++id; pending.set(mid, res); ws.send(JSON.stringify({ id: mid, method, params }));
    });
    const evalJS = async (expression) => {
      const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
      return r.result?.result?.value;
    };

    await send("Page.enable");
    await send("Runtime.enable");

    for (const w of widths) {
      await send("Emulation.setDeviceMetricsOverride", {
        width: w, height: 900, deviceScaleFactor: 1, mobile: w < 600,
      });
      await send("Page.navigate", { url: `http://127.0.0.1:${PORT}/${page}` });
      await waitFor(async () => (await evalJS("document.readyState")) === "complete");
      await sleep(600);
      await evalJS("new Promise(r => { document.querySelectorAll('img').forEach(i => { if (!i.complete) i.onload = i.onerror = () => {}; }); setTimeout(r, 400); })");
      const h = await evalJS("Math.ceil(document.documentElement.scrollHeight)");
      const shot = await send("Page.captureScreenshot", {
        format: "png", captureBeyondViewport: true,
        clip: { x: 0, y: 0, width: w, height: Math.min(h, 8000), scale: 1 },
      });
      const out = path.join(SHOTS, `${page.replace(/\W+/g, "_")}_${w}_full.png`);
      fs.writeFileSync(out, Buffer.from(shot.result.data, "base64"));
      console.log(out, `${w}x${h}`);
    }
    ws.close();
  } finally {
    chrome.kill();
    server.close();
  }
}
main().catch((e) => { console.error("SHOOT ERROR:", e.message); process.exit(1); });
