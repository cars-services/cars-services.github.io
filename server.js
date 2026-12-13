"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const { openDb } = require("./server/db");
const { DEFAULTS } = require("./server/defaults");
const security = require("./server/security");
const {
  httpError,
  jsonContent,
  sendJson,
  readJson,
  clientIp,
  isSecure,
  sameOrigin,
  applySecurityHeaders
} = require("./server/http");
const {
  validateSettings,
  validateBookingInput,
  validateUploadDataUrl
} = require("./server/validate");
const { serveStatic, serveUpload } = require("./server/static");
const { bookingWindow, inBookingWindow, formatLabel } = require("./server/time");

const ROOT = __dirname;
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, "data"));
const UPLOAD_DIR = path.join(DATA_DIR, "uploads");
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || "0.0.0.0";
const TRUST_PROXY = process.env.TRUST_PROXY === "1" || process.env.TRUST_PROXY === "true";
const API_BODY_LIMIT = 64 * 1024;
const UPLOAD_BODY_LIMIT = 3.5 * 1024 * 1024;

let db = null;
let setupToken = null;
let setupTokenPath = null;

function logSetupToken() {
  console.log("");
  console.log("Первый запуск: администратор ещё не создан.");
  console.log("Код настройки: " + setupToken);
  console.log("Откройте /admin.html и задайте пароль. Код также сохранён в " + setupTokenPath + ".");
  console.log("");
}

async function init() {
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  fs.mkdirSync(UPLOAD_DIR, { recursive: true, mode: 0o700 });
  db = openDb(DATA_DIR);

  if (!db.getSettings()) db.saveSettings(validateSettings(DEFAULTS));

  if (!db.getAdmin()) {
    if (process.env.ADMIN_PASSWORD) {
      const problem = security.passwordProblem(process.env.ADMIN_PASSWORD);
      if (problem) {
        console.error("ADMIN_PASSWORD: " + problem);
        process.exit(1);
      }
      db.setAdminHash(await security.hashPassword(process.env.ADMIN_PASSWORD));
      console.log("Администратор создан из ADMIN_PASSWORD.");
    } else {
      setupToken = process.env.ADMIN_SETUP_TOKEN || crypto.randomBytes(9).toString("base64url");
      setupTokenPath = path.join(DATA_DIR, "setup-token.txt");
      fs.writeFileSync(setupTokenPath, setupToken + "\n", { mode: 0o600 });
      logSetupToken();
    }
  }

  db.deleteExpiredSessions();
  setInterval(() => db.deleteExpiredSessions(), 6 * 60 * 60 * 1000).unref();
}

function publicSettings() {
  const s = db.getSettings() || DEFAULTS;
  return {
    name: s.name,
    tagline: s.tagline,
    phone: s.phone,
    address: s.address,
    hours: s.hours,
    telegram: s.telegram || "",
    gis: s.gis || "",
    accent: s.accent,
    hero: s.hero,
    services: Array.isArray(s.services) ? s.services : []
  };
}

function configPayload() {
  const { from, to, days } = bookingWindow();
  return {
    settings: publicSettings(),
    taken: db.takenDates(from, to),
    today: from,
    days
  };
}

function formatBooking(row) {
  return {
    id: row.id,
    iso: row.iso,
    label: row.label,
    phone: row.phone,
    reason: row.reason,
    createdAt: row.created_at || row.createdAt
  };
}

function assertSameOrigin(req) {
  if (!sameOrigin(req, TRUST_PROXY)) {
    throw httpError(403, "bad_origin", "Запрос с другого сайта отклонён.");
  }
}

function assertJson(req) {
  if (!jsonContent(req)) throw httpError(415, "json_required", "Ожидается application/json.");
}

async function readBody(req, limit) {
  assertSameOrigin(req);
  assertJson(req);
  return readJson(req, limit || API_BODY_LIMIT);
}

function applyLimit(req, name, max, windowMs) {
  const ip = clientIp(req, TRUST_PROXY);
  const result = security.hitLimit(name + ":" + ip, max, windowMs);
  if (!result.ok) {
    const err = httpError(429, "rate_limited", "Слишком много попыток. Попробуйте позже.");
    err.retryAfter = result.retryAfter;
    throw err;
  }
  return ip;
}

function clientId(req) {
  const value = String(req.headers["x-client-id"] || "");
  if (!security.isValidClientId(value)) {
    throw httpError(400, "client_id_required", "Не удалось определить устройство. Обновите страницу.");
  }
  return value;
}

function adminSession(req) {
  const token = security.readSessionToken(req);
  if (!token) return null;
  const tokenHash = security.hashToken(token);
  const row = db.getSession(tokenHash);
  if (!row) return null;
  if (row.expires_at <= Date.now()) {
    db.deleteSession(tokenHash);
    return null;
  }
  return { token, tokenHash };
}

async function requireAdmin(req, res) {
  const session = adminSession(req);
  if (!session) {
    sendJson(res, 401, { error: "unauthorized", message: "Требуется вход в панель." });
    return null;
  }
  return session;
}

