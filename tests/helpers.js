"use strict";

/* Поднимает сервер на свободном порту с временной папкой данных.
   Каждый тестовый файл получает чистую БД. */

const { spawn } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function startServer(options = {}) {
  const port = await freePort();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "garant-test-"));

  const env = {
    ...process.env,
    PORT: String(port),
    HOST: "127.0.0.1",
    DATA_DIR: dataDir,
    ...options.env
  };

  const child = spawn(process.execPath, [path.join(ROOT, "server.js")], {
    cwd: ROOT,
    env,
    stdio: ["ignore", "pipe", "pipe"]
  });

  let output = "";
  child.stdout.on("data", (chunk) => { output += chunk; });
  child.stderr.on("data", (chunk) => { output += chunk; });

  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 15000;

  while (Date.now() < deadline) {
    try {
      const res = await fetch(base + "/api/health");
      if (res.ok) break;
    } catch (e) {
      /* сервер ещё поднимается */
    }
    if (child.exitCode !== null) {
      throw new Error("Сервер завершился при запуске:\n" + output);
    }
    await new Promise((r) => setTimeout(r, 100));
  }

  return {
    base,
    dataDir,
    output: () => output,
    stop: () => new Promise((resolve) => {
      if (child.exitCode !== null) return resolve();
      child.once("exit", () => resolve());
      child.kill();
    }),
    cleanup: () => {
      try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch (e) { /* noop */ }
    }
  };
}

/* Клиент, который держит cookie сессии и умеет слать запросы от имени устройства. */
function createClient(base) {
  let cookie = "";
  const client = {
    get cookie() { return cookie; },
    clearCookie() { cookie = ""; },
    async call(pathname, options = {}) {
      const headers = { Accept: "application/json", ...(options.headers || {}) };
      if (options.json !== undefined) headers["Content-Type"] = "application/json";
      if (cookie) headers.Cookie = cookie;

      const res = await fetch(base + pathname, {
        method: options.method || "GET",
        headers,
        body: options.json !== undefined ? JSON.stringify(options.json) : undefined,
        redirect: "manual"
      });

      const setCookie = res.headers.get("set-cookie");
      if (setCookie) {
        const value = setCookie.split(";")[0];
        cookie = /Max-Age=0/i.test(setCookie) ? "" : value;
      }

      const text = await res.text();
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }

      return { status: res.status, data, headers: res.headers };
    }
  };
  return client;
}

module.exports = { startServer, createClient, ROOT };
