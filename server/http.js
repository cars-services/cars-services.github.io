"use strict";

function httpError(status, code, message) {
  const err = new Error(message || code || "error");
  err.status = status;
  err.code = code || "error";
  return err;
}

function jsonContent(req) {
  return /^application\/json\b/i.test(String(req.headers["content-type"] || ""));
}

function sendJson(res, status, payload, extraHeaders) {
  if (res.writableEnded) return;
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Content-Length", Buffer.byteLength(body));
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (extraHeaders) {
    for (const [key, value] of Object.entries(extraHeaders)) res.setHeader(key, value);
  }
  res.end(body);
}

function readJson(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let done = false;
    const chunks = [];
    const fail = (err) => {
      if (done) return;
      done = true;
      req.removeListener("data", onData);
      req.removeListener("end", onEnd);
      /* Тело больше не нужно: дочитываем вхолостую, чтобы не держать
         соединение и не копить буфер. */
      req.resume();
      reject(err);
    };
    const onData = (chunk) => {
      if (done) return;
      size += chunk.length;
      if (size > limit) {
        fail(httpError(413, "too_large", "Слишком большой запрос."));
        return;
      }
      chunks.push(chunk);
    };
    const onEnd = () => {
      if (done) return;
      done = true;
      const raw = Buffer.concat(chunks).toString("utf8");
      if (!raw) return resolve({});
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          return reject(httpError(400, "bad_json", "Ожидается объект JSON."));
        }
        resolve(parsed);
      } catch (e) {
        reject(httpError(400, "bad_json", "Некорректный JSON."));
      }
    };
    req.on("data", onData);
    req.on("end", onEnd);
    req.on("error", () => fail(httpError(400, "bad_request", "Не удалось прочитать запрос.")));
  });
}

function clientIp(req, trustProxy) {
  if (trustProxy) {
    const forwarded = req.headers["x-forwarded-for"];
    if (forwarded) {
      /* Берём последний адрес: его добавил наш прокси. Первый клиент
         подставляет сам, и по нему легко обойти лимит входа. */
      const parts = String(forwarded).split(",").map((s) => s.trim()).filter(Boolean);
      if (parts.length) return parts[parts.length - 1].slice(0, 64);
    }
  }
  return String(req.socket.remoteAddress || "").replace(/^::ffff:/, "");
}

function isSecure(req, trustProxy) {
  if (req.socket.encrypted) return true;
  if (!trustProxy) return false;
  return String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim() === "https";
}

function sameOrigin(req, trustProxy) {
  const origin = req.headers.origin;
  if (origin) {
    let parsed;
    try { parsed = new URL(origin); } catch (e) { return false; }
    const host = (trustProxy && req.headers["x-forwarded-host"]
      ? String(req.headers["x-forwarded-host"]).split(",")[0].trim()
      : req.headers.host);
    if (!host || parsed.host !== host) return false;
  }
  const site = req.headers["sec-fetch-site"];
  if (site && site !== "same-origin" && site !== "none") return false;
  return true;
}

function applySecurityHeaders(res, secure) {
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src https://fonts.gstatic.com",
    "img-src 'self' data: https:",
    /* Supabase: страницы берут данные напрямую из облака и в self-hosted режиме. */
    "connect-src 'self' https://*.supabase.co",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'"
  ].join("; ");
  res.setHeader("Content-Security-Policy", csp);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  if (secure) {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
}

module.exports = {
  httpError,
  jsonContent,
  sendJson,
  readJson,
  clientIp,
  isSecure,
  sameOrigin,
  applySecurityHeaders
};
