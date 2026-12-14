"use strict";

const fs = require("node:fs");
const path = require("node:path");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".woff2": "font/woff2"
};

const DENY_PREFIXES = [
  "/data",
  "/server",
  "/supabase",
  "/tests",
  "/tools",
  "/shots",
  "/node_modules",
  "/.git",
  "/.env",
  "/package",
  "/docker",
  "/readme"
];

function notFound(res) {
  if (res.writableEnded) return;
  res.statusCode = 404;
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end("Not found");
}

function isDenied(pathname) {
  const lower = pathname.toLowerCase();
  return DENY_PREFIXES.some((prefix) => lower === prefix || lower.startsWith(prefix + "/") || lower.startsWith(prefix + "."));
}

function etagFor(stat) {
  return `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
}

function sendFile(req, res, file, cacheControl) {
  let stat;
  try { stat = fs.statSync(file); } catch (e) { return notFound(res); }
  if (!stat.isFile()) return notFound(res);

  const ext = path.extname(file).toLowerCase();
  const etag = etagFor(stat);
  res.setHeader("Content-Type", MIME[ext] || "application/octet-stream");
  res.setHeader("Cache-Control", cacheControl);
  res.setHeader("ETag", etag);
  res.setHeader("Last-Modified", stat.mtime.toUTCString());
  if (ext === ".html" && path.basename(file) === "admin.html") {
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
  }
  if (req.headers["if-none-match"] === etag) {
    res.statusCode = 304;
    res.end();
    return;
  }

  res.statusCode = 200;
  res.setHeader("Content-Length", stat.size);
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  const stream = fs.createReadStream(file);
  stream.on("error", () => { try { res.destroy(); } catch (e) { /* noop */ } });
  stream.pipe(res);
}

function serveStatic(req, res, root, pathname) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.statusCode = 405;
    res.setHeader("Allow", "GET, HEAD");
    res.end("Method not allowed");
    return;
  }

  if (pathname === "/") pathname = "/index.html";
  if (pathname.includes("/.") || pathname === "/." || pathname.includes("\0") || pathname.includes("\\")) {
    return notFound(res);
  }
  if (isDenied(pathname)) return notFound(res);

  let decoded;
  try { decoded = decodeURIComponent(pathname); } catch (e) { return notFound(res); }
  if (decoded.includes("..") || decoded.includes("\0") || decoded.includes("\\")) return notFound(res);
  if (isDenied(decoded)) return notFound(res);

  const rootReal = fs.realpathSync(root);
  const resolved = path.resolve(rootReal, "." + decoded);
  if (resolved !== rootReal && !resolved.startsWith(rootReal + path.sep)) return notFound(res);

  let real;
  try { real = fs.realpathSync(resolved); } catch (e) { return notFound(res); }
  if (real !== rootReal && !real.startsWith(rootReal + path.sep)) return notFound(res);

  const ext = path.extname(real).toLowerCase();
  const cache = (ext === ".html" || ext === ".js" || ext === ".css" || ext === ".webmanifest")
    ? "no-cache"
    : "public, max-age=86400";
  sendFile(req, res, real, cache);
}

function serveUpload(req, res, dataDir, pathname) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.statusCode = 405;
    res.setHeader("Allow", "GET, HEAD");
    res.end("Method not allowed");
    return;
  }
  const match = /^\/uploads\/([A-Za-z0-9-]+\.(?:jpg|png|webp))$/.exec(pathname);
  if (!match) return notFound(res);
  const dir = path.join(path.resolve(dataDir), "uploads");
  const file = path.join(dir, match[1]);
  /* Файл пришёл от пользователя: запрещаем ему что-либо исполнять. */
  res.setHeader("Content-Security-Policy", "default-src 'none'; img-src 'self'; sandbox");
  res.setHeader("X-Content-Type-Options", "nosniff");
  sendFile(req, res, file, "public, max-age=31536000, immutable");
}

module.exports = { serveStatic, serveUpload };
