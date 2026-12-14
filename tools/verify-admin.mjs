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
      /* alert() в headless-режиме вешает вкладку: подменяем на no-op, а
         ошибки всё равно видны в консоли страницы. */
      await evalJS("window.alert = function () {}; window.confirm = function () { return true; };");
      await sleep(500);
    }

    const out = {};
    await goto("/admin.html");

    out.loginVisibleFirst = await evalJS("!document.getElementById('login-form').hidden");
    out.pwa = await evalJS(`(async () => ({
      manifest: !!document.querySelector('link[rel="manifest"]'),
      installButton: !!document.getElementById('admin-install-btn'),
      serviceWorker: 'serviceWorker' in navigator
    }))()`);
    const installability = await send("Page.getInstallabilityErrors");
    out.pwa.installabilityErrors = installability.result?.installabilityErrors || [];
    out.forgotFlow = await evalJS(`(async () => {
      document.getElementById('forgot-btn').click();
      await new Promise((r) => setTimeout(r, 50));
      const shown = !document.getElementById('forgot-form').hidden
        && document.getElementById('login-form').hidden;
      document.getElementById('forgot-back').click();
      await new Promise((r) => setTimeout(r, 50));
      return { shown, back: !document.getElementById('login-form').hidden };
    })()`);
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

    out.siteBar = await evalJS(`({
      link: document.getElementById('site-link').href,
      status: document.getElementById('site-status').textContent,
      brand: document.querySelector('.admin-brand').textContent,
      options: Array.from(document.getElementById('site-select').options).map(o => o.value)
    })`);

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
        p_slug: "garant-avto",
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
      const d = (await (await fetch('/rest/v1/rpc/site_config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ p_slug: 'garant-avto' }) })).json()).data;
      return { phone: d.phone, status: document.getElementById('data-status').textContent.trim() };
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
      const d = (await (await fetch('/rest/v1/rpc/site_config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ p_slug: 'garant-avto' }) })).json()).data;
      return JSON.stringify({
        rows: document.querySelectorAll('#services-editor .service-editor').length,
        price: d.services[0] ? d.services[0].price : null,
        total: d.services.length,
        status: document.getElementById('services-status').textContent.trim()
      });
    })()`);

    /* Оформление: акцент сохраняется */
    out.designSaved = await evalJS(`(async () => {
      document.querySelector('[data-tab="design"]').click();
      document.getElementById('f-accent').value = '#ff7a00';
      document.getElementById('design-form').requestSubmit();
      await new Promise((r) => setTimeout(r, 1000));
      const d = (await (await fetch('/rest/v1/rpc/site_config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ p_slug: 'garant-avto' }) })).json()).data;
      const err = document.getElementById('design-error');
      return {
        accent: d.accent,
        input: document.getElementById('f-accent').value,
        panelAccent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
        status: document.getElementById('design-status').textContent.trim(),
        error: err && !err.hidden ? err.textContent.trim() : null
      };
    })()`);

    /* Новый сайт: создаём через панель, проверяем черновик и приглашение */
    out.siteCreated = await evalJS(`(async () => {
      document.querySelector('[data-tab="sites"]').click();
      await new Promise((r) => setTimeout(r, 300));
      document.getElementById('new-slug').value = 'go-serves';
      document.getElementById('new-name').value = 'GO-сервис';
      document.getElementById('new-phone').value = '+7 901 111-22-33';
      document.getElementById('site-form').requestSubmit();
      await new Promise((r) => setTimeout(r, 1200));
      return {
        rows: document.querySelectorAll('#sites-list .site-row').length,
        status: document.getElementById('create-status').textContent.trim(),
        current: document.getElementById('site-select').value,
        barDraft: document.getElementById('site-status').textContent.trim()
      };
    })()`);

    /* Для мастера ?s обязан открывать именно запрошенный slug. */
    await goto("/admin.html?s=garant-avto");
    await sleep(1000);
    out.requestedSiteSelection = await evalJS(`({
      selected: document.getElementById('site-select').value,
      link: document.getElementById('site-link').getAttribute('href'),
      brand: document.querySelector('.admin-brand').textContent.trim(),
      messageHidden: document.getElementById('site-selection-message').hidden,
      panelAccent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()
    })`);

    await goto("/admin.html?s=go-serves");
    await sleep(900);
    out.inviteLink = await evalJS(`(async () => {
      document.querySelector('[data-tab="sites"]').click();
      await new Promise((r) => setTimeout(r, 400));
      document.getElementById('invite-btn').click();
      await new Promise((r) => setTimeout(r, 900));
      const out = document.getElementById('invite-out');
      return {
        visible: !out.hidden,
        text: (out.textContent || '').slice(0, 120),
        panelAccent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()
      };
    })()`);

    /* Черновик удаляется; кнопка есть у каждого сайта */
    out.draftDelete = await evalJS(`(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const rows = () => Array.from(document.querySelectorAll('#sites-list .site-row'));
      document.querySelector('[data-tab="sites"]').click();
      await sleep(300);
      document.getElementById('new-slug').value = 'temp-draft';
      document.getElementById('new-name').value = 'Временный черновик';
      document.getElementById('new-phone').value = '+7 900 000-00-00';
      document.getElementById('site-form').requestSubmit();
      await sleep(1200);
      const before = rows().length;
      const temp = rows().find((r) => (r.querySelector('.site-row-url') || {}).textContent === '/temp-draft/');
      const del = temp ? Array.from(temp.querySelectorAll('.site-row-actions button')).find((b) => b.textContent.trim() === 'Удалить') : null;
      const primary = rows().find((r) => (r.querySelector('.site-row-url') || {}).textContent === '/garant-avto/');
      const primaryHasDelete = primary
        ? Array.from(primary.querySelectorAll('.site-row-actions button')).some((b) => b.textContent.trim() === 'Удалить')
        : null;
      const allRowsDeletable = rows().every((r) =>
        Array.from(r.querySelectorAll('.site-row-actions button')).some((b) => b.textContent.trim() === 'Удалить'));
      window.confirm = () => true;
      if (del) del.click();
      await sleep(1200);
      const after = rows().length;
      const left = rows().map((r) => (r.querySelector('.site-row-url') || {}).textContent);
      /* Возвращаемся на go-serves: следующие шаги проверяют его */
      const sel = document.getElementById('site-select');
      sel.value = 'go-serves';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      await sleep(400);
      return {
        before, after,
        removed: after === before - 1,
        tempGone: !left.some((u) => u === '/temp-draft/'),
        primaryHasDelete, allRowsDeletable,
        current: sel.value
      };
    })()`);

    /* Второй сайт открывается по своему адресу и живёт своей жизнью */
    await goto("/go-serves/");
    await waitFor(async () => (await evalJS('document.documentElement.getAttribute("data-config")')) !== null, 10000, 150);
    await sleep(500);
    out.secondSite = await evalJS(`({
      mode: document.documentElement.getAttribute('data-config'),
      title: document.title,
      brand: document.querySelector('.brand-name') ? document.querySelector('.brand-name').textContent.trim() : null,
      brands: document.querySelectorAll('.brand-name').length,
      hero: (document.querySelector('.hero-title') || {}).textContent,
      stored: JSON.parse(localStorage.getItem('garant:session') || 'null') ? 'session' : 'anon'
    })`);

    /* Изменения видны на публичной странице сайта */
    await goto("/garant-avto/");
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
    /* Черновик закрыт от посторонних: форма записи скрыта */
    await goto("/go-serves/");
    await waitFor(async () => (await evalJS('document.documentElement.getAttribute("data-config")')) === "ready", 10000, 150);
    await sleep(400);
    out.draftHidden = await evalJS(`({
      title: document.title,
      stubVisible: !document.getElementById('stub-page').hidden,
      appHidden: document.querySelector('.app').hidden,
      text: document.getElementById('stub-page').innerText.trim()
    })`);

    /* У существующего владельца сайта A есть доступ к нему до приглашения B. */
    const inviteToken = (out.inviteLink.text.match(/t=([A-Za-z0-9_-]+)/) || [])[1];
    out.preexistingOwner = await evalJS(`(async () => {
      const email = 'owner2@example.com';
      const signupResponse = await fetch('/auth/v1/signup', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: 'owner2-pass-12345' })
      });
      const session = await signupResponse.json();
      /* bindEmail — мастер-операция: сначала входим мастером, затем
         возвращаем сессию приглашённого владельца. */
      const master = await GarantBackend.auth.signIn('${EMAIL}', '${PASSWORD}');
      const bound = await GarantBackend.admin.bindEmail('garant-avto', email);
      const adopted = await GarantBackend.auth.adopt(session);
      return { signup: signupResponse.status, master: master.ok, bound: bound.ok, authenticated: adopted.ok };
    })()`);

    await goto("/claim.html?t=" + inviteToken);
    await waitFor(async () => await evalJS('!document.getElementById("claim-form").hidden || !document.getElementById("claim-signed").hidden'), 10000, 150);
    out.claimSignup = await evalJS(`(async () => {
      if (!document.getElementById('claim-signed').hidden) {
        document.getElementById('claim-accept').click();
      }
      const t0 = Date.now();
      while (Date.now() - t0 < 8000 && document.getElementById('claim-done').hidden) {
        await new Promise((r) => setTimeout(r, 150));
      }
      return {
        done: !document.getElementById('claim-done').hidden,
        text: (document.getElementById('claim-done-text').textContent || '').trim(),
        siteLink: document.getElementById('claim-open-site').getAttribute('href'),
        adminLink: document.getElementById('claim-open-admin').getAttribute('href'),
        error: (document.getElementById('claim-error2').textContent || '').trim()
      };
    })()`);

    /* Ссылка после claim должна выбрать B, а не первый сайт A. */
    await goto(out.claimSignup.adminLink);
    await sleep(1600);
    out.claimedSiteSelection = await evalJS(`({
      sites: Array.from(document.getElementById('site-select').options).map((o) => o.value),
      selected: document.getElementById('site-select').value,
      siteParam: new URLSearchParams(location.search).get('s'),
      siteLink: document.getElementById('site-link').getAttribute('href'),
      brand: document.querySelector('.admin-brand').textContent.trim()
    })`);

    /* У владельца нескольких сайтов URL без ?s не выбирает первый молча. */
    await evalJS('localStorage.removeItem("garant:last-site")');
    await goto("/admin.html");
    await sleep(1600);
    out.missingSiteSelection = await evalJS(`({
      selected: document.getElementById('site-select').value,
      currentLink: document.getElementById('site-link').getAttribute('href'),
      message: document.getElementById('site-selection-message').textContent.trim(),
      bookings: document.getElementById('bookings-list').children.length,
      tabsEnabled: Array.from(document.querySelectorAll('[data-tab="bookings"]')).every((t) => !t.disabled && t.getAttribute('aria-disabled') !== 'true')
    })`);
    await evalJS(`document.querySelector('.tab[data-tab="services"]').click()`);
    out.missingSiteSelection.clickFeedback = await evalJS(`({
      message: document.getElementById('site-selection-message').textContent.trim(),
      visible: !document.getElementById('site-selection-message').hidden,
      panel: document.querySelector('.tab-panel:not([hidden])').id
    })`);

    /* Неизвестный ?s тоже не подменяется первым доступным сайтом. */
    await evalJS('localStorage.removeItem("garant:last-site")');
    await goto("/admin.html?s=missing-site");
    await sleep(1600);
    out.invalidSiteSelection = await evalJS(`({
      selected: document.getElementById('site-select').value,
      currentLink: document.getElementById('site-link').getAttribute('href'),
      message: document.getElementById('site-selection-message').textContent.trim(),
      bookings: document.getElementById('bookings-list').children.length,
      tabsEnabled: Array.from(document.querySelectorAll('[data-tab="bookings"]')).every((t) => !t.disabled && t.getAttribute('aria-disabled') !== 'true')
    })`);

    /* Новая учётка — владелец одного сайта, без прав мастера */
    await goto("/admin.html?s=go-serves");
    await sleep(1600);
    out.ownerPanel = await evalJS(`({
      authHidden: document.getElementById('auth-screen').hidden,
      loginVisible: !document.getElementById('login-form').hidden,
      authError: (document.getElementById('login-error') || {}).textContent,
      adminVisible: !document.getElementById('admin-app').hidden,
      session: localStorage.getItem('garant:session') ? 'yes' : 'no',
      sites: Array.from(document.getElementById('site-select').options).map((o) => o.value),
      selected: document.getElementById('site-select').value,
      siteParam: new URLSearchParams(location.search).get('s'),
      sitesTabHidden: document.getElementById('tab-btn-sites').hidden,
      accountsHidden: document.getElementById('accounts-box').hidden,
      inviteDisabled: document.getElementById('invite-btn').disabled,
      publishVisible: !document.getElementById('publish-btn').hidden
    })`);

    await goto("/admin.html");
    await waitFor(async () => (await evalJS('document.readyState')) === "complete", 10000, 150);
    await sleep(400);

    /* Приложение открывается без ?s — должен восстановиться последний сайт. */
    out.rememberedSite = await evalJS(`({
      selected: document.getElementById('site-select').value,
      adminVisible: !document.getElementById('admin-app').hidden,
      bookingsTabEnabled: !document.querySelector('.tabs [data-tab="bookings"]').disabled
    })`);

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

    /* Аккаунты платформы: список, блокировка, отзыв доступа, удаление */
    out.accounts = await evalJS(`(async () => {
      const email = 'acc-test@example.com';
      const sign = await fetch('/auth/v1/signup', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: 'acc-test-pass' })
      });
      const bind = await GarantBackend.admin.bindEmail('garant-avto', email);
      document.querySelector('[data-tab="sites"]').click();
      await new Promise((r) => setTimeout(r, 300));
      document.getElementById('accounts-refresh').click();
      await new Promise((r) => setTimeout(r, 1000));

      const rows = () => Array.from(document.querySelectorAll('#accounts-list .account-row'));
      const find = () => rows().find((r) => (r.textContent || '').includes(email));
      const btn = (row, text) => Array.from(row.querySelectorAll('button')).find((b) => (b.textContent || '').trim() === text);

      const first = find();
      const before = {
        signup: sign.status,
        bind: bind.ok,
        visible: !document.getElementById('accounts-box').hidden,
        rows: rows().length,
        hasEmail: !!first,
        chips: first ? first.querySelectorAll('.account-site').length : 0,
        hasBlock: first ? !!btn(first, 'Отключить доступ') : false,
        hasDelete: first ? !!btn(first, 'Удалить') : false
      };

      btn(first, 'Отключить доступ').click();
      await new Promise((r) => setTimeout(r, 1000));
      let row = find();
      const blocked = {
        badge: !!Array.from(row.querySelectorAll('.site-badge')).find((b) => b.textContent.trim() === 'заблокирован'),
        action: btn(row, 'Включить доступ') ? 'Включить доступ' : null
      };

      const x = row.querySelector('.account-site-x');
      const hadChip = !!x;
      if (x) {
        x.click();
        await new Promise((r) => setTimeout(r, 1000));
      }
      row = find();
      const afterRevoke = {
        hadChip,
        chips: row ? row.querySelectorAll('.account-site').length : 0,
        noSites: row ? !!(row.querySelector('.account-no-sites')) : false
      };

      btn(find(), 'Удалить').click();
      await new Promise((r) => setTimeout(r, 1200));
      return { before, blocked, afterRevoke, deleted: !find(), rowsAfter: rows().length };
    })()`);

    /* Письмо подтверждения возвращает на Site URL, а не на claim.html:
       приглашение должно пережить этот переход, а токен — не потеряться. */
    out.emailConfirmReturn = await evalJS(`(async () => {
      const master = await GarantBackend.auth.signIn('${EMAIL}', '${NEW_PASSWORD}');
      const token = await GarantBackend.admin.invite('go-serves');
      const inviteToken = token.ok ? token.data.token : '';
      /* Шаг регистрации запомнил приглашение — как в claim.js. */
      localStorage.setItem('garant:invite', inviteToken);
      const signup = await fetch('/auth/v1/signup', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'owner3@example.com', password: 'owner3-pass-12345' })
      });
      const session = await signup.json();
      return { master: master.ok, invite: !!inviteToken, signup: signup.status, access: session.access_token || '', refresh: session.refresh_token || '' };
    })()`);

    await goto("/#" + new URLSearchParams({
      access_token: out.emailConfirmReturn.access,
      refresh_token: out.emailConfirmReturn.refresh,
      expires_in: "3600",
      type: "signup"
    }).toString());
    await waitFor(async () => await evalJS('location.pathname === "/claim.html"'), 10000, 150);
    await waitFor(async () => await evalJS('!document.getElementById("claim-signed").hidden'), 10000, 150);
    out.emailConfirmReturn.landed = await evalJS(`({
      path: location.pathname,
      hash: location.hash,
      who: document.getElementById('claim-who').textContent.trim()
    })`);
    out.emailConfirmReturn.accepted = await evalJS(`(async () => {
      document.getElementById('claim-accept').click();
      const t0 = Date.now();
      while (Date.now() - t0 < 8000 && document.getElementById('claim-done').hidden) {
        await new Promise((r) => setTimeout(r, 150));
      }
      return {
        done: !document.getElementById('claim-done').hidden,
        text: (document.getElementById('claim-done-text').textContent || '').trim(),
        inviteCleared: !localStorage.getItem('garant:invite')
      };
    })()`);

    /* Приглашение уже принято, токена нет — вошедшему показываем путь
       в панель, а не «ссылка недействительна». */
    await goto("/claim.html");
    await waitFor(async () => await evalJS('!document.getElementById("claim-welcome").hidden || !document.getElementById("claim-bad").hidden'), 8000, 150);
    out.claimWithoutInvite = await evalJS(`({
      welcome: !document.getElementById('claim-welcome').hidden,
      bad: !document.getElementById('claim-bad').hidden,
      panelLink: document.querySelector('#claim-welcome a').getAttribute('href')
    })`);

    /* Токен из письма, открытый прямо в панели, тоже даёт вход. */
    await evalJS(`localStorage.removeItem('garant:session')`);
    await goto("/admin.html#" + new URLSearchParams({
      access_token: out.emailConfirmReturn.access,
      refresh_token: out.emailConfirmReturn.refresh,
      expires_in: "3600",
      type: "signup"
    }).toString());
    await waitFor(async () => await evalJS('!document.getElementById("admin-app").hidden'), 10000, 150);
    out.adminEmailConfirm = await evalJS(`({
      adminVisible: !document.getElementById('admin-app').hidden,
      hash: location.hash,
      session: !!localStorage.getItem('garant:session')
    })`);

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
        const overflowing = Array.from(document.querySelectorAll('body *')).filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && (r.right > vw + 1 || r.left < -1);
        }).slice(0, 6).map((el) => el.tagName + '.' + el.className);
        const mobile = document.querySelector('.mobile-tab[data-tab="services"]');
        let mobileHit = null;
        if (mobile && getComputedStyle(mobile).display !== 'none') {
          const mr = mobile.getBoundingClientRect();
          const hit = document.elementFromPoint(mr.left + mr.width / 2, mr.top + mr.height / 2);
          mobileHit = {
            disabled: mobile.disabled,
            rect: [Math.round(mr.left), Math.round(mr.top), Math.round(mr.width), Math.round(mr.height)],
            hit: hit ? hit.tagName + '.' + hit.className : null
          };
        }
        return {
          overflowX: document.documentElement.scrollWidth > vw + 1,
          clippedTabs: clipped,
          smallButtons: small,
          overflowing,
          mobileHit
        };
      })()`);
      const shot = await send("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(path.join(SHOTS, `admin-${label}.png`), Buffer.from(shot.result.data, "base64"));

      /* Все разделы на телефоне: проверяем, что карточки не разъезжаются. */
      if (label === "390") {
        const nr = await evalJS(`(() => { const r = document.querySelector('.mobile-tab[data-tab="services"]').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
        await send("Input.dispatchMouseEvent", { type: "mousePressed", x: nr[0], y: nr[1], button: "left", clickCount: 1 });
        await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: nr[0], y: nr[1], button: "left", clickCount: 1 });
        await new Promise((r) => setTimeout(r, 120));
        out.layout[label].clickedPanel = await evalJS(`(() => { const p = document.querySelector('.tab-panel:not([hidden])'); return p ? p.id : null; })()`);
        await evalJS(`document.querySelector('.mobile-tab[data-tab="bookings"]').click()`);
        for (const name of ["services", "data", "design", "access"]) {
          await evalJS(`document.querySelector('.mobile-tab[data-tab="${name}"]').click()`);
          await new Promise((r) => setTimeout(r, 80));
          const s2 = await send("Page.captureScreenshot", { format: "png" });
          fs.writeFileSync(path.join(SHOTS, `admin-390-${name}.png`), Buffer.from(s2.result.data, "base64"));
        }
        await evalJS(`document.querySelector('.mobile-tab[data-tab="bookings"]').click()`);
      }
    }

    /* Офлайн-оболочка панели: после регистрации service worker страница
       входа должна открыться без сети. */
    await send("Emulation.setDeviceMetricsOverride", { width: 1024, height: 900, deviceScaleFactor: 1, mobile: false });
    await goto("/admin.html");
    await waitFor(async () => {
      return await evalJS("navigator.serviceWorker ? navigator.serviceWorker.ready.then(() => !!navigator.serviceWorker.controller) : false") === true;
    }, 15000, 300);
    await evalJS("localStorage.removeItem('garant:session')");
    await send("Network.enable");
    await send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await send("Page.navigate", { url: BASE + "/admin.html?offline=1" });
    await waitFor(async () => (await evalJS("document.readyState")) === "complete", 10000, 200);
    out.offlineAdmin = await evalJS(`({
      authVisible: !document.getElementById('auth-screen').hidden,
      title: document.title,
      hasLogin: !!document.getElementById('login-form')
    })`);
    await send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });

    out.consoleErrors = consoleErrors.slice(0, 10);
    console.log(JSON.stringify(out, null, 2));
  } finally {
    chrome.kill();
    await app.stop();
  }
}

main().catch((e) => { console.error("VERIFY ADMIN ERROR:", e.stack || e.message); process.exit(1); });
