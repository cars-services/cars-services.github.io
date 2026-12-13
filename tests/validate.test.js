"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  cleanText,
  normalizePhone,
  isSafeHttpUrl,
  isSafeImage,
  validateBookingInput,
  validateSettings,
  validateUploadDataUrl
} = require("../server/validate");

test("normalizePhone приводит номер к единому виду", () => {
  assert.equal(normalizePhone("8 900 111-22-33"), "+7 (900) 111-22-33");
  assert.equal(normalizePhone("+7 (900) 111-22-33"), "+7 (900) 111-22-33");
  assert.equal(normalizePhone("9001112233"), "+7 (900) 111-22-33");
  assert.equal(normalizePhone("+7 900 111-22-3"), null);
  assert.equal(normalizePhone("нет цифр"), null);
});

test("cleanText убирает управляющие символы и лишние пробелы", () => {
  assert.equal(cleanText("  Гарант \n авто  ", 60), "Гарант авто");
  assert.equal(cleanText("a\u0000b", 60), "a b");
  assert.equal(cleanText("x".repeat(200), 10).length, 10);
});

test("isSafeHttpUrl пропускает только http(s)", () => {
  assert.equal(isSafeHttpUrl("https://t.me/x"), true);
  assert.equal(isSafeHttpUrl("http://example.com"), true);
  assert.equal(isSafeHttpUrl("javascript:alert(1)"), false);
  assert.equal(isSafeHttpUrl("data:text/html,x"), false);
  assert.equal(isSafeHttpUrl("не ссылка"), false);
});

test("isSafeImage блокирует внедрение и обход путей", () => {
  assert.equal(isSafeImage("assets/photos/hero-workshop.jpg"), true);
  assert.equal(isSafeImage("/uploads/2f1a-3b.png"), true);
  assert.equal(isSafeImage("https://cdn.example.com/a.jpg"), true);
  assert.equal(isSafeImage("javascript:alert(1)"), false);
  assert.equal(isSafeImage("/uploads/../server.js"), false);
  assert.equal(isSafeImage("assets/\"onerror=x.jpg"), false);
});

test("validateBookingInput требует дату, телефон и услугу", () => {
  const ok = validateBookingInput({ iso: "2026-05-10", phone: "8 900 111-22-33", reason: "Диагностика" });
  assert.equal(ok.iso, "2026-05-10");
  assert.equal(ok.phone, "+7 (900) 111-22-33");
  assert.equal(ok.reason, "Диагностика");

  assert.throws(() => validateBookingInput({ iso: "10.05.2026", phone: "89001112233", reason: "x" }), /дат/i);
  assert.throws(() => validateBookingInput({ iso: "2026-05-10", phone: "123", reason: "x" }), /телефон/i);
  assert.throws(() => validateBookingInput({ iso: "2026-05-10", phone: "89001112233", reason: "" }), /услуг/i);
});

test("validateSettings не пропускает пустые обязательные поля", () => {
  assert.throws(() => validateSettings({ name: "", phone: "+7 (900) 111-22-33", address: "a", hours: "b" }), /name/i);
  assert.throws(() => validateSettings({ name: "A", phone: "1", address: "a", hours: "b" }), /телефон/i);
  assert.throws(() => validateSettings({ name: "A", phone: "+7 (900) 111-22-33", address: "", hours: "b" }), /address/i);
});

test("validateSettings нормализует текст и телефон", () => {
  const result = validateSettings({
    name: "  Гарант  авто ",
    tagline: "Ремонт",
    phone: "8 495 857 01 21",
    address: "Москва",
    hours: "9:00–20:00",
    telegram: "https://t.me/+79686073131",
    gis: "",
    accent: "#FF5A1F",
    hero: "assets/photos/hero-workshop.jpg",
    services: [{ name: " Услуга ", desc: "", price: "от 1 ₽", photo: "/uploads/2f1a-3b.png" }]
  });
  assert.equal(result.name, "Гарант авто");
  assert.equal(result.phone, "+7 (495) 857-01-21");
  assert.equal(result.gis, "");
  assert.equal(result.accent, "#FF5A1F");
  assert.equal(result.services[0].name, "Услуга");
  assert.equal(result.services[0].photo, "/uploads/2f1a-3b.png");
});

test("validateSettings отклоняет опасные значения, а не сохраняет их", () => {
  const base = {
    name: "Гарант авто",
    tagline: "Ремонт",
    phone: "+7 (495) 857-01-21",
    address: "Москва",
    hours: "9:00–20:00",
    accent: "#ff5a1f",
    hero: "assets/photos/hero-workshop.jpg",
    services: []
  };

  assert.throws(() => validateSettings({ ...base, telegram: "javascript:alert(1)" }), /ссылк/i);
  assert.throws(() => validateSettings({ ...base, hero: "javascript:alert(1)" }), /фото/i);
  assert.throws(() => validateSettings({ ...base, hero: "/uploads/../server.js" }), /фото/i);
  assert.throws(() => validateSettings({ ...base, accent: "красный" }), /цвет/i);
  assert.throws(() => validateSettings({ ...base, services: [{ name: "A", price: "1", photo: "javascript:x" }] }), /фото/i);
  assert.throws(() => validateSettings({ ...base, services: [{ name: "A", price: "" }] }), /цен/i);
  assert.throws(() => validateSettings({ ...base, services: "нет" }), /массив/i);
});

test("validateUploadDataUrl принимает png и отклоняет svg", () => {
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==";
  const file = validateUploadDataUrl(png);
  assert.equal(file.ext, "png");
  assert.ok(file.buffer.length > 0);

  assert.throws(() => validateUploadDataUrl("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="), /JPG|PNG|WebP/i);
  assert.throws(() => validateUploadDataUrl("не картинка"), /JPG|PNG|WebP/i);
});
