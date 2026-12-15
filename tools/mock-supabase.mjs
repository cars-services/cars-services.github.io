/* Локальная заглушка Supabase для проверок без сети и без облака.
   Повторяет контракт из backend.js и supabase/schema.sql: Auth, RPC
   (site_config, create_booking, admin_*, claim_site) и Storage. Плюс
   раздаёт статику и ведёт себя как GitHub Pages: неизвестный путь отдаёт
   404.html, поэтому сайты открываются по /garant-avto/, /go-serves/ и т. д.

   Запуск вручную: node tools/mock-supabase.mjs  (порт 8799)
   Для проверок: import { startMock } from "./mock-supabase.mjs" */
import http from "node:http";
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const ADMIN_EMAIL = "owner@example.com";
export const ADMIN_PASSWORD = "verify-pass-12345";
export const DEFAULT_SLUG = "garant-avto";

/* Данные тестового сайта. В шаблоне страницы их нет: всё, что видит
   посетитель, приходит из базы. */
const SITE_DATA = {
  name: "Тест-сервис",
  tagline: "Ремонт и обслуживание автомобилей",
  phone: "+7 (900) 000-00-00",
  address: "Москва, Тестовая улица, 1",
  hours: "Ежедневно 9:00–20:00",
  telegram: "",
  gis: "",
  /* MOCK_ACCENT — чтобы проверять сайты с другим цветом акцента. */
  accent: process.env.MOCK_ACCENT || "#ff5a1f",
  hero: "assets/photos/hero-workshop.jpg",
  services: [
    { id: "s1", name: "Диагностика", desc: "Поиск неисправности и смета.", price: "от 1 500 ₽", photo: "assets/photos/srv-diagnostic.jpg" },
    { id: "s2", name: "Замена масла", desc: "Масло, фильтры, жидкости.", price: "от 800 ₽", photo: "assets/photos/srv-oil.jpg" },
    { id: "s3", name: "Ходовая часть", desc: "Подвеска, стойки, рычаги.", price: "от 2 500 ₽", photo: "assets/photos/srv-suspension.jpg" }
  ]
};

const MIME = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".webmanifest": "application/manifest+json", ".json": "application/json",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
  ".ico": "image/x-icon", ".webp": "image/webp", ".woff2": "font/woff2"
};

const sha256 = (v) => crypto.createHash("sha256").update(v).digest("hex");
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,38}$/;
const DAY = 86400000;

