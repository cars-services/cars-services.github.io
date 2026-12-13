/* Быстрый смоук реального запуска: node tools/smoke.mjs */
import { spawn } from "node:child_process";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import net from "node:net";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((res, rej) => {
  const s = net.createServer(); s.unref(); s.on("error", rej);
  s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => res(port)); });
});

const port = await freePort();
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "garant-smoke-"));
const child = spawn(process.execPath, [path.join(ROOT, "server.js")], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(port), HOST: "127.0.0.1", DATA_DIR: dataDir, ADMIN_PASSWORD: "smoke-pass-12345" },
  stdio: ["ignore", "pipe", "pipe"]
});
let log = "";
child.stdout.on("data", (d) => (log += d));
child.stderr.on("data", (d) => (log += d));

const BASE = `http://127.0.0.1:${port}`;
for (let i = 0; i < 100; i++) { try { if ((await fetch(BASE + "/api/health")).ok) break; } catch {} await sleep(150); }

const out = {};
const head = async (p) => (await fetch(BASE + p)).headers;

out.headersIndex = Object.fromEntries((await head("/")).entries());
out.headersUploadPath = (await fetch(BASE + "/uploads/nope.jpg")).status;
out.traversal = (await fetch(BASE + "/..%2f..%2fserver.js")).status;
out.dataBlocked = (await fetch(BASE + "/data/garant.db")).status;
out.serverBlocked = (await fetch(BASE + "/server.js")).status;
out.adminHtml = (await fetch(BASE + "/admin.html")).status;

/* Первый вход по ADMIN_PASSWORD */
const login = await fetch(BASE + "/api/admin/login", {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ password: "smoke-pass-12345" })
});
out.login = login.status;
out.cookie = (login.headers.get("set-cookie") || "").replace(/=.*/, "=…");
const cookie = (login.headers.get("set-cookie") || "").split(";")[0];
out.me = (await (await fetch(BASE + "/api/admin/me", { headers: { cookie } })).json()).authenticated;

/* CSRF: чужой Origin отклоняется */
out.csrf = (await fetch(BASE + "/api/admin/settings", {
  method: "PUT", headers: { "Content-Type": "application/json", Origin: "https://evil.example", cookie },
  body: JSON.stringify({ settings: {} })
})).status;

/* Загрузка фото: svg отклоняется, png принимается */
const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==";
const svg = "data:image/svg+xml;base64," + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString("base64");
out.uploadSvg = (await fetch(BASE + "/api/admin/uploads", { method: "POST", headers: { "Content-Type": "application/json", cookie }, body: JSON.stringify({ dataUrl: svg }) })).status;
const up = await fetch(BASE + "/api/admin/uploads", { method: "POST", headers: { "Content-Type": "application/json", cookie }, body: JSON.stringify({ dataUrl: png }) });
out.uploadPng = up.status;
const url = (await up.json()).url;
const img = await fetch(BASE + url);
out.uploadServed = img.status;
out.uploadType = img.headers.get("content-type");
out.uploadCsp = img.headers.get("content-security-policy");

out.startupLog = log.trim().split("\n").slice(0, 4);

child.kill();
try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
console.log(JSON.stringify(out, null, 2));
