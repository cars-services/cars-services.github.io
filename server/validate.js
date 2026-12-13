"use strict";

const { DEFAULTS } = require("./defaults");
const { isIsoDate } = require("./time");

const LIMITS = {
  name: 60,
  tagline: 140,
  address: 200,
  hours: 120,
  phone: 40,
  uri: 500,
  serviceName: 60,
  serviceDesc: 200,
  servicePrice: 40,
  servicePhoto: 300,
  reason: 120,
  serviceCount: 24
};

function bad(message) {
  const err = new Error(message);
  err.status = 400;
  err.code = "invalid_input";
  return err;
}

function cleanText(value, max) {
  if (value === null || value === undefined) return "";
  const text = String(value)
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text.slice(0, max);
}

function normalizePhone(value) {
  let digits = String(value || "").replace(/\D/g, "");
  if (!digits) return null;
  if (digits.length && digits[0] === "8") digits = "7" + digits.slice(1);
  if (digits.length && digits[0] !== "7") digits = "7" + digits;
  if (digits.length !== 11) return null;
  return "+7 (" + digits.slice(1, 4) + ") " + digits.slice(4, 7) + "-" + digits.slice(7, 9) + "-" + digits.slice(9, 11);
}

function isSafeHttpUrl(value) {
  if (!value || typeof value !== "string" || value.length > LIMITS.uri) return false;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch (e) {
    return false;
  }
}

function isSafeImage(value) {
  if (!value) return false;
  if (typeof value !== "string" || value.length > LIMITS.servicePhoto) return false;
  if (/[\s"'<>\\]/.test(value) || value.indexOf("..") !== -1) return false;
  if (/^\/uploads\/[A-Za-z0-9-]+\.(?:jpg|png|webp)$/.test(value)) return true;
  if (/^assets\/[\w./-]+$/.test(value)) return true;
  if (isSafeHttpUrl(value)) return true;
  return false;
}

function validateSettings(input) {
  const src = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const out = JSON.parse(JSON.stringify(DEFAULTS));

  const requiredText = (key, max) => {
    const value = cleanText(src[key] !== undefined ? src[key] : out[key], max);
    if (!value) throw bad(`Поле «${key}» не может быть пустым.`);
    return value;
  };

  out.name = requiredText("name", LIMITS.name);
  out.tagline = requiredText("tagline", LIMITS.tagline);
  out.address = requiredText("address", LIMITS.address);
  out.hours = requiredText("hours", LIMITS.hours);

  const phone = normalizePhone(cleanText(src.phone !== undefined ? src.phone : out.phone, LIMITS.phone));
  if (!phone) throw bad("Укажите корректный телефон.");
  out.phone = phone;

  ["telegram", "gis"].forEach((key) => {
    const value = cleanText(src[key] !== undefined ? src[key] : out[key], LIMITS.uri);
    if (!value) { out[key] = ""; return; }
    if (!isSafeHttpUrl(value)) throw bad(`Проверьте ссылку «${key}».`);
    out[key] = value;
  });

  const accent = cleanText(src.accent !== undefined ? src.accent : out.accent, 9);
  if (!/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(accent)) {
    throw bad("Недопустимый цвет акцента.");
  }
  out.accent = accent;

  const hero = cleanText(src.hero !== undefined ? src.hero : out.hero, LIMITS.servicePhoto);
  if (!isSafeImage(hero)) throw bad("Недопустимый адрес фото hero.");
  out.hero = hero;

  if (src.services !== undefined && !Array.isArray(src.services)) throw bad("Услуги должны быть массивом.");
  const services = Array.isArray(src.services) ? src.services : out.services;
  if (services.length > LIMITS.serviceCount) throw bad("Слишком много услуг.");
  const usedIds = new Set();
  out.services = services.map((service, index) => {
    if (!service || typeof service !== "object") throw bad(`Услуга ${index + 1}: некорректные данные.`);
    const name = cleanText(service.name, LIMITS.serviceName);
    if (!name) throw bad(`У услуги ${index + 1} нет названия.`);
    let id = cleanText(service.id, 40) || `s${index + 1}`;
    if (usedIds.has(id)) id = `s${index + 1}-${Date.now().toString(36)}`;
    usedIds.add(id);
    const price = cleanText(service.price, LIMITS.servicePrice);
    if (!price) throw bad(`У услуги ${index + 1} нет цены.`);
    const photo = cleanText(service.photo, LIMITS.servicePhoto);
    if (photo && !isSafeImage(photo)) throw bad(`У услуги ${index + 1} недопустимый адрес фото.`);
    return {
      id,
      name,
      desc: cleanText(service.desc, LIMITS.serviceDesc),
      price,
      photo
    };
  });

  return out;
}

function validateBookingInput(input) {
  const src = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const iso = cleanText(src.iso, 10);
  if (!isIsoDate(iso)) throw bad("Некорректная дата.");
  const phone = normalizePhone(src.phone);
  if (!phone) throw bad("Укажите корректный телефон.");
  const reason = cleanText(src.reason, LIMITS.reason);
  if (!reason) throw bad("Выберите услугу.");
  return { iso, phone, reason };
}

function validateUploadDataUrl(value) {
  if (typeof value !== "string" || value.length > 3.2 * 1024 * 1024) {
    throw bad("Файл слишком большой.");
  }
  const match = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=\s]+)$/.exec(value);
  if (!match) throw bad("Поддерживаются только JPG, PNG и WebP.");
  const mime = match[1] === "jpeg" ? "image/jpeg" : `image/${match[1]}`;
  const ext = match[1] === "jpeg" ? "jpg" : match[1];
  const raw = match[2].replace(/\s+/g, "");
  let buffer;
  try { buffer = Buffer.from(raw, "base64"); } catch (e) { throw bad("Не удалось прочитать файл."); }
  if (!buffer.length || buffer.length > 2 * 1024 * 1024) throw bad("Файл больше 2 MB.");
  const ok =
    (mime === "image/jpeg" && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) ||
    (mime === "image/png" && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) ||
    (mime === "image/webp" && buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP");
  if (!ok) throw bad("Содержимое файла не похоже на изображение.");
  return { buffer, mime, ext };
}

module.exports = {
  LIMITS,
  cleanText,
  normalizePhone,
  isSafeHttpUrl,
  isSafeImage,
  validateSettings,
  validateBookingInput,
  validateUploadDataUrl
};
