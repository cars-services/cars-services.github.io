"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { startServer, createClient } = require("./helpers");

const CID = "device-abcdefghijklmnop";
const CID2 = "device-zyxwvutsrqponmlk";

let server;
let anon;
let cfg;

test.before(async () => {
  server = await startServer({ env: { ADMIN_PASSWORD: "owner-pass-12345" } });
  anon = createClient(server.base);
  cfg = (await anon.call("/api/config")).data;
});

test.after(async () => {
  await server.stop();
  server.cleanup();
});

test("конфиг отдаёт настройки, окно записи и занятые дни", () => {
  assert.ok(cfg.today, "есть сегодняшняя дата");
  assert.equal(cfg.days, 14);
  assert.ok(Array.isArray(cfg.taken));
  assert.ok(cfg.settings.name);
  assert.ok(Array.isArray(cfg.settings.services));
  assert.equal(cfg.settings.services.length > 0, true);
});

test("устройство без ключа не может записаться", async () => {
  const res = await anon.call("/api/bookings", {
    method: "POST",
    json: { iso: cfg.today, phone: "+7 900 111-22-33", reason: "Другое" }
  });
  assert.equal(res.status, 400);
  assert.equal(res.data.error, "client_id_required");
});

test("запись создаётся, дубль дня и кривые данные отклоняются", async () => {
  const ok = await anon.call("/api/bookings", {
    method: "POST",
    headers: { "X-Client-Id": CID },
    json: { iso: cfg.today, phone: "8 900 111-22-33", reason: "Компьютерная диагностика" }
  });
  assert.equal(ok.status, 201);
  assert.equal(ok.data.booking.phone, "+7 (900) 111-22-33");
  assert.equal(ok.data.booking.reason, "Компьютерная диагностика");
  assert.ok(ok.data.booking.label);
  assert.equal(ok.data.booking.status, undefined, "служебные поля наружу не уходят");

  const dup = await anon.call("/api/bookings", {
    method: "POST",
    headers: { "X-Client-Id": CID2 },
    json: { iso: cfg.today, phone: "+7 900 222-33-44", reason: "Другое" }
  });
  assert.equal(dup.status, 409);
  assert.equal(dup.data.error, "day_taken");

  const badPhone = await anon.call("/api/bookings", {
    method: "POST",
    headers: { "X-Client-Id": CID2 },
    json: { iso: cfg.today, phone: "123", reason: "Другое" }
  });
  assert.equal(badPhone.status, 400);

  const past = await anon.call("/api/bookings", {
    method: "POST",
    headers: { "X-Client-Id": CID2 },
    json: { iso: "2020-01-01", phone: "+7 900 222-33-44", reason: "Другое" }
  });
  assert.equal(past.status, 400);
  assert.equal(past.data.error, "date_out_of_range");
});

test("занятый день виден в конфиге", async () => {
  const fresh = (await anon.call("/api/config")).data;
  assert.ok(fresh.taken.includes(cfg.today));
});

test("мои записи видны только своему устройству", async () => {
  const mine = await anon.call("/api/bookings/mine", { headers: { "X-Client-Id": CID } });
  assert.equal(mine.status, 200);
  assert.equal(mine.data.bookings.length, 1);
  assert.equal(mine.data.bookings[0].iso, cfg.today);

  const other = await anon.call("/api/bookings/mine", { headers: { "X-Client-Id": CID2 } });
  assert.equal(other.status, 200);
  assert.equal(other.data.bookings.length, 0);
});

test("чужую запись отменить нельзя", async () => {
  const mine = await anon.call("/api/bookings/mine", { headers: { "X-Client-Id": CID } });
  const id = mine.data.bookings[0].id;

  const foreign = await anon.call("/api/bookings/" + id, { method: "DELETE", headers: { "X-Client-Id": CID2 } });
  assert.equal(foreign.status, 404);

  const own = await anon.call("/api/bookings/" + id, { method: "DELETE", headers: { "X-Client-Id": CID } });
  assert.equal(own.status, 204);

  const after = await anon.call("/api/bookings/mine", { headers: { "X-Client-Id": CID } });
  assert.equal(after.data.bookings.length, 0);

  const fresh = (await anon.call("/api/config")).data;
  assert.equal(fresh.taken.includes(cfg.today), false);
});

test("запросы не с чужих доменов и не-JSON отклоняются", async () => {
  const crossOrigin = await anon.call("/api/bookings", {
    method: "POST",
    headers: { "X-Client-Id": CID, Origin: "https://evil.example" },
    json: { iso: cfg.today, phone: "+7 900 111-22-33", reason: "Другое" }
  });
  assert.equal(crossOrigin.status, 403);

  const plain = await fetch(server.base + "/api/bookings", {
    method: "POST",
    headers: { "Content-Type": "text/plain", "X-Client-Id": CID },
    body: "{}"
  });
  assert.equal(plain.status, 415);
});

test("админские ручки закрыты без входа", async () => {
  for (const [path, method] of [
    ["/api/admin/bookings", "GET"],
    ["/api/admin/settings", "GET"],
    ["/api/admin/settings", "PUT"],
    ["/api/admin/password", "POST"],
    ["/api/admin/uploads", "POST"]
  ]) {
    const res = await anon.call(path, { method, json: method === "GET" ? undefined : {} });
    assert.equal(res.status, 401, path + " " + method);
  }
});

