/* Собирает 404.html из index.html.

   GitHub Pages отдаёт 404.html на любой неизвестный путь — включая
   /go-serves/. Это и есть роутер клиентских сайтов: страница та же,
   а slug берётся из адреса уже в браузере.
   Запуск: npm run build:404 (после правок index.html). */
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = await readFile(join(root, "index.html"), "utf8");
const eol = src.includes("\r\n") ? "\r\n" : "\n";

const banner = [
  "  <!-- Сгенерировано из index.html: npm run build:404. Не редактировать вручную. -->",
  '  <base href="/">'
].join(eol) + eol;

let out = src.replace(/<title>[^<]*<\/title>/, "<title>Сайт автосервиса</title>");
out = out.replace("<head>" + eol, "<head>" + eol + banner);
out = out.replace(
  /<meta name="description"[^>]*>/,
  '<meta name="description" content="Запись на ремонт: выберите день, оставьте телефон, мы перезвоним.">'
);

if (out === src) {
  throw new Error("index.html не изменился: не найден <head> — проверьте разметку");
}

await writeFile(join(root, "404.html"), out, "utf8");
console.log("404.html собран из index.html");
