"use strict";

/* Короткая проверка боевого сайта: страница грузится, данные сайта
   приходят из Supabase, расписание строится. Ничего не записывает:
   форму не заполняем и не отправляем. */
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const URL_TO_CHECK = process.argv[2] || "https://cars-services.github.io/";
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "zcode-live-"));
  const chrome = spawn(
    CHROME,
    [
      "--headless=new",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",
      "--remote-debugging-port=9333",
      "--user-data-dir=" + profile,
      "about:blank"
    ],
    { stdio: "ignore" }
  );

  let target = null;
  for (let i = 0; i < 100 && !target; i++) {
    try {
      const list = await (await fetch("http://127.0.0.1:9333/json/list")).json();
      target = list.find((t) => t.type === "page");
    } catch (e) {
      await sleep(200);
    }
  }
  if (!target) throw new Error("браузер не запустился");

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0;
  const waiting = new Map();
  const events = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && waiting.has(msg.id)) {
      waiting.get(msg.id)(msg);
      waiting.delete(msg.id);
      return;
    }
    events.push(msg);
  };
  function send(method, params) {
    const mid = ++id;
    ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
    return new Promise((res) => waiting.set(mid, res));
  }

  await send("Runtime.enable");
  await send("Log.enable");
  await send("Network.enable");
  await send("Page.enable");
  await send("Page.navigate", { url: URL_TO_CHECK });
  await sleep(4000);

  const expr = `({
    title: document.title,
    config: document.documentElement.getAttribute('data-config'),
    brand: document.querySelector('.brand-name') ? document.querySelector('.brand-name').textContent.trim() : null,
    phone: (() => {
      const a = document.getElementById('header-phone');
      return a && !a.hidden ? a.textContent.trim() : null;
    })(),
    days: document.querySelectorAll('.day').length,
    services: document.querySelectorAll('.service-card').length,
    hero: (() => {
      const media = document.getElementById('hero-media');
      const img = document.getElementById('hero-photo');
      return !!media && !media.hidden && !!img && img.naturalWidth > 0;
    })(),
    stubText: document.getElementById('stub-page') ? document.getElementById('stub-page').innerText.trim() : null,
    visibleText: document.body.innerText.trim().slice(0, 200)
  })`;
  const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true });
  const errors = events
    .filter((e) => (e.method === "Log.entryAdded" && e.params.entry.level === "error") ||
                   (e.method === "Runtime.exceptionThrown"))
    .map((e) => (e.params.entry ? e.params.entry.text : e.params.exceptionDetails.text));

  const failedAll = events
    .filter((e) => e.method === "Network.responseReceived" && e.params.response.status >= 400)
    .map((e) => e.params.response.status + " " + e.params.response.url);

  /* На GitHub Pages адреса вида /<slug>/ отдаются из 404.html с кодом 404 —
     это штатная оболочка, а не поломка. Такой 404 не считаем ошибкой. */
  const docPath = URL_TO_CHECK.replace(/\/$/, "");
  const isShell = (line) => line === "404 " + docPath || line === "404 " + docPath + "/";
  const failed = failedAll.filter((line) => !isShell(line));
  const shell404 = failedAll.some(isShell);
  const cleanErrors = shell404 ? errors.filter((t) => !/Failed to load resource.*404/.test(t)) : errors;

  console.log(JSON.stringify({
    url: URL_TO_CHECK,
    page: r.result.result.value,
    consoleErrors: cleanErrors,
    failedRequests: failed,
    shellFrom404: shell404
  }, null, 2));

  ws.close();
  chrome.kill();
  await sleep(500);
  fs.rmSync(profile, { recursive: true, force: true });
}

main().catch((e) => { console.error("LIVE CHECK ERROR:", e.message); process.exit(1); });