test("владелец видит все заявки, меняет настройки и удаляет заявки", async () => {
  const admin = createClient(server.base);

  assert.equal((await admin.call("/api/admin/login", { method: "POST", json: { password: "неверный" } })).status, 401);
  assert.equal((await admin.call("/api/admin/login", { method: "POST", json: { password: "owner-pass-12345" } })).status, 200);

  const created = await anon.call("/api/bookings", {
    method: "POST",
    headers: { "X-Client-Id": CID2 },
    json: { iso: cfg.today, phone: "+7 900 555-66-77", reason: "Другое" }
  });
  assert.equal(created.status, 201);

  const list = await admin.call("/api/admin/bookings");
  assert.equal(list.status, 200);
  assert.equal(list.data.bookings.length, 1);

  const current = (await admin.call("/api/admin/settings")).data.settings;
  current.name = "Гарант авто · Тест";
  current.services[0].price = "от 1 999 ₽";
  const saved = await admin.call("/api/admin/settings", { method: "PUT", json: { settings: current } });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.settings.name, "Гарант авто · Тест");

  const publicCfg = (await anon.call("/api/config")).data;
  assert.equal(publicCfg.settings.name, "Гарант авто · Тест");
  assert.equal(publicCfg.settings.services[0].price, "от 1 999 ₽");

  const removed = await admin.call("/api/admin/bookings/" + created.data.booking.id, { method: "DELETE" });
  assert.equal(removed.status, 204);
  assert.equal((await admin.call("/api/admin/bookings")).data.bookings.length, 0);

  const out = await admin.call("/api/admin/logout", { method: "POST" });
  assert.equal(out.status, 204);
  assert.equal((await admin.call("/api/admin/me")).data.authenticated, false);
});

test("невалидные настройки не сохраняются", async () => {  const admin = createClient(server.base);
  await admin.call("/api/admin/login", { method: "POST", json: { password: "owner-pass-12345" } });

  const current = (await admin.call("/api/admin/settings")).data.settings;
  const bad = await admin.call("/api/admin/settings", {
    method: "PUT",
    json: { settings: { ...current, hero: "javascript:alert(1)" } }
  });
  assert.equal(bad.status, 400);

  const unchanged = (await anon.call("/api/config")).data.settings;
  assert.equal(unchanged.hero, current.hero);
});

test("загруженное фото отдаётся по ссылке, svg не принимается", async () => {
  const admin = createClient(server.base);
  await admin.call("/api/admin/login", { method: "POST", json: { password: "owner-pass-12345" } });

  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==";
  const up = await admin.call("/api/admin/uploads", { method: "POST", json: { dataUrl: png } });
  assert.equal(up.status, 201);
  assert.match(up.data.url, /^\/uploads\/[0-9a-f-]+\.png$/);

  const file = await fetch(server.base + up.data.url);
  assert.equal(file.status, 200);
  assert.match(file.headers.get("content-type"), /image\/png/);
  assert.match(file.headers.get("content-security-policy") || "", /default-src 'none'/);

  const svg = await admin.call("/api/admin/uploads", {
    method: "POST",
    json: { dataUrl: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" }
  });
  assert.equal(svg.status, 400);
});

test("смена пароля завершает другие сессии", async () => {
  const first = createClient(server.base);
  const second = createClient(server.base);
  assert.equal((await first.call("/api/admin/login", { method: "POST", json: { password: "owner-pass-12345" } })).status, 200);
  assert.equal((await second.call("/api/admin/login", { method: "POST", json: { password: "owner-pass-12345" } })).status, 200);

  const changed = await first.call("/api/admin/password", {
    method: "POST",
    json: { current: "owner-pass-12345", next: "new-owner-pass-6789" }
  });
  assert.equal(changed.status, 200);
  assert.equal((await first.call("/api/admin/me")).data.authenticated, true);
  assert.equal((await second.call("/api/admin/me")).data.authenticated, false);

  const relogin = createClient(server.base);
  assert.equal((await relogin.call("/api/admin/login", { method: "POST", json: { password: "owner-pass-12345" } })).status, 401);
  assert.equal((await relogin.call("/api/admin/login", { method: "POST", json: { password: "new-owner-pass-6789" } })).status, 200);
});

test("обход каталогов и служебные файлы недоступны", async () => {
  for (const path of ["/../server.js", "/server/db.js", "/data/garant.db", "/uploads/../package.json"]) {
    const res = await fetch(server.base + path);
    assert.equal(res.status, 404, path);
  }
});

test("статика отдаётся с корректным типом и защитными заголовками", async () => {
  const page = await fetch(server.base + "/");
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-type"), /text\/html/);
  assert.match(page.headers.get("content-security-policy") || "", /default-src 'self'/);
  assert.equal(page.headers.get("x-content-type-options"), "nosniff");

  const admin = await fetch(server.base + "/admin.html");
  assert.equal(admin.status, 200);
  assert.match(admin.headers.get("x-robots-tag") || "", /noindex/);
});
