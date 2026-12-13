"use strict";

/* Даты записей считаются по Москве: сервис работает в этом часовом поясе,
   а клиент может открыть сайт из другого. */
const BOOKING_TZ = process.env.BOOKING_TZ || "Europe/Moscow";
const DAYS_COUNT = 14;

const WEEKDAYS = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
const MONTHS = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];

function todayIso(now) {
  const date = now instanceof Date ? now : new Date();
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: BOOKING_TZ,
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).formatToParts(date);
    const get = (type) => (parts.find((p) => p.type === type) || {}).value;
    const y = get("year");
    const m = get("month");
    const d = get("day");
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch (e) {
    /* fall through */
  }
  return date.toISOString().slice(0, 10);
}

function isIsoDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const y = Number(value.slice(0, 4));
  const m = Number(value.slice(5, 7));
  const d = Number(value.slice(8, 10));
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function addDays(iso, count) {
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7));
  const d = Number(iso.slice(8, 10));
  const dt = new Date(Date.UTC(y, m - 1, d + count));
  return dt.toISOString().slice(0, 10);
}

function formatLabel(iso) {
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7));
  const d = Number(iso.slice(8, 10));
  const dt = new Date(Date.UTC(y, m - 1, d, 12));
  return `${WEEKDAYS[dt.getUTCDay()]}, ${d} ${MONTHS[m - 1]}`;
}

function bookingWindow(now) {
  const from = todayIso(now);
  return { from, to: addDays(from, DAYS_COUNT - 1), days: DAYS_COUNT };
}

function inBookingWindow(iso, now) {
  if (!isIsoDate(iso)) return false;
  const { from, to } = bookingWindow(now);
  return iso >= from && iso <= to;
}

module.exports = {
  BOOKING_TZ,
  DAYS_COUNT,
  todayIso,
  isIsoDate,
  addDays,
  formatLabel,
  bookingWindow,
  inBookingWindow
};
