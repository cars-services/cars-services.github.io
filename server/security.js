"use strict";

const crypto = require("node:crypto");
const { promisify } = require("node:util");

const scryptAsync = promisify(crypto.scrypt);
const SCRYPT_N = 32768;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;
const SCRYPT_MAXMEM = 96 * 1024 * 1024;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const PASSWORD_MIN = 8;
const PASSWORD_MAX = 200;

function passwordProblem(password) {
  if (typeof password !== "string" || password.length < PASSWORD_MIN) {
    return `Пароль должен быть не короче ${PASSWORD_MIN} символов.`;
  }
  if (password.length > PASSWORD_MAX) return "Слишком длинный пароль.";
  return null;
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scryptAsync(password, salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: SCRYPT_MAXMEM
  });
  return [
    "scrypt",
    SCRYPT_N,
    SCRYPT_R,
    SCRYPT_P,
    salt.toString("base64url"),
    hash.toString("base64url")
  ].join("$");
}

async function verifyPassword(password, stored) {
  if (typeof password !== "string" || typeof stored !== "string") return false;
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (!Number.isInteger(n) || !Number.isInteger(r) || !Number.isInteger(p)) return false;
  /* Защита от повреждённой/подменённой записи: не даём выставить огромный N. */
  if (n < 16384 || n > 65536 || (n & (n - 1)) !== 0 || r < 1 || r > 16 || p < 1 || p > 4) return false;
  let salt;
  let expected;
  try {
    salt = Buffer.from(parts[4], "base64url");
    expected = Buffer.from(parts[5], "base64url");
  } catch (e) {
    return false;
  }
  if (salt.length < 8 || expected.length < 16) return false;
  let actual;
  try {
    actual = await scryptAsync(password, salt, expected.length, { N: n, r, p, maxmem: SCRYPT_MAXMEM });
  } catch (e) {
    return false;
  }
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function newSessionToken() {
  return crypto.randomBytes(32).toString("base64url");
}

function hashToken(token) {
  return crypto.createHash("sha256").update(String(token)).digest("hex");
}

function clientHash(clientId) {
  return hashToken(clientId);
}

function isValidClientId(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{20,100}$/.test(value);
}

function safeEqualText(a, b) {
  const ha = crypto.createHash("sha256").update(String(a)).digest();
  const hb = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  String(header).split(";").forEach((part) => {
    const i = part.indexOf("=");
    if (i <= 0) return;
    const name = part.slice(0, i).trim();
    let value = part.slice(i + 1).trim();
    try { value = decodeURIComponent(value); } catch (e) { /* keep raw */ }
    out[name] = value;
  });
  return out;
}

function cookieName(secure) {
  return secure ? "__Host-garant_session" : "garant_session";
}

function sessionCookie(token, secure) {
  return `${cookieName(secure)}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}${secure ? "; Secure" : ""}`;
}

function clearSessionCookies(secure) {
  const base = "Path=/; HttpOnly; SameSite=Strict; Max-Age=0";
  return [
    `${cookieName(secure)}=; ${base}${secure ? "; Secure" : ""}`,
    `${cookieName(!secure)}=; ${base}${!secure ? "; Secure" : ""}`
  ];
}

function readSessionToken(req) {
  const cookies = parseCookies(req.headers.cookie);
  return cookies["__Host-garant_session"] || cookies["garant_session"] || "";
}

/* Простой in-memory лимит. Для одного процесса этого достаточно; при
   нескольких инстансах нужен общий store (Redis). */
const buckets = new Map();
const MAX_BUCKETS = 10000;

function hitLimit(key, limit, windowMs) {
  const now = Date.now();
  let bucket = buckets.get(key);
  if (!bucket || bucket.reset <= now) {
    /* Карта не должна расти бесконечно: при наплыве уникальных адресов
       выбрасываем протухшее, а в крайнем случае — самый старый ключ. */
    if (buckets.size >= MAX_BUCKETS && !buckets.has(key)) {
      for (const [k, v] of buckets) {
        if (v.reset <= now) buckets.delete(k);
      }
      if (buckets.size >= MAX_BUCKETS) buckets.delete(buckets.keys().next().value);
    }
    bucket = { count: 0, reset: now + windowMs };
    buckets.set(key, bucket);
  }
  bucket.count += 1;
  if (bucket.count > limit) {
    return { ok: false, retryAfter: Math.max(1, Math.ceil((bucket.reset - now) / 1000)) };
  }
  return { ok: true, retryAfter: 0 };
}

function resetLimit(key) {
  buckets.delete(key);
}

setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of buckets) {
    if (bucket.reset <= now) buckets.delete(key);
  }
}, 10 * 60 * 1000).unref();

module.exports = {
  SESSION_TTL_MS,
  PASSWORD_MIN,
  passwordProblem,
  hashPassword,
  verifyPassword,
  newSessionToken,
  hashToken,
  clientHash,
  isValidClientId,
  safeEqualText,
  parseCookies,
  readSessionToken,
  sessionCookie,
  clearSessionCookies,
  hitLimit,
  resetLimit
};
