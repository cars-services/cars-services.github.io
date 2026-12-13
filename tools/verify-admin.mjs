/* Проверка admin.html через Chrome DevTools Protocol (без внешних зависимостей).
   Запуск: node tools/verify-admin.mjs
   Поднимает заглушку Supabase и проверяет вход по email, вкладки, сохранение
   услуг/данных/оформления в базу, отражение на публичной странице, смену
   пароля и выход.
*/
import { spawn } from "node:child_process";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { startMock } from "./mock-supabase.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEBUG_PORT = 9334;
const SHOTS = path.join(ROOT, "shots");
fs.mkdirSync(SHOTS, { recursive: true });

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const EMAIL = "owner@example.com";
const PASSWORD = "owner-pass-12345";
const NEW_PASSWORD = "owner-pass-67890";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, timeout = 15000, step = 200) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) { try { const v = await fn(); if (v) return v; } catch {} await sleep(step); }
  throw new Error("timeout");
}

async function startBackend() {
  return startMock({ adminEmail: EMAIL, adminPassword: PASSWORD });
}

async function main() {
  const app = await startBackend();
  const BASE = app.base;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "zcode-admin-"));

  const chrome = spawn(CHROME, [
    "--headless=new",
    `--remote-debugging-port=${DEBUG_PORT}`,
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-gpu",
    "--hide-scrollbars",
    "--window-size=1280,900",
    "about:blank",
  ], { stdio: "ignore" });

  try {
    const target = await waitFor(async () => {
      const list = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`)).json();
      const page = list.find((t) => t.type === "page");
      return page && page.webSocketDebuggerUrl ? page : null;
    });

    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r) => (ws.onopen = r));
    let id = 0;
    const pending = new Map();
    const consoleErrors = [];
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
      if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error")
        consoleErrors.push(m.params.args.map((a) => a.value ?? a.description ?? "").join(" "));
      if (m.method === "Runtime.exceptionThrown")
        consoleErrors.push("EXCEPTION: " + (m.params.exceptionDetails?.text || ""));
    };
    const send = (method, params = {}) => new Promise((res) => {
      const mid = ++id; pending.set(mid, res); ws.send(JSON.stringify({ id: mid, method, params }));
    });
    const evalJS = async (expression) => {
      const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
      if (r.result?.exceptionDetails) {
        const d = r.result.exceptionDetails;
        return "EVAL ERROR: " + (d.exception?.description || d.text || "unknown");
      }
      return r.result?.result?.value;
    };

    await send("Page.enable");
    await send("Runtime.enable");

    async function goto(urlPath) {
      await send("Page.navigate", { url: BASE + urlPath });
      await waitFor(async () => (await evalJS("document.readyState")) === "complete");
      await sleep(500);
    }

    const out = {};
    await goto("/admin.html");

    out.loginVisibleFirst = await evalJS("!document.getElementById('login-form').hidden");
    out.setupFormGone = await evalJS("!document.getElementById('setup-form')");
    out.adminHiddenFirst = await evalJS("document.getElementById('admin-app').hidden");

    /* Неверный пароль — понятная ошибка, панель не открывается */
    out.wrongPassword = await evalJS(`(async () => {
      document.getElementById('login-email').value = '${EMAIL}';
      document.getElementById('login-pass').value = 'not-the-password';
      document.getElementById('login-form').requestSubmit();
      await new Promise((r) => setTimeout(r, 900));
      const err = document.getElementById('login-error');
      return { error: err.hidden ? null : err.textContent, adminHidden: document.getElementById('admin-app').hidden };
    })()`);

    /* Вход по email и паролю из Supabase */
    out.loginOk = await evalJS(`(async () => {
      document.getElementById('login-email').value = '${EMAIL}';
      document.getElementById('login-pass').value = '${PASSWORD}';
      document.getElementById('login-form').requestSubmit();
      await new Promise((r) => setTimeout(r, 1200));
      const raw = localStorage.getItem('garant:session') || '';
      return {
        adminVisible: !document.getElementById('admin-app').hidden,
        authHidden: document.getElementById('auth-screen').hidden,
        passwordInStorage: raw.indexOf('${PASSWORD}') !== -1
      };
    })()`);

    out.tabs = await evalJS("Array.from(document.querySelectorAll('.tabs [role=tab]')).map((b) => b.dataset.tab)");

    /* Регрессия: сразу после входа формы должны быть заполнены с сервера,
       иначе сохранение услуг затирает реальный список пустым. */
    out.editorFilled = await evalJS(`(async () => {
      await new Promise((r) => setTimeout(r, 500));
      document.querySelector('[data-tab="services"]').click();
      await new Promise((r) => setTimeout(r, 300));
      const rows = document.querySelectorAll('#services-editor .service-editor');
      const price = rows[0] && rows[0].querySelector('input[aria-label="Цена"]');
      return {
        rows: rows.length,
        firstPrice: price ? price.value : null,
        nameField: document.getElementById('f-name').value
      };
    })()`);

    /* Заявка, созданная клиентом, видна владельцу */
    const today = new Date().toISOString().slice(0, 10);
    const created = await fetch(BASE + "/rest/v1/rpc/create_booking", {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: "mock-anon-key-for-local-checks" },
      body: JSON.stringify({
        p_iso: today, p_phone: "+7 (900) 111-22-33",
        p_reason: "Компьютерная диагностика",
        p_client_id: "admin-verify-device-0001"
      })
    });
    if (!created.ok) throw new Error("не удалось создать заявку: " + (await created.text()));

    out.bookingsShown = await evalJS(`(async () => {
      document.getElementById('refresh-bookings').click();
      await new Promise((r) => setTimeout(r, 800));
      const list = document.getElementById('bookings-list');
      return { count: list.children.length, text: (list.textContent || '').slice(0, 120) };
    })()`);

    /* Данные: телефон нормализуется и сохраняется на сервере */
    out.dataSaved = await evalJS(`(async () => {
      document.querySelector('[data-tab="data"]').click();
      document.getElementById('f-phone').value = '8 495 111-22-33';
      document.getElementById('data-form').requestSubmit();
      await new Promise((r) => setTimeout(r, 1000));
      const rows = await (await fetch('/rest/v1/settings?id=eq.1&select=data', { cache: 'no-store' })).json();
      return { phone: rows[0].data.phone, status: document.getElementById('data-status').textContent.trim() };
    })()`);

    /* Услуги: правка цены сохраняется */
    out.serviceSaved = await evalJS(`(async () => {
      document.querySelector('[data-tab="services"]').click();
      await new Promise((r) => setTimeout(r, 300));
      const row = document.querySelector('#services-editor .service-editor');
      const price = row.querySelector('input[aria-label="Цена"]');
      price.value = 'от 2 000 ₽';
      price.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('save-services').click();
      await new Promise((r) => setTimeout(r, 1000));
      const rows = await (await fetch('/rest/v1/settings?id=eq.1&select=data', { cache: 'no-store' })).json();
      return JSON.stringify({
        rows: document.querySelectorAll('#services-editor .service-editor').length,
        price: rows[0].data.services[0] ? rows[0].data.services[0].price : null,
        total: rows[0].data.services.length,
        status: document.getElementById('services-status').textContent.trim()
      });
    })()`);

    /* Оформление: акцент сохраняется */
    out.designSaved = await evalJS(`(async () => {
      document.querySelector('[data-tab="design"]').click();
      document.getElementById('f-accent').value = '#ff7a00';
      document.getElementById('design-form').requestSubmit();
      await new Promise((r) => setTimeout(r, 1000));
      const rows = await (await fetch('/rest/v1/settings?id=eq.1&select=data', { cache: 'no-store' })).json();
      return { accent: rows[0].data.accent, status: document.getElementById('design-status').textContent.trim() };
    })()`);

    /* Изменения видны на публичной странице */
    await goto("/");
    await waitFor(async () => (await evalJS('document.documentElement.getAttribute("data-config")')) === "ready", 10000, 150);
    await sleep(400);
    out.publicPage = await evalJS(`({
      phoneText: document.getElementById('contact-phone').textContent.trim(),
      phoneHref: document.getElementById('header-phone').getAttribute('href'),
      accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
      servicePrice: (document.querySelector('.service-card .price') || {}).textContent
    })`);

    /* Выход закрывает панель */
    await goto("/admin.html");
    out.logout = await evalJS(`(async () => {
      document.getElementById('logout-btn').click();
      await new Promise((r) => setTimeout(r, 900));
      return {
        loginVisible: !document.getElementById('login-form').hidden,
        adminHidden: document.getElementById('admin-app').hidden
      };
    })()`);

    /* Повторный вход после выхода */
    out.loginAgain = await evalJS(`(async () => {
      document.getElementById('login-email').value = '${EMAIL}';
      document.getElementById('login-pass').value = '${PASSWORD}';
      document.getElementById('login-form').requestSubmit();
      await new Promise((r) => setTimeout(r, 1000));
      return { adminVisible: !document.getElementById('admin-app').hidden };
    })()`);

    /* Смена пароля */
    out.passwordChange = await evalJS(`(async () => {
      document.querySelector('[data-tab="access"]').click();
      await new Promise((r) => setTimeout(r, 300));
      document.getElementById('f-pass-current').value = '${PASSWORD}';
      document.getElementById('f-pass-new').value = '${NEW_PASSWORD}';
      document.getElementById('f-pass-repeat').value = '${NEW_PASSWORD}';
      document.getElementById('password-form').requestSubmit();
      await new Promise((r) => setTimeout(r, 1500));
      const session = JSON.parse(localStorage.getItem('garant:session') || 'null');
      const me = session
        ? await (await fetch('/auth/v1/user', { headers: { Authorization: 'Bearer ' + session.access_token } })).json()
        : null;
      const status = document.getElementById('password-status');
      return { authenticated: !!(me && me.email), status: status ? status.textContent.trim() : null };
    })()`);

    /* Вёрстка панели: все вкладки должны быть видны целиком */
    out.layout = {};
    for (const [label, w, h] of [["390", 390, 844], ["320", 320, 700], ["1440", 1440, 900]]) {
      await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false });
      await goto("/admin.html");
      out.layout[label] = await evalJS(`(() => {
        const vw = document.documentElement.clientWidth;
        const clipped = Array.from(document.querySelectorAll('.tab')).filter((t) => {
          const r = t.getBoundingClientRect();
          return r.right > vw + 1 || r.left < -1;
        }).map((t) => t.textContent.trim());
        const small = Array.from(document.querySelectorAll('.tab, .btn')).filter((el) => {
          const r = el.getBoundingClientRect();
          return r.height > 0 && r.height < (vw < 760 ? 36 : 30);
        }).map((el) => el.textContent.trim());
        return {
          overflowX: document.documentElement.scrollWidth > vw + 1,
          clippedTabs: clipped,
          smallButtons: small
        };
      })()`);
      const shot = await send("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(path.join(SHOTS, `admin-${label}.png`), Buffer.from(shot.result.data, "base64"));
    }

    out.consoleErrors = consoleErrors.slice(0, 10);
    console.log(JSON.stringify(out, null, 2));
  } finally {
    chrome.kill();
    await app.stop();
  }
}

main().catch((e) => { console.error("VERIFY ADMIN ERROR:", e.stack || e.message); process.exit(1); });
