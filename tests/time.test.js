"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { addDays, bookingWindow, formatLabel, inBookingWindow, isIsoDate, todayIso } = require("../server/time");

test("isIsoDate принимает только существующие даты", () => {
  assert.equal(isIsoDate("2026-03-15"), true);
  assert.equal(isIsoDate("2024-02-29"), true);
  assert.equal(isIsoDate("2026-02-30"), false);
  assert.equal(isIsoDate("2026-13-01"), false);
  assert.equal(isIsoDate("15.03.2026"), false);
  assert.equal(isIsoDate(""), false);
  assert.equal(isIsoDate(null), false);
});

test("addDays корректно переходит через месяц и год", () => {
  assert.equal(addDays("2026-01-31", 1), "2026-02-01");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2026-03-01", -1), "2026-02-28");
  assert.equal(addDays("2024-03-01", -1), "2024-02-29");
});

test("formatLabel даёт русскую подпись дня", () => {
  assert.equal(formatLabel("2026-12-12"), "сб, 12 дек");
  assert.equal(formatLabel("2027-01-04"), "пн, 4 янв");
});

test("todayIso считает дату в часовом поясе сервиса", () => {
  /* 23:30 UTC 31 декабря — в Москве это уже 1 января. */
  const iso = todayIso(new Date("2026-12-31T23:30:00Z"));
  assert.equal(iso, "2027-01-01");
});

test("bookingWindow — ровно две недели от сегодня", () => {
  const now = new Date("2026-05-10T09:00:00Z");
  const { from, to, days } = bookingWindow(now);
  assert.equal(from, "2026-05-10");
  assert.equal(days, 14);
  assert.equal(to, addDays(from, 13));
});

test("inBookingWindow отсекает прошлое и дальнее будущее", () => {
  const now = new Date("2026-05-10T09:00:00Z");
  assert.equal(inBookingWindow("2026-05-10", now), true);
  assert.equal(inBookingWindow("2026-05-23", now), true);
  assert.equal(inBookingWindow("2026-05-24", now), false);
  assert.equal(inBookingWindow("2026-05-09", now), false);
});
