/* Локальная заглушка Supabase для проверок без сети и без облака.
   Повторяет контракт, который использует backend.js: Auth, REST (settings,
   bookings), RPC из supabase/schema.sql и Storage. Плюс раздаёт статику —
   страницы обращаются к «Supabase» на том же origin.

   Запуск вручную: node tools/mock-supabase.mjs  (порт 8799)
   Для тестов: import { startMock } from "./mock-supabase.mjs" */
import http from "node:http";
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const ADMIN_EMAIL = "owner@example.com";
export const ADMIN_PASSWORD = "verify-pass-12345";

const MIME = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".webmanifest": "application/manifest+json", ".json": "application/json",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
  ".ico": "image/x-icon", ".webp": "image/webp"
};

const sha256 = (v) => crypto.createHash("sha256").update(v).digest("hex");

function createState() {
  return {
    settings: {},
    bookings: [],
    uploads: new Map(),
    users: new Map([[ADMIN_EMAIL, ADMIN_PASSWORD]]),
    sessions: new Map(),   // access_token -> email
    refresh: new Map()     // refresh_token -> email
  };
}

function json(res, status, body, headers) {
  const text = body === undefined ? "" : JSON.stringify(body);
  res.writeHead(status, Object.assign({
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(text),
    "Cache-Control": "no-store"
  }, headers || {}));
  res.end(text);
}