function createState(adminEmail, adminPassword, options) {
  const tenants = new Map();
  tenants.set(DEFAULT_SLUG, { slug: DEFAULT_SLUG, published: true, data: structuredClone(SITE_DATA), created_at: new Date().toISOString() });
  /* Черновик для проверки: посторонний должен увидеть «Такого сайта нет.». */
  if (options && options.draftSite) {
    tenants.set("draft-site", { slug: "draft-site", published: false, data: structuredClone(SITE_DATA), created_at: new Date().toISOString() });
  }

  return {
    tenants,
    members: new Map([[DEFAULT_SLUG, new Set([adminEmail])]]),
    invites: new Map(),          // token -> { slug, expires_at }
    bookings: [],                // { id, slug, iso, phone, reason, client_hash, created_at }
    uploads: new Map(),
    users: new Map([[adminEmail, adminPassword]]),
    sessions: new Map(),         // access_token -> email
    refresh: new Map(),          // refresh_token -> email
    blocked: new Set()           // email'ы, которым закрыт доступ в панель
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
  const adminEmail = (options.adminEmail || ADMIN_EMAIL).trim().toLowerCase();
  const adminPassword = options.adminPassword || ADMIN_PASSWORD;
  const state = createState(adminEmail, adminPassword, options);
  const origin = (req) => "http://" + (req.headers.host || "127.0.0.1:" + port);

  const tokenUser = (req) => {
    const auth = String(req.headers.authorization || "");
    const token = auth.replace(/^Bearer\s+/i, "");
    if (!token) return null;
    return state.sessions.get(token) || null;
  };

  const isMaster = (email) => email === adminEmail;
  const roleOf = (email, slug) => {
    if (isMaster(email)) return "master";
    /* Заблокированный аккаунт теряет доступ ко всем сайтам. */
    if (state.blocked.has(email)) return null;
    const set = state.members.get(slug);
    return set && set.has(email) ? "owner" : null;
  };
  const canEdit = (email, slug) => roleOf(email, slug) !== null;

  const bookingRow = (b) => ({
    id: b.id, iso: b.iso, phone: b.phone, reason: b.reason, created_at: b.created_at
  });

  const siteInfo = (tenant, email) => ({
    slug: tenant.slug,
    published: !!tenant.published,
    data: tenant.data || {},
    role: roleOf(email, tenant.slug)
  });

  const servers = http.createServer(async (req, res) => {
    const url = new URL(req.url, origin(req));
    const p = url.pathname;
    const method = req.method;

    try {
      /* ---------- Управление заглушкой ---------- */
      if (p === "/__test/reset" && method === "POST") {
        const body = await readBody(req).then((b) => b.length ? JSON.parse(b) : {}).catch(() => ({}));
        const fresh = createState(adminEmail, adminPassword);
        state.tenants = fresh.tenants;
        state.members = fresh.members;
        state.invites = fresh.invites;
        state.bookings.length = 0;
        state.uploads.clear();
        state.sessions.clear();
        state.refresh.clear();
        if (body.adminEmail) {
          const email = String(body.adminEmail).trim().toLowerCase();
          state.users.set(email, body.adminPassword || ADMIN_PASSWORD);
        }
        return json(res, 200, { ok: true });
      }

      if (p === "/__test/state" && method === "GET") {
        return json(res, 200, {
          tenants: Array.from(state.tenants.values()).map((t) => ({
            slug: t.slug, published: !!t.published, data: t.data,
            members: Array.from(state.members.get(t.slug) || [])
          })),
          bookings: state.bookings.map((b) => Object.assign({ slug: b.slug }, bookingRow(b))),
          uploads: Array.from(state.uploads.keys())
        });
      }

      /* ---------- Auth ---------- */
      if (p === "/auth/v1/signup" && method === "POST") {
        const body = JSON.parse((await readBody(req)).toString() || "{}");
        const email = String(body.email || "").trim().toLowerCase();
        const password = String(body.password || "");
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          return json(res, 400, { code: "email_invalid", message: "Invalid email" });
        }
        if (password.length < 6) {
          return json(res, 400, { code: "weak_password", message: "Password should be at least 6 characters." });
        }
        if (state.users.has(email)) {
          return json(res, 400, { code: "user_already_exists", message: "User already registered" });
        }
        state.users.set(email, password);
        /* Почта в заглушке не отправляется — подтверждение выключено. */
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

      /* ---------- RPC: публичная часть ---------- */
      const rpc = (name) => p === "/rest/v1/rpc/" + name && method === "POST";
      const bodyOf = async () => JSON.parse((await readBody(req)).toString() || "{}");

      if (rpc("site_config")) {
        const body = await bodyOf();
        const tenant = state.tenants.get(String(body.p_slug || ""));
        /* Как в схеме: черновик для посторонних — null, то есть «нет сайта». */
        const viewer = tokenUser(req);
        if (!tenant || (!tenant.published && !canEdit(viewer, tenant.slug))) {
          return json(res, 200, null);
        }
        const taken = state.bookings.filter((b) => b.slug === tenant.slug).map((b) => ({ iso: b.iso }));
        return json(res, 200, {
          slug: tenant.slug, published: !!tenant.published, data: tenant.data || {}, taken
        });
      }

      if (rpc("create_booking")) {
        const body = await bodyOf();
        const tenant = state.tenants.get(String(body.p_slug || ""));
        if (!tenant) return json(res, 404, { code: "site_not_found", message: "unknown_site" });
        /* Черновик для посторонних неотличим от несуществующего адреса. */
        if (!tenant.published) return json(res, 400, { code: "P0001", message: "site_not_found" });

        const clientId = String(body.p_client_id || "");
        const iso = toIso(body.p_iso);
        const phone = String(body.p_phone || "").trim();
        const reason = String(body.p_reason || "").trim();
        if (clientId.length < 20) return json(res, 400, { code: "P0001", message: "client_required" });
        const today = new Date().toISOString().slice(0, 10);
        const limit = new Date(Date.now() + 14 * DAY).toISOString().slice(0, 10);
        if (!iso || iso < today || iso > limit) {
          return json(res, 400, { code: "P0001", message: "date_out_of_range" });
        }
        if (phone.length < 5 || phone.length > 32) return json(res, 400, { code: "P0001", message: "bad_phone" });
        if (reason.length < 3 || reason.length > 120) return json(res, 400, { code: "P0001", message: "bad_reason" });
        if (state.bookings.some((b) => b.slug === tenant.slug && b.iso === iso)) {
          return json(res, 400, { code: "P0001", message: "day_taken" });
        }
        const row = {
          id: crypto.randomUUID(), slug: tenant.slug, iso, phone, reason,
          client_hash: sha256(clientId), created_at: new Date().toISOString()
        };
        state.bookings.push(row);
        return json(res, 200, {
          id: row.id, iso: row.iso, phone: row.phone, reason: row.reason, createdAt: row.created_at
        });
      }

      if (rpc("my_bookings")) {
        const body = await bodyOf();
        const hash = sha256(String(body.p_client_id || ""));
        const list = state.bookings
          .filter((b) => b.slug === String(body.p_slug || "") && b.client_hash === hash)
          .sort((a, b) => a.iso.localeCompare(b.iso));
        return json(res, 200, list.map(bookingRow));
      }

      if (rpc("cancel_booking")) {
        const body = await bodyOf();
        const hash = sha256(String(body.p_client_id || ""));
        /* Как в схеме: отмена — только по id и ключу устройства. */
        const idx = state.bookings.findIndex((b) => b.id === body.p_id && b.client_hash === hash);
        if (idx === -1) return json(res, 200, false);
        state.bookings.splice(idx, 1);
        return json(res, 200, true);
      }

      /* ---------- RPC: панель ---------- */
      const requireUser = () => {
        const owner = tokenUser(req);
        if (!owner) { json(res, 401, { message: "unauthorized" }); return null; }
        return owner;
      };

      if (rpc("my_sites")) {
        const owner = requireUser();
        if (!owner) return;
        const sites = Array.from(state.tenants.values())
          .filter((t) => canEdit(owner, t.slug))
          .map((t) => siteInfo(t, owner));
        return json(res, 200, sites);
      }

      if (rpc("admin_get_site")) {
        const owner = requireUser();
        if (!owner) return;
        const body = await bodyOf();
        const tenant = state.tenants.get(String(body.p_slug || ""));
        if (!tenant) return json(res, 404, { code: "site_not_found", message: "unknown_site" });
        if (!canEdit(owner, tenant.slug)) return json(res, 403, { code: "not_member", message: "not_member" });
        return json(res, 200, {
          slug: tenant.slug, published: !!tenant.published, data: tenant.data || {}
        });
      }

      if (rpc("admin_update_site")) {
        const owner = requireUser();
        if (!owner) return;
        const body = await bodyOf();
        const tenant = state.tenants.get(String(body.p_slug || ""));
        if (!tenant) return json(res, 404, { code: "site_not_found", message: "unknown_site" });
        if (!canEdit(owner, tenant.slug)) return json(res, 403, { code: "not_member", message: "not_member" });
        if (body.p_data === undefined || body.p_data === null) {
          return json(res, 400, { code: "bad_settings", message: "bad_settings" });
        }
        tenant.data = body.p_data;
        return json(res, 200, {
          slug: tenant.slug, published: !!tenant.published, data: tenant.data
        });
      }

      if (rpc("admin_create_site")) {
        const owner = requireUser();
        if (!owner) return;
        if (!isMaster(owner)) return json(res, 403, { code: "not_master", message: "not_master" });
        const body = await bodyOf();
        const slug = String(body.p_slug || "").trim().toLowerCase();
        if (!SLUG_RE.test(slug)) return json(res, 400, { code: "bad_slug", message: "bad_slug" });
        if (state.tenants.has(slug)) return json(res, 409, { code: "slug_taken", message: "slug_taken" });
        const tenant = {
          slug,
          published: !!body.p_published,
          data: body.p_data || {},
          created_at: new Date().toISOString()
        };
        state.tenants.set(slug, tenant);
        state.members.set(slug, new Set());
        return json(res, 200, {
          slug: tenant.slug, published: tenant.published, data: tenant.data, role: "master"
        });
      }

      if (rpc("admin_set_published")) {
        const owner = requireUser();
        if (!owner) return;
        if (!isMaster(owner)) return json(res, 403, { code: "not_master", message: "not_master" });
        const body = await bodyOf();
        const tenant = state.tenants.get(String(body.p_slug || ""));
        if (!tenant) return json(res, 404, { code: "site_not_found", message: "unknown_site" });
        tenant.published = !!body.p_published;
        return json(res, 200, { slug: tenant.slug, published: tenant.published });
      }

      if (rpc("admin_delete_site")) {
        const owner = requireUser();
        if (!owner) return;
        if (!isMaster(owner)) return json(res, 403, { code: "not_master", message: "not_master" });
        const body = await bodyOf();
        const slug = String(body.p_slug || "");
        if (!state.tenants.has(slug)) return json(res, 404, { code: "site_not_found", message: "unknown_site" });
        state.tenants.delete(slug);
        state.members.delete(slug);
        for (let i = state.bookings.length - 1; i >= 0; i--) {
          if (state.bookings[i].slug === slug) state.bookings.splice(i, 1);
        }
        return json(res, 200, true);
      }

      if (rpc("admin_bookings")) {
        const owner = requireUser();
        if (!owner) return;
        const body = await bodyOf();
        const slug = String(body.p_slug || "");
        if (!canEdit(owner, slug)) return json(res, 403, { code: "not_member", message: "not_member" });
        const list = state.bookings.filter((b) => b.slug === slug).sort((a, b) => a.iso.localeCompare(b.iso));
        return json(res, 200, list.map((b) => ({
          id: b.id, iso: b.iso, phone: b.phone, reason: b.reason, createdAt: b.created_at
        })));
      }

      if (rpc("admin_delete_booking")) {
        const owner = requireUser();
        if (!owner) return;
        const body = await bodyOf();
        const idx = state.bookings.findIndex((b) => b.id === body.p_id);
        if (idx === -1) return json(res, 404, { code: "booking_not_found", message: "booking_not_found" });
        if (!canEdit(owner, state.bookings[idx].slug)) {
          return json(res, 403, { code: "not_member", message: "not_member" });
        }
        state.bookings.splice(idx, 1);
        return json(res, 200, true);
      }

      if (rpc("admin_members")) {
        const owner = requireUser();
        if (!owner) return;
        const body = await bodyOf();
        const slug = String(body.p_slug || "");
        if (!canEdit(owner, slug)) return json(res, 403, { code: "not_member", message: "not_member" });
        const members = Array.from(state.members.get(slug) || []).map((email) => ({ email }));
        return json(res, 200, members);
      }

      if (rpc("admin_remove_member")) {
        const owner = requireUser();
        if (!owner) return;
        if (!isMaster(owner)) return json(res, 403, { code: "not_master", message: "not_master" });
        const body = await bodyOf();
        const set = state.members.get(String(body.p_slug || ""));
        if (set) set.delete(String(body.p_email || "").trim().toLowerCase());
        return json(res, 200, true);
      }

      if (rpc("master_accounts")) {
        const viewer = requireUser();
        if (!viewer) return;
        if (!isMaster(viewer)) return json(res, 403, { code: "forbidden", message: "forbidden" });
        const accounts = Array.from(state.users.keys()).sort().map((email) => ({
          email,
          userId: sha256(email).slice(0, 32),
          master: isMaster(email),
          blocked: state.blocked.has(email),
          lastSignIn: null,
          sites: Array.from(state.members.entries())
            .filter(([, set]) => set.has(email))
            .map(([slug]) => slug)
            .sort()
        }));
        return json(res, 200, accounts);
      }

      if (rpc("master_block_account")) {
        const viewer = requireUser();
        if (!viewer) return;
        if (!isMaster(viewer)) return json(res, 403, { code: "forbidden", message: "forbidden" });
        const body = await bodyOf();
        const email = String(body.p_email || "").trim().toLowerCase();
        if (!state.users.has(email)) return json(res, 400, { code: "user_not_found", message: "user_not_found" });
        if (email === viewer) return json(res, 400, { code: "cannot_modify_self", message: "cannot_modify_self" });
        if (isMaster(email)) return json(res, 400, { code: "cannot_modify_master", message: "cannot_modify_master" });
        if (body.p_blocked === false) state.blocked.delete(email);
        else state.blocked.add(email);
        return json(res, 200, true);
      }

      if (rpc("master_revoke_site_access")) {
        const viewer = requireUser();
        if (!viewer) return;
        if (!isMaster(viewer)) return json(res, 403, { code: "forbidden", message: "forbidden" });
        const body = await bodyOf();
        const email = String(body.p_email || "").trim().toLowerCase();
        if (!state.users.has(email)) return json(res, 400, { code: "user_not_found", message: "user_not_found" });
        if (email === viewer || isMaster(email)) return json(res, 400, { code: "cannot_modify_master", message: "cannot_modify_master" });
        const slug = String(body.p_slug || "").trim().toLowerCase();
        let removed = 0;
        for (const [site, set] of state.members.entries()) {
          if (slug && site !== slug) continue;
          if (set.delete(email)) removed += 1;
        }
        return json(res, 200, removed);
      }

      if (rpc("master_delete_account")) {
        const viewer = requireUser();
        if (!viewer) return;
        if (!isMaster(viewer)) return json(res, 403, { code: "forbidden", message: "forbidden" });
        const body = await bodyOf();
        const email = String(body.p_email || "").trim().toLowerCase();
        if (!state.users.has(email)) return json(res, 400, { code: "user_not_found", message: "user_not_found" });
        if (email === viewer || isMaster(email)) return json(res, 400, { code: "cannot_modify_master", message: "cannot_modify_master" });
        state.users.delete(email);
        state.blocked.delete(email);
        for (const set of state.members.values()) set.delete(email);
        for (const [token, owner] of state.sessions.entries()) if (owner === email) state.sessions.delete(token);
        for (const [token, owner] of state.refresh.entries()) if (owner === email) state.refresh.delete(token);
        return json(res, 200, true);
      }

      if (rpc("admin_bind_email")) {
        const owner = requireUser();
        if (!owner) return;
        if (!isMaster(owner)) return json(res, 403, { code: "not_master", message: "not_master" });
        const body = await bodyOf();
        const slug = String(body.p_slug || "");
        const email = String(body.p_email || "").trim().toLowerCase();
        const tenant = state.tenants.get(slug);
        if (!tenant) return json(res, 404, { code: "site_not_found", message: "unknown_site" });
        if (!state.users.has(email)) return json(res, 400, { code: "user_not_found", message: "user_not_found" });
        if (!state.members.has(slug)) state.members.set(slug, new Set());
        state.members.get(slug).add(email);
        return json(res, 200, { slug, email });
      }

      if (rpc("admin_invite")) {
        const owner = requireUser();
        if (!owner) return;
        if (!isMaster(owner)) return json(res, 403, { code: "not_master", message: "not_master" });
        const body = await bodyOf();
        const slug = String(body.p_slug || "");
        if (!state.tenants.has(slug)) return json(res, 404, { code: "site_not_found", message: "unknown_site" });
        const email = String(body.p_email || "").trim().toLowerCase();
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          return json(res, 400, { code: "bad_email", message: "bad_email" });
        }
        const token = crypto.randomBytes(24).toString("base64url");
        state.invites.set(token, { slug, email: email || null, expires_at: Date.now() + 7 * DAY });
        return json(res, 200, token);
      }

      if (rpc("claim_site")) {
        const owner = requireUser();
        if (!owner) return;
        const body = await bodyOf();
        const token = String(body.p_token || "");
        const invite = state.invites.get(token);
        if (!invite) return json(res, 400, { code: "invite_invalid", message: "invite_invalid" });
        if (invite.expires_at < Date.now()) {
          return json(res, 400, { code: "invite_expired", message: "invite_expired" });
        }
        if (invite.email && invite.email !== String(owner).toLowerCase()) {
          return json(res, 400, { code: "invite_invalid", message: "invite_invalid" });
        }
        if (!state.tenants.has(invite.slug)) {
          return json(res, 400, { code: "invite_invalid", message: "invite_invalid" });
        }
        if (!state.members.has(invite.slug)) state.members.set(invite.slug, new Set());
        state.members.get(invite.slug).add(owner);
        state.invites.delete(token);
        return json(res, 200, invite.slug);
      }

      /* ---------- Storage ---------- */
      if (p.startsWith("/storage/v1/object/photos/") && method === "POST") {
        const owner = requireUser();
        if (!owner) return;
        const name = decodeURIComponent(p.slice("/storage/v1/object/photos/".length));
        const buf = await readBody(req);
        state.uploads.set(name, { buffer: buf, type: req.headers["content-type"] || "application/octet-stream" });
        return json(res, 200, { Key: "photos/" + name });
      }

      if (p.startsWith("/storage/v1/object/public/photos/") && method === "GET") {
        const name = decodeURIComponent(p.slice("/storage/v1/object/public/photos/".length));
        const file = state.uploads.get(name);
        if (!file) return json(res, 404, { message: "not_found" });
        res.writeHead(200, { "Content-Type": file.type, "Cache-Control": "no-store" });
        return res.end(file.buffer);
      }

      /* ---------- Статика (как GitHub Pages) ---------- */
      let rel = decodeURIComponent(p);

      if (rel === "/backend-config.js") {
        const text = `window.GARANT_BACKEND = { url: ${JSON.stringify(origin(req))}, anonKey: "mock-anon-key-for-local-checks" };\n`;
        res.writeHead(200, { "Content-Type": MIME[".js"], "Cache-Control": "no-store" });
        return res.end(text);
      }

      if (rel.split("/").includes("..") || rel.startsWith("/data/") || rel.startsWith("/server/") || rel.startsWith("/.git")) {
        return json(res, 404, { message: "not_found" });
      }

      /* /slug/ и /slug — отдаём 404.html: там slug берётся из адреса. */
      const segs = rel.split("/").filter(Boolean);
      if (segs.length && !path.extname(rel)) {
        rel = "/404.html";
      }
      if (rel === "/") rel = segs.length ? "/404.html" : "/index.html";

      const file = path.join(ROOT, rel);
      if (!file.startsWith(ROOT) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
        if (rel !== "/404.html") {
          const fallback = path.join(ROOT, "404.html");
          if (fs.existsSync(fallback)) {
            res.writeHead(404, { "Content-Type": MIME[".html"], "Cache-Control": "no-store" });
            return res.end(fs.readFileSync(fallback));
          }
        }
        return json(res, 404, { message: "not_found" });
      }
      res.writeHead(200, {
        "Content-Type": MIME[path.extname(file)] || "application/octet-stream",
        "Cache-Control": "no-store"
      });
      return res.end(fs.readFileSync(file));
    } catch (err) {
      return json(res, 500, { message: String(err && err.message || err) });
    }
  });

  await new Promise((resolve) => servers.listen(port, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + servers.address().port;

  return {
    base,
    state,
    adminEmail,
    adminPassword,
    async reset(body) {
      await fetch(base + "/__test/reset", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body || {})
      });
    },
    async stop() {
      await new Promise((resolve) => servers.close(resolve));
    }
  };
}

/* Прямой запуск: удобно открыть сайт локально как на Pages. */
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const mock = await startMock({ port: Number(process.env.PORT) || 8799 });
  console.log("Заглушка Supabase: " + mock.base);
  console.log("Сайт:    " + mock.base + "/");
  console.log("Панель:  " + mock.base + "/admin.html");
  console.log("Логин:   " + mock.adminEmail + " / " + mock.adminPassword);
}
