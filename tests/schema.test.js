"use strict";

/* Схема применяется одним файлом целиком, поэтому порядок операторов важен:
   drop/grant после create не должны ссылаться на уже удалённую сигнатуру.
   Именно на этом сломался первый запуск: drop function cancel_booking(uuid, text)
   стоял ниже create с той же сигнатурой и сносил созданную функцию. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const sql = fs.readFileSync(path.join(__dirname, "..", "supabase", "schema.sql"), "utf8");

function argsOf(text) {
  return text
    .split(",")
    .map((arg) =>
      arg
        .replace(/default\s+[\s\S]*$/i, "")
        .trim()
        .split(/\s+/)
        .pop()
        .toLowerCase()
    )
    .filter(Boolean)
    .join(",");
}

function signatures(kind) {
  const re = new RegExp(
    kind + "\\s+(?:or\\s+replace\\s+)?function\\s+(?:if\\s+exists\\s+)?public\\.(\\w+)\\s*\\(([^)]*)\\)",
    "gi"
  );
  const out = [];
  let m;
  while ((m = re.exec(sql))) {
    out.push({ name: m[1].toLowerCase(), args: argsOf(m[2]), at: m.index });
  }
  return out;
}

function key(sig) {
  return sig.name + "(" + sig.args + ")";
}

const created = signatures("create");
const dropped = signatures("drop");
const referenced = signatures("revoke all on").concat(signatures("grant execute on"));

test("схема выдаёт права только на созданные функции", () => {
  const have = new Set(created.map(key));
  assert.ok(referenced.length > 0, "в схеме нет grant/revoke на функции");
  for (const ref of referenced) {
    assert.ok(have.has(key(ref)), "права на " + key(ref) + " без create");
  }
});

test("drop не сносит функцию, созданную выше в том же файле", () => {
  for (const drop of dropped) {
    const same = created.filter((c) => key(c) === key(drop));
    if (!same.length) continue;
    const lastCreate = Math.max.apply(null, same.map((c) => c.at));
    assert.ok(
      drop.at < lastCreate,
      "drop " + key(drop) + " идёт после create — функция исчезнет до grant"
    );
  }
});
