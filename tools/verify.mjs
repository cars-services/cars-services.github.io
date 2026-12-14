/* Проверка сайта через Chrome DevTools Protocol (без внешних зависимостей).
   Запуск: node tools/verify.mjs
   Поднимает локальную заглушку Supabase (tools/mock-supabase.mjs) и проверяет
   вёрстку на 320–1440, тач-цели, ошибки консоли, запись, отмену и офлайн.
   Скриншоты пишет в shots/.
*/
import { spawn } from "node:child_process";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { startMock } from "./mock-supabase.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEBUG_PORT = 9333;
const SHOTS = path.join(ROOT, "shots");
fs.mkdirSync(SHOTS, { recursive: true });

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const ADMIN_PASSWORD = "verify-pass-12345";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, timeout = 15000, step = 250) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    try { const v = await fn(); if (v) return v; } catch {}
    await sleep(step);
  }
  throw new Error("timeout: " + fn.toString().replace(/\s+/g, " ").slice(0, 140));
}

/* Локальная заглушка Supabase: тот же контракт, что у облака. */
async function startBackend() {
  return startMock({ draftSite: true });
}

async function main() {
  const app = await startBackend();
  const BASE = app.base;
  /* Сайт живёт на /garant-avto/: голый домен показывает «Такого сайта нет». */
  const SITE = BASE + "/garant-avto/";
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "zcode-chrome-"));

  const chrome = spawn(CHROME, [
    "--headless=new",
    `--remote-debugging-port=${DEBUG_PORT}`,
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-gpu",
    "--hide-scrollbars",
    "--window-size=1440,900",
    "about:blank",
  ], { stdio: "ignore" });

  try {
    const targets = await waitFor(async () => {
      const r = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`);
      const list = await r.json();
      const page = list.find((t) => t.type === "page");
      return page && page.webSocketDebuggerUrl ? page : null;
    });

    const ws = new WebSocket(targets.webSocketDebuggerUrl);
    await new Promise((r) => (ws.onopen = r));
    let id = 0;
    const pending = new Map();
    const consoleErrors = [];
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
      if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") {
        consoleErrors.push(m.params.args.map((a) => a.value ?? a.description ?? "").join(" "));
      }
      if (m.method === "Runtime.exceptionThrown") {
        consoleErrors.push("EXCEPTION: " + (m.params.exceptionDetails?.text || ""));
      }
    };
    const send = (method, params = {}) =>
      new Promise((res) => { const mid = ++id; pending.set(mid, res); ws.send(JSON.stringify({ id: mid, method, params })); });

    await send("Page.enable");
    await send("Runtime.enable");
    await send("Log.enable");

    /* Ждём, пока страница получит конфиг с сервера (data-config="ready"). */
    async function goto(hash = "") {
      await send("Page.navigate", { url: `${SITE}${hash}` });
      await waitFor(async () => {
        const r = await send("Runtime.evaluate", { expression: "document.readyState", returnByValue: true });
        return r.result?.result?.value === "complete";
      });
      await waitFor(async () => {
        const r = await send("Runtime.evaluate", {
          expression: 'document.documentElement.getAttribute("data-config")',
          returnByValue: true
        });
        return r.result?.result?.value === "ready";
      }, 10000, 100);
      await sleep(400);
    }

    const checks = {};
    const evalJS = async (expression) => {
      const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      return r.result?.result?.value;
    };
    const widths = [1440, 1024, 820, 768, 390, 320];
    for (const w of widths) {
      const h = w === 390 ? 844 : w === 320 ? 700 : 900;
      await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false });
      await goto();
      await sleep(300); // шрифты/анимации

      const expr = `(() => {
        const vw = document.documentElement.clientWidth;
        const sw = document.documentElement.scrollWidth;
        const overflowX = sw > vw + 1;
        const offenders = [];
        document.querySelectorAll('body *').forEach((el) => {
          if (el.closest('.days')) return; // намеренная горизонтальная прокрутка дней
          const r = el.getBoundingClientRect();
          if (r.width > 0 && (r.right > vw + 2 || r.left < -2)) {
            offenders.push(el.tagName + '.' + String(el.className || '').split(' ')[0]);
          }
        });
        const small = [];
        /* 44px — правило для пальца: на узких экранах проверяем строго,
           на десктопе (мышь) достаточно 32px. */
        const touch = vw < 900;
        const minTap = touch ? 44 : 32;
        document.querySelectorAll('button:not([hidden]):not(.footer-link), a.btn, .day, .tab-item').forEach((el) => {
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) return;
          const floor = el.classList.contains('cancel-btn') && touch ? 36 : minTap;
          if (r.height < floor) small.push((el.textContent || el.getAttribute('aria-label') || el.tagName).trim().slice(0,24));
        });
        return {
          vw, sw, overflowX,
          dayCount: document.querySelectorAll('.day').length,
          formVisible: !!document.querySelector('#booking-form') && !document.querySelector('#booking-form').hidden,
          fontsReady: document.fonts.status,
          offenders: offenders.slice(0, 10),
          smallTargets: small.slice(0, 10)
        };
      })()`;
      const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true });
      checks[w] = r.result.result.value;

      const shot = await send("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(path.join(SHOTS, `${w}.png`), Buffer.from(shot.result.data, "base64"));
    }

    /* Функциональный тест: запись через API, «Мои записи», отмена. */
    await send("Emulation.setDeviceMetricsOverride", { width: 1024, height: 900, deviceScaleFactor: 1, mobile: false });
    await goto();
    await send("Runtime.evaluate", { expression: "localStorage.clear()" });
    await goto();

    const funcExpr = `(async () => {
      const out = {};
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const waitFor = async (fn, timeout = 8000) => {
        const t0 = Date.now();
        while (Date.now() - t0 < timeout) { if (await fn()) return true; await sleep(100); }
        return false;
      };
      const cid = () => localStorage.getItem('garant:client') || '';
      const mine = () => fetch('/rest/v1/rpc/my_bookings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: window.GARANT_BACKEND.anonKey },
        body: JSON.stringify({ p_slug: 'garant-avto', p_client_id: cid() })
      }).then((r) => r.json()).catch(() => null);

      try {
        out.servicePhotos = document.querySelectorAll('.service-media img').length;
        out.heroPhotoLoaded = document.getElementById('hero-photo').naturalWidth > 0;

        /* Иконка вкладки в цвете акцента сайта, а не статичная. */
        const icon = document.querySelector('link[rel~="icon"]');
        const iconSvg = icon ? decodeURIComponent((icon.href.split(',')[1]) || '') : '';
        const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
        out.favicon = { dynamic: !!icon && icon.href.indexOf('data:image/svg+xml') === 0, accent, matches: iconSvg.indexOf(accent) >= 0 };

        document.querySelector('.nav-tab[data-nav="uslugi"]').click();
        await sleep(40);
        out.uslugiVisible = !document.getElementById('screen-uslugi').hidden
          && document.getElementById('screen-zapis').hidden;
        out.uslugiCards = document.querySelectorAll('#services-grid .service-card').length;

        document.querySelector('.nav-tab[data-nav="kontakty"]').click();
        await sleep(40);
        out.kontaktyVisible = !document.getElementById('screen-kontakty').hidden;

        document.querySelector('.nav-tab[data-nav="zapis"]').click();
        await sleep(40);
        out.backToZapis = !document.getElementById('screen-zapis').hidden;

        const free = Array.from(document.querySelectorAll('.day')).find((d) => !d.disabled);
        out.freeDay = free ? free.dataset.iso : null;
        if (!free) { out.error = 'нет свободного дня'; return out; }

        free.click();
        const phone = document.getElementById('phone');
        phone.value = '+7 (900) 123-45-67';
        phone.dispatchEvent(new Event('input', { bubbles: true }));
        const reason = document.getElementById('reason');
        /* «Другое»: текстовое поле появляется и убирается вместе с выбором. */
        reason.value = 'other';
        reason.dispatchEvent(new Event('change', { bubbles: true }));
        out.otherFieldShown = !document.getElementById('reason-other-field').hidden;
        document.getElementById('reason-other').value = 'Покраска бампера';
        out.otherFieldFilled = document.getElementById('reason-other').value.length > 0;
        reason.value = reason.options[1] ? reason.options[1].value : '';
        reason.dispatchEvent(new Event('change', { bubbles: true }));
        out.otherFieldHidden = document.getElementById('reason-other-field').hidden;
        document.getElementById('booking-form').requestSubmit();

        out.confirmVisible = await waitFor(() => !document.getElementById('confirm').hidden);
        out.formHiddenAfter = document.getElementById('booking-form').hidden;
        const list = await mine();
        out.serverBookings = list ? list.length : -1;
        out.reasonText = list && list[0] ? list[0].reason : null;
        out.takenAfter = Array.from(document.querySelectorAll('.day')).filter((d) => d.disabled).length;

        document.querySelector('.nav-tab[data-nav="zapisi"]').click();
        out.listItems = await waitFor(() => document.querySelectorAll('#booking-list .booking-item').length === 1);
        out.myBookingsVisible = !document.getElementById('my-bookings').hidden;
        out.badgeVisible = !document.getElementById('tab-badge').hidden;

        window.confirm = () => true;
        const cancel = document.querySelector('#booking-list .cancel-btn');
        if (cancel) cancel.click();
        out.cancelled = await waitFor(() => document.querySelectorAll('#booking-list .booking-item').length === 0);
        const after = await mine();
        out.serverBookingsAfterCancel = after ? after.length : -1;
        out.takenAfterCancel = Array.from(document.querySelectorAll('.day')).filter((d) => d.disabled).length;
      } catch (e) { out.error = e.message; }
      return out;
    })()`;
    const fr = await send("Runtime.evaluate", { expression: funcExpr, awaitPromise: true, returnByValue: true });
    checks.functional = fr.result?.result?.value ?? { error: JSON.stringify(fr.result) };

    /* Chrome разбирает манифест установки: адрес старта должен вести на
       конкретный сайт, иконки — PNG в цвете сайта. */
    try {
      const mf = JSON.parse((await send("Page.getAppManifest")).result.data);
      checks.manifest = {
        start_url: mf.start_url,
        scope: mf.scope,
        name: mf.name,
        theme: mf.theme_color,
        pngIcons: mf.icons.filter((i) => i.type === "image/png").length,
        maskable: mf.icons.filter((i) => i.purpose === "maskable").length
      };
    } catch (e) {
      checks.manifest = { error: e.message };
    }

    /* Скриншоты остальных экранов (полная высота) */
    for (const [label, w, h, hash] of [
      ["uslugi", 390, 844, "#uslugi"],
      ["uslugi-wide", 1440, 900, "#uslugi"],
      ["kontakty", 390, 844, "#kontakty"],
      ["kontakty-wide", 1440, 900, "#kontakty"],
      ["zapisi", 390, 844, "#zapisi"],
      ["zapisi-wide", 1440, 900, "#zapisi"],
    ]) {
      await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false });
      await goto(hash);
      const metrics = await send("Page.getLayoutMetrics");
      const fullHeight = Math.ceil(metrics.result.cssContentSize.height);
      const shot = await send("Page.captureScreenshot", {
        format: "png",
        captureBeyondViewport: true,
        clip: { x: 0, y: 0, width: w, height: fullHeight, scale: 1 }
      });
      fs.writeFileSync(path.join(SHOTS, `${label}.png`), Buffer.from(shot.result.data, "base64"));
    }

    /* Офлайн: оболочка должна открыться без сети (service worker). */
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
    await goto();
    await waitFor(async () => {
      const r = await send("Runtime.evaluate", { expression: "!!navigator.serviceWorker.controller", returnByValue: true });
      return r.result?.result?.value === true;
    }, 15000, 300);

    await send("Network.enable");
    await send("Network.emulateNetworkConditions", {
      offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1
    });
    await send("Page.navigate", { url: SITE });
    await sleep(1500);
    const offline = await send("Runtime.evaluate", {
      expression: `({
        days: document.querySelectorAll('.day').length,
        screenVisible: !document.getElementById('screen-zapis').hidden,
        formVisible: !document.getElementById('booking-form').hidden
      })`,
      returnByValue: true
    });
    checks.offline = offline.result?.result?.value;
    await send("Network.emulateNetworkConditions", {
      offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1
    });

    /* Пока данные сайта не пришли, статичная разметка скрыта: снимаем
       готовность и проверяем, что ни шапка, ни контент не видны. */
    checks.noFlash = await evalJS(`(() => {
      const html = document.documentElement;
      const had = html.getAttribute('data-config');
      html.removeAttribute('data-config');
      const hidden = (el) => el && getComputedStyle(el).visibility === 'hidden';
      const res = {
        header: hidden(document.querySelector('header')),
        main: hidden(document.getElementById('main')),
        footer: hidden(document.querySelector('footer'))
      };
      if (had) html.setAttribute('data-config', had);
      return res;
    })()`);

    /* Корень домена — заглушка, а не сайт. */
    await send("Page.navigate", { url: BASE + "/" });
    await waitFor(async () => {
      const r = await send("Runtime.evaluate", {
        expression: 'document.documentElement.getAttribute("data-config")',
        returnByValue: true
      });
      return r.result?.result?.value === "ready";
    }, 10000, 150);
    await sleep(400);
    const root = await send("Runtime.evaluate", {
      expression: `({
        title: document.title,
        text: document.getElementById('stub-page').innerText.trim(),
        stubVisible: !document.getElementById('stub-page').hidden,
        headerHidden: document.querySelector('header').hidden,
        formHidden: document.getElementById('booking-form').hidden,
        visibleText: document.body.innerText.trim()
      })`,
      returnByValue: true
    });
    checks.root = root.result?.result?.value;

    /* Черновик для постороннего: «Такого сайта нет.», сайт не показан. */
    await send("Page.navigate", { url: BASE + "/draft-site/" });
    await waitFor(async () => {
      const r = await send("Runtime.evaluate", {
        expression: 'document.documentElement.getAttribute("data-config")',
        returnByValue: true
      });
      return r.result?.result?.value === "ready";
    }, 10000, 150);
    await sleep(400);
    const draft = await send("Runtime.evaluate", {
      expression: `({
        title: document.title,
        text: document.getElementById('stub-page').innerText.trim(),
        stubVisible: !document.getElementById('stub-page').hidden,
        appHidden: document.querySelector('.app').hidden,
        brand: document.querySelector('.brand-name').innerText.trim()
      })`,
      returnByValue: true
    });
    checks.draft = draft.result?.result?.value;

    checks.consoleErrors = consoleErrors;
    console.log(JSON.stringify(checks, null, 2));
  } finally {
    chrome.kill();
    await app.stop();
  }
}

main().catch((e) => { console.error("VERIFY ERROR:", e.message); process.exit(1); });