function readBody(req, limit = 3 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) { reject(new Error("too_large")); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function toIso(value) {
  if (!value) return null;
  const d = new Date(value);
  return isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

export async function startMock(options = {}) {
  const port = options.port || 0;
  const state = createState();
  if (options.adminEmail) {
    state.users.clear();
    state.users.set(options.adminEmail, options.adminPassword || ADMIN_PASSWORD);
  }
  const origin = (req) => "http://" + (req.headers.host || "127.0.0.1:" + port);

  const tokenUser = (req) => {
    const auth = String(req.headers.authorization || "");
    const token = auth.replace(/^Bearer\s+/i, "");
    if (!token) return null;
    return state.sessions.get(token) || null;
  };

  const bookingRow = (b) => ({
    id: b.id, iso: b.iso, phone: b.phone, reason: b.reason,
    client_hash: b.client_hash, created_at: b.created_at
  });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, origin(req));
    const p = url.pathname;
    const method = req.method;

    try {
      /* ---------- Управление заглушкой ---------- */
      if (p === "/__test/reset" && method === "POST") {
        state.bookings.length = 0;
        state.settings = {};
        state.uploads.clear();
        state.sessions.clear();
        state.refresh.clear();
        const body = await readBody(req).then((b) => b.length ? JSON.parse(b) : {}).catch(() => ({}));
        if (body.adminEmail) state.users.set(body.adminEmail, body.adminPassword || ADMIN_PASSWORD);
        return json(res, 200, { ok: true });
      }

      if (p === "/__test/state" && method === "GET") {
        return json(res, 200, {
          bookings: state.bookings.map(bookingRow),
          settings: state.settings,
          uploads: Array.from(state.uploads.keys())
        });
      }

      /* ---------- Auth ---------- */
      if (p === "/auth/v1/token" && method === "POST") {
        const body = JSON.parse((await readBody(req)).toString() || "{}");
        const grant = url.searchParams.get("grant_type");
        if (grant === "password") {
          const email = String(body.email || "").trim().toLowerCase();
          const password = String(body.password || "");
          const known = state.users.get(email);
          if (!known || known !== password) {
            return json(res, 400, { error: "invalid_grant", error_description: "Invalid login credentials" });
          }
          const access = "acc_" + crypto.randomUUID();
          const refresh = "ref_" + crypto.randomUUID();
          state.sessions.set(access, email);
          state.refresh.set(refresh, email);
          return json(res, 200, {
            access_token: access, refresh_token: refresh,
            token_type: "bearer", expires_in: 3600,
            user: { id: sha256(email).slice(0, 32), email }
          });
        }
        if (grant === "refresh_token") {
          const owner = state.refresh.get(String(body.refresh_token || ""));
          if (!owner) return json(res, 400, { error: "invalid_grant", error_description: "Invalid Refresh Token" });
          const access = "acc_" + crypto.randomUUID();
          state.sessions.set(access, owner);
          return json(res, 200, {
            access_token: access, refresh_token: body.refresh_token,
            token_type: "bearer", expires_in: 3600, user: { email: owner }
          });
        }
        return json(res, 400, { error: "unsupported_grant_type" });
      }

      if (p === "/auth/v1/user") {
        const owner = tokenUser(req);
        if (!owner) return json(res, 401, { message: "invalid claim: missing sub claim" });
        if (method === "GET") return json(res, 200, { email: owner });
        if (method === "PUT") {
          const body = JSON.parse((await readBody(req)).toString() || "{}");
          const next = String(body.password || "");
          if (next.length < 6) {
            return json(res, 422, { message: "Password should be at least 6 characters." });
          }
          state.users.set(owner, next);
          return json(res, 200, { email: owner });
        }
      }

      if (p === "/auth/v1/logout" && method === "POST") {
        const owner = tokenUser(req);
        if (owner) {
          for (const [t, e] of Array.from(state.sessions)) if (e === owner) state.sessions.delete(t);
          for (const [t, e] of Array.from(state.refresh)) if (e === owner) state.refresh.delete(t);
        }
        res.writeHead(204);
        return res.end();
      }

      /* ---------- RPC из schema.sql ---------- */
      if (p === "/rest/v1/rpc/public_taken_days" && method === "POST") {
        const today = new Date().toISOString().slice(0, 10);
        return json(res, 200, state.bookings.filter((b) => b.iso >= today).map((b) => ({ iso: b.iso })));
      }

      if (p === "/rest/v1/rpc/create_booking" && method === "POST") {
        const body = JSON.parse((await readBody(req)).toString() || "{}");
        const clientId = String(body.p_client_id || "");
        const iso = toIso(body.p_iso);
        const phone = String(body.p_phone || "").trim();
        const reason = String(body.p_reason || "").trim();
        if (clientId.length < 20) return json(res, 400, { code: "P0001", message: "client_required" });
        const today = new Date().toISOString().slice(0, 10);
        const limit = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
        if (!iso || iso < today || iso > limit) {
          return json(res, 400, { code: "P0001", message: "date_out_of_range" });
        }
        if (phone.length < 5 || phone.length > 32) return json(res, 400, { code: "P0001", message: "bad_phone" });
        if (reason.length < 3 || reason.length > 120) return json(res, 400, { code: "P0001", message: "bad_reason" });
        if (state.bookings.some((b) => b.iso === iso)) {
          return json(res, 400, { code: "P0001", message: "day_taken" });
        }
        const row = {
          id: crypto.randomUUID(), iso, phone, reason,
          client_hash: sha256(clientId), created_at: new Date().toISOString()
        };
        state.bookings.push(row);
        return json(res, 200, {
          id: row.id, iso: row.iso, phone: row.phone, reason: row.reason, createdAt: row.created_at
        });
      }

      if (p === "/rest/v1/rpc/my_bookings" && method === "POST") {
        const body = JSON.parse((await readBody(req)).toString() || "{}");
        const hash = sha256(String(body.p_client_id || ""));
        const list = state.bookings.filter((b) => b.client_hash === hash).sort((a, b) => a.iso.localeCompare(b.iso));
        return json(res, 200, list.map(bookingRow));
      }

      if (p === "/rest/v1/rpc/cancel_booking" && method === "POST") {
        const body = JSON.parse((await readBody(req)).toString() || "{}");
        const hash = sha256(String(body.p_client_id || ""));
        const idx = state.bookings.findIndex((b) => b.id === body.p_id && b.client_hash === hash);
        if (idx === -1) return json(res, 200, false);
        state.bookings.splice(idx, 1);
        return json(res, 200, true);
      }

      /* ---------- REST ---------- */
      if (p === "/rest/v1/settings") {
        if (method === "GET") {
          return json(res, 200, [{ id: 1, data: state.settings }]);
        }
        if (method === "PATCH") {
          if (!tokenUser(req)) return json(res, 401, { message: "unauthorized" });
          const body = JSON.parse((await readBody(req)).toString() || "{}");
          state.settings = body.data || {};
          return json(res, 200, [{ id: 1, data: state.settings }]);
        }
      }

      if (p === "/rest/v1/bookings") {
        if (!tokenUser(req)) return json(res, 401, { message: "unauthorized" });
        if (method === "GET") {
          const list = state.bookings.slice().sort((a, b) => a.iso.localeCompare(b.iso));
          return json(res, 200, list.map((b) => ({
            id: b.id, iso: b.iso, phone: b.phone, reason: b.reason, created_at: b.created_at
          })));
        }
        if (method === "DELETE") {
          const id = String(url.searchParams.get("id") || "").replace(/^eq\./, "");
          const idx = state.bookings.findIndex((b) => b.id === id);
          if (idx === -1) return json(res, 404, { message: "not_found" });
          state.bookings.splice(idx, 1);
          res.writeHead(204);
          return res.end();
        }
      }

      /* ---------- Storage ---------- */
      if (p.startsWith("/storage/v1/object/photos/") && method === "POST") {
        if (!tokenUser(req)) return json(res, 401, { message: "unauthorized" });
        const name = p.slice("/storage/v1/object/photos/".length);
        const buf = await readBody(req);
        state.uploads.set(name, { buffer: buf, type: req.headers["content-type"] || "application/octet-stream" });
        return json(res, 200, { Key: "photos/" + name });
      }

      if (p.startsWith("/storage/v1/object/public/photos/") && method === "GET") {
        const name = p.slice("/storage/v1/object/public/photos/".length);
        const file = state.uploads.get(name);
        if (!file) return json(res, 404, { message: "not_found" });
        res.writeHead(200, { "Content-Type": file.type, "Cache-Control": "no-store" });
        return res.end(file.buffer);
      }

      /* ---------- Статика ---------- */
      let rel = decodeURIComponent(p);
      if (rel === "/") rel = "/index.html";
      if (rel === "/backend-config.js") {
        const text = `window.GARANT_BACKEND = { url: ${JSON.stringify(origin(req))}, anonKey: "mock-anon-key-for-local-checks" };\n`;
        res.writeHead(200, { "Content-Type": MIME[".js"], "Cache-Control": "no-store" });
        return res.end(text);
      }
      if (rel.split("/").includes("..") || rel.startsWith("/data/") || rel.startsWith("/server/") || rel.startsWith("/.git")) {
        return json(res, 404, { message: "not_found" });
      }
      const file = path.join(ROOT, rel);
      if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        return json(res, 404, { message: "not_found" });
      }
      res.writeHead(200, {
        "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream",
        "Cache-Control": "no-store"
      });
      return fs.createReadStream(file).pipe(res);
    } catch (e) {
      return json(res, 500, { message: String(e && e.message || e) });
    }
  });

  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;

  return {
    base,
    state,
    adminEmail: options.adminEmail || ADMIN_EMAIL,
    adminPassword: options.adminPassword || ADMIN_PASSWORD,
    async reset(body) {
      await fetch(base + "/__test/reset", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body || {})
      });
    },
    async stop() {
      await new Promise((resolve) => server.close(resolve));
    }
  };
}

/* Прямой запуск: удобно открыть сайт локально как на Pages. */
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const mock = await startMock({ port: Number(process.env.PORT) || 8799 });
  console.log("Мок Supabase + сайт: " + mock.base);
  console.log("Панель: " + mock.base + "/admin.html — " + mock.adminEmail + " / " + mock.adminPassword);
}