function issueSession(res, secure) {
  const token = security.newSessionToken();
  db.createSession(security.hashToken(token), security.SESSION_TTL_MS);
  res.setHeader("Set-Cookie", security.sessionCookie(token, secure));
}

function noContent(res) {
  res.statusCode = 204;
  res.end();
}

async function handleApi(req, res, url) {
  const pathname = url.pathname;
  const method = req.method;
  const secure = isSecure(req, TRUST_PROXY);

  if (pathname === "/api/health" && method === "GET") {
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === "/api/config" && method === "GET") {
    return sendJson(res, 200, configPayload());
  }

  if (pathname === "/api/bookings" && method === "POST") {
    applyLimit(req, "booking", 20, 60 * 60 * 1000);
    const body = await readBody(req);
    const data = validateBookingInput(body);
    if (!inBookingWindow(data.iso)) {
      throw httpError(400, "date_out_of_range", "Выберите дату в ближайшие две недели.");
    }
    const id = clientId(req);
    if (db.getBookingByIso(data.iso)) {
      return sendJson(res, 409, { error: "day_taken", message: "Этот день уже занят. Выберите другой." });
    }
    const booking = {
      id: crypto.randomUUID(),
      iso: data.iso,
      label: formatLabel(data.iso),
      phone: data.phone,
      reason: data.reason,
      clientHash: security.clientHash(id),
      createdAt: new Date().toISOString()
    };
    try {
      db.insertBooking(booking);
    } catch (e) {
      if (String(e.message || "").indexOf("UNIQUE") !== -1) {
        return sendJson(res, 409, { error: "day_taken", message: "Этот день уже занят. Выберите другой." });
      }
      throw e;
    }
    return sendJson(res, 201, { booking: formatBooking({ ...booking, created_at: booking.createdAt }) });
  }

  if (pathname === "/api/bookings/mine" && method === "GET") {
    applyLimit(req, "mine", 120, 60 * 60 * 1000);
    const owner = clientId(req);
    const list = db.listBookingsForClient(security.clientHash(owner)).map(formatBooking);
    return sendJson(res, 200, { bookings: list });
  }

  const bookingDelete = /^\/api\/bookings\/([A-Za-z0-9-]{8,64})$/.exec(pathname);
  if (bookingDelete && method === "DELETE") {
    assertSameOrigin(req);
    applyLimit(req, "cancel", 30, 60 * 60 * 1000);
    const owner = clientId(req);
    const changed = db.deleteBookingForClient(bookingDelete[1], security.clientHash(owner));
    if (!changed) return sendJson(res, 404, { error: "not_found", message: "Заявка не найдена." });
    return noContent(res);
  }

  if (pathname === "/api/admin/me" && method === "GET") {
    return sendJson(res, 200, {
      authenticated: !!adminSession(req),
      setupRequired: !db.getAdmin()
    });
  }

  if (pathname === "/api/admin/setup" && method === "POST") {
    applyLimit(req, "setup", 5, 15 * 60 * 1000);
    if (db.getAdmin()) return sendJson(res, 409, { error: "already_setup", message: "Пароль уже задан." });
    if (!setupToken) return sendJson(res, 409, { error: "already_setup", message: "Настройка недоступна." });
    const body = await readBody(req);
    const token = typeof body.token === "string" ? body.token.slice(0, 200) : "";
    if (!token || !security.safeEqualText(token, setupToken)) {
      return sendJson(res, 401, { error: "bad_setup_token", message: "Неверный код настройки." });
    }
    const problem = security.passwordProblem(body.password);
    if (problem) throw httpError(400, "weak_password", problem);
    db.setAdminHash(await security.hashPassword(body.password));
    if (setupTokenPath) {
      try { fs.rmSync(setupTokenPath, { force: true }); } catch (e) { /* noop */ }
    }
    setupToken = null;
    setupTokenPath = null;
    issueSession(res, secure);
    return sendJson(res, 201, { ok: true });
  }

  if (pathname === "/api/admin/login" && method === "POST") {
    const ip = applyLimit(req, "login", 5, 15 * 60 * 1000);
    if (!db.getAdmin()) return sendJson(res, 409, { error: "setup_required", message: "Сначала задайте пароль." });
    const body = await readBody(req);
    const admin = db.getAdmin();
    const ok = await security.verifyPassword(body.password, admin.pass_hash);
    if (!ok) {
      return sendJson(res, 401, { error: "bad_credentials", message: "Неверный пароль." });
    }
    security.resetLimit("login:" + ip);
    const existing = adminSession(req);
    if (existing) db.deleteSession(existing.tokenHash);
    issueSession(res, secure);
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === "/api/admin/logout" && method === "POST") {
    assertSameOrigin(req);
    const session = adminSession(req);
    if (session) db.deleteSession(session.tokenHash);
    res.setHeader("Set-Cookie", security.clearSessionCookies(secure));
    return noContent(res);
  }

  if (pathname === "/api/admin/bookings" && method === "GET") {
    const session = await requireAdmin(req, res);
    if (!session) return;
    return sendJson(res, 200, { bookings: db.listBookings().map(formatBooking) });
  }

  const adminBookingDelete = /^\/api\/admin\/bookings\/([A-Za-z0-9-]{8,64})$/.exec(pathname);
  if (adminBookingDelete && method === "DELETE") {
    const session = await requireAdmin(req, res);
    if (!session) return;
    assertSameOrigin(req);
    const changed = db.deleteBooking(adminBookingDelete[1]);
    if (!changed) return sendJson(res, 404, { error: "not_found", message: "Заявка не найдена." });
    return noContent(res);
  }

  if (pathname === "/api/admin/settings" && method === "GET") {
    const session = await requireAdmin(req, res);
    if (!session) return;
    return sendJson(res, 200, { settings: publicSettings() });
  }

  if (pathname === "/api/admin/settings" && method === "PUT") {
    const session = await requireAdmin(req, res);
    if (!session) return;
    applyLimit(req, "settings", 60, 10 * 60 * 1000);
    const body = await readBody(req);
    const settings = validateSettings(body.settings !== undefined ? body.settings : body);
    db.saveSettings(settings);
    return sendJson(res, 200, { settings: publicSettings() });
  }

  if (pathname === "/api/admin/password" && method === "POST") {
    const session = await requireAdmin(req, res);
    if (!session) return;
    applyLimit(req, "password", 10, 15 * 60 * 1000);
    const body = await readBody(req);
    const admin = db.getAdmin();
    const ok = await security.verifyPassword(body.current, admin.pass_hash);
    if (!ok) return sendJson(res, 401, { error: "bad_credentials", message: "Текущий пароль неверен." });
    const problem = security.passwordProblem(body.next);
    if (problem) throw httpError(400, "weak_password", problem);
    db.setAdminHash(await security.hashPassword(body.next));
    db.deleteAllSessions();
    issueSession(res, secure);
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === "/api/admin/uploads" && method === "POST") {
    const session = await requireAdmin(req, res);
    if (!session) return;
    applyLimit(req, "upload", 30, 60 * 60 * 1000);
    const body = await readBody(req, UPLOAD_BODY_LIMIT);
    const file = validateUploadDataUrl(body.dataUrl);
    const name = crypto.randomUUID() + "." + file.ext;
    fs.mkdirSync(UPLOAD_DIR, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(UPLOAD_DIR, name), file.buffer, { mode: 0o600 });
    return sendJson(res, 201, { url: "/uploads/" + name });
  }

  throw httpError(404, "not_found", "Метод не найден.");
}

