"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS admin (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  pass_hash TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_expires ON sessions(expires_at);
CREATE TABLE IF NOT EXISTS bookings (
  id TEXT PRIMARY KEY,
  iso TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  phone TEXT NOT NULL,
  reason TEXT NOT NULL,
  client_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS bookings_client ON bookings(client_hash);
`;

function openDb(dataDir) {
  const dir = path.resolve(dataDir);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, "garant.db");
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA synchronous = NORMAL");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("PRAGMA busy_timeout = 5000");
  db.exec(SCHEMA);
  try { fs.chmodSync(file, 0o600); } catch (e) { /* Windows */ }

  const stmt = {
    getSettings: db.prepare("SELECT data, updated_at FROM settings WHERE id = 1"),
    saveSettings: db.prepare(
      "INSERT INTO settings (id, data, updated_at) VALUES (1, ?, ?) " +
      "ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at"
    ),
    getAdmin: db.prepare("SELECT pass_hash, updated_at FROM admin WHERE id = 1"),
    setAdmin: db.prepare(
      "INSERT INTO admin (id, pass_hash, updated_at) VALUES (1, ?, ?) " +
      "ON CONFLICT(id) DO UPDATE SET pass_hash = excluded.pass_hash, updated_at = excluded.updated_at"
    ),
    insertSession: db.prepare("INSERT INTO sessions (token_hash, created_at, expires_at) VALUES (?, ?, ?)"),
    getSession: db.prepare("SELECT token_hash, expires_at FROM sessions WHERE token_hash = ?"),
    deleteSession: db.prepare("DELETE FROM sessions WHERE token_hash = ?"),
    deleteExpiredSessions: db.prepare("DELETE FROM sessions WHERE expires_at <= ?"),
    deleteAllSessions: db.prepare("DELETE FROM sessions"),
    listBookings: db.prepare("SELECT id, iso, label, phone, reason, created_at FROM bookings ORDER BY iso ASC, created_at ASC"),
    listBookingsForClient: db.prepare(
      "SELECT id, iso, label, phone, reason, created_at FROM bookings WHERE client_hash = ? ORDER BY iso ASC, created_at ASC"
    ),
    getBookingByIso: db.prepare("SELECT id, iso, label, phone, reason, created_at FROM bookings WHERE iso = ?"),
    insertBooking: db.prepare(
      "INSERT INTO bookings (id, iso, label, phone, reason, client_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ),
    deleteBooking: db.prepare("DELETE FROM bookings WHERE id = ?"),
    deleteBookingForClient: db.prepare("DELETE FROM bookings WHERE id = ? AND client_hash = ?"),
    takenDates: db.prepare("SELECT iso FROM bookings WHERE iso BETWEEN ? AND ? ORDER BY iso ASC")
  };

  function getSettings() {
    const row = stmt.getSettings.get();
    if (!row) return null;
    try { return JSON.parse(row.data); } catch (e) { return null; }
  }

  function saveSettings(settings) {
    stmt.saveSettings.run(JSON.stringify(settings), new Date().toISOString());
    return settings;
  }

  function getAdmin() {
    return stmt.getAdmin.get() || null;
  }

  function setAdminHash(hash) {
    stmt.setAdmin.run(hash, new Date().toISOString());
  }

  function createSession(tokenHash, ttlMs) {
    const now = Date.now();
    stmt.insertSession.run(tokenHash, now, now + ttlMs);
  }

  function getSession(tokenHash) {
    return stmt.getSession.get(tokenHash) || null;
  }

  function deleteSession(tokenHash) {
    stmt.deleteSession.run(tokenHash);
  }

  function deleteExpiredSessions() {
    stmt.deleteExpiredSessions.run(Date.now());
  }

  function deleteAllSessions() {
    stmt.deleteAllSessions.run();
  }

  function listBookings() {
    return stmt.listBookings.all();
  }

  function listBookingsForClient(clientHash) {
    return stmt.listBookingsForClient.all(clientHash);
  }

  function getBookingByIso(iso) {
    return stmt.getBookingByIso.get(iso) || null;
  }

  function insertBooking(booking) {
    stmt.insertBooking.run(
      booking.id,
      booking.iso,
      booking.label,
      booking.phone,
      booking.reason,
      booking.clientHash,
      booking.createdAt
    );
    return { id: booking.id, iso: booking.iso, label: booking.label, phone: booking.phone, reason: booking.reason, createdAt: booking.createdAt };
  }

  function deleteBooking(id) {
    return stmt.deleteBooking.run(id).changes;
  }

  function deleteBookingForClient(id, clientHash) {
    return stmt.deleteBookingForClient.run(id, clientHash).changes;
  }

  function takenDates(from, to) {
    return stmt.takenDates.all(from, to).map((row) => row.iso);
  }

  function close() {
    try { db.close(); } catch (e) { /* already closed */ }
  }

  return {
    file,
    getSettings,
    saveSettings,
    getAdmin,
    setAdminHash,
    createSession,
    getSession,
    deleteSession,
    deleteExpiredSessions,
    deleteAllSessions,
    listBookings,
    listBookingsForClient,
    getBookingByIso,
    insertBooking,
    deleteBooking,
    deleteBookingForClient,
    takenDates,
    close
  };
}

module.exports = { openDb };