async function handleRequest(req, res) {
  const secure = isSecure(req, TRUST_PROXY);
  applySecurityHeaders(res, secure);

  let url;
  try {
    url = new URL(req.url, "http://localhost");
  } catch (e) {
    res.statusCode = 400;
    res.end("Bad request");
    return;
  }
  const pathname = url.pathname;

  if (pathname.startsWith("/api/")) {
    try {
      await handleApi(req, res, url);
    } catch (err) {
      const status = err && err.status ? err.status : 500;
      if (status >= 500) console.error("[api]", err && err.stack ? err.stack : err);
      const extra = err && err.retryAfter ? { "Retry-After": String(err.retryAfter) } : undefined;
      sendJson(res, status, {
        error: (err && err.code) || "server_error",
        message: status >= 500 ? "Внутренняя ошибка сервера." : (err && err.message) || "Ошибка запроса."
      }, extra);
    }
    return;
  }

  if (pathname.startsWith("/uploads/")) {
    serveUpload(req, res, DATA_DIR, pathname);
    return;
  }

  serveStatic(req, res, ROOT, pathname);
}

async function main() {
  await init();

  const server = http.createServer((req, res) => {
    const started = Date.now();
    res.on("finish", () => {
      if (req.url && req.url.startsWith("/api/")) {
        console.log(`${req.method} ${req.url.split("?")[0]} ${res.statusCode} ${Date.now() - started}ms`);
      }
    });
    handleRequest(req, res).catch((err) => {
      console.error("[server]", err && err.stack ? err.stack : err);
      if (!res.headersSent) {
        res.statusCode = 500;
        res.end("Internal error");
      } else {
        try { res.destroy(); } catch (e) { /* noop */ }
      }
    });
  });

  server.on("error", (err) => {
    console.error("Не удалось запустить сервер:", err.message);
    process.exit(1);
  });

  server.listen(PORT, HOST, () => {
    console.log(`Гарант авто: http://${HOST}:${PORT}`);
    console.log(`Данные: ${DATA_DIR}`);
    console.log("Cookie Secure включается автоматически при HTTPS" + (TRUST_PROXY ? " (TRUST_PROXY=1)" : ""));
  });

  let closing = false;
  function shutdown(signal) {
    if (closing) return;
    closing = true;
    console.log(`\n${signal}: остановка…`);
    server.close(() => {
      try { db.close(); } catch (e) { /* noop */ }
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 5000).unref();
  }
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
