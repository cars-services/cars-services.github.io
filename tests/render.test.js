"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");

/* Один HTML обслуживает все сайты: статичная разметка не должна
   называть чужой бренд и не должна показываться до данных сайта. */
const read = (name) => readFileSync(require("node:path").join(__dirname, "..", name), "utf8");

test("шаблон не называет бренд в заголовке и описании", () => {
  for (const page of ["index.html", "404.html"]) {
    const html = read(page);
    const title = html.match(/<title>([^<]*)<\/title>/)[1];
    assert.doesNotMatch(title, /Гарант/i, page + ": заголовок");
    const desc = html.match(/<meta name="description" content="([^"]*)"/)[1];
    assert.doesNotMatch(desc, /Гарант|Адмирала Корнилова/i, page + ": описание");
    assert.doesNotMatch(html, /apple-mobile-web-app-title" content="Гарант/i, page);
  }
});

test("до данных сайта страница скрыта, через 3 секунды показывается", () => {
  const css = read("styles.css");
  assert.match(css, /html:not\(\[data-config="ready"\]\) body > :not\(script\):not\(#stub-page\)/);
  assert.match(css, /visibility:\s*hidden/);
  assert.match(css, /@keyframes boot-reveal/);
  assert.match(css, /boot-reveal 0s linear 3s forwards/);
});

test("заголовок вкладки ставится только после ответа базы", () => {
  const app = read("app.js");
  assert.match(app, /let loaded = false|var loaded = false/);
  assert.match(app, /loaded = true;\s*\n\s*applySettings/);
  assert.equal((app.match(/if \(loaded\) document\.title/g) || []).length, 2);
});

test("критический стиль вшит в HTML и не зависит от кэша styles.css", () => {
  for (const page of ["index.html", "404.html"]) {
    const html = read(page);
    assert.match(html, /<style>[\s\S]*html:not\(\[data-config="ready"\]\) body > :not\(script\):not\(#stub-page\)[\s\S]*<\/style>/, page);
  }
});

test("стили и скрипты запрошены с версией — старый кэш их не подменит", () => {
  const html = read("404.html");
  assert.match(html, /\/styles\.css\?v=\d+/);
  assert.match(html, /\/backend-config\.js\?v=\d+/);
  assert.match(html, /\/backend\.js\?v=\d+/);
  assert.match(html, /\/app\.js\?v=\d+/);
});

test("в шаблоне нет данных ни одного сайта", () => {
  for (const page of ["index.html", "404.html"]) {
    const html = read(page);
    assert.doesNotMatch(html, /Гарант|857-01-21|Адмирала Корнилова|2gis\.com\/firm/, page);
    assert.doesNotMatch(html, /<option>Компьютерная диагностика/, page + ": услуги в форме");
  }
});

test("умолчания в скрипте пустые — сайт рисуется только из данных", () => {
  const app = read("app.js");
  assert.match(app, /name: "Автосервис"/);
  assert.match(app, /phone: ""/);
  assert.match(app, /services: \[\]/);
  assert.doesNotMatch(app, /Гарант|857-01-21|Адмирала Корнилова/);
});

test("подвал прижат к низу, карточки «черновик» больше нет", () => {
  const css = read("styles.css");
  assert.match(css, /\.app \{[^}]*display: flex;/);
  assert.match(css, /\.app \{[^}]*min-height: 100dvh;/);
  assert.match(css, /\.app-main \{[^}]*flex: 1 0 auto;/);
  const html = read("index.html");
  assert.doesNotMatch(html, /site-unavailable|готовится к запуску/);
  assert.match(read("app.js"), /showPlainStub\(\);/);
});


test("иконка вкладки перекрашивается в цвет акцента сайта", () => {
  const theme = read("theme.js");
  assert.match(theme, /function favicon\(color\)/);
  assert.match(theme, /link\[rel~="icon"\]/);
  assert.match(theme, /data:image\/svg\+xml,/);
  assert.match(theme, /fill="' \+ color \+ '"/);
  assert.match(theme, /#\[0-9a-fA-F\]\{3,8\}/);

  /* Публичная страница и панель берут цвет из настроек сайта. */
  assert.match(read("app.js"), /GarantTheme\.favicon\(color\)/);
  /* Панель перекрашивает иконку через общий applyAccent. */
  assert.match(read("admin.js"), /if \(window\.GarantTheme\) GarantTheme\.favicon\(value\)/);

  /* Статичный файл — запасной и совпадает с акцентом по умолчанию. */
  const icon = read("favicon.svg");
  assert.match(icon, /fill="#ff5a1f"/);
  assert.doesNotMatch(icon, /#ff4d00/);

  for (const page of ["index.html", "404.html"]) {
    assert.match(read(page), /rel="icon" href="\/favicon\.svg"/, page);
    assert.match(read(page), /<script src="\/theme\.js\?v=\d+"/, page);
  }
  assert.match(read("admin.html"), /<script src="theme\.js\?v=\d+"><\/script>/);
  assert.match(read("sw.js"), /"\/theme\.js"/);

  /* Манифест установки создаётся для конкретного сайта: иначе с /slug/
     установленное приложение открывало корень домена с заглушкой. */
  assert.match(theme, /function manifest\(opts\)/);
  assert.match(theme, /start_url: root \+ "#zapis"/);
  assert.match(theme, /scope: root/);
  assert.match(theme, /icons\.push\(\{ src: png192/);
  assert.match(read("app.js"), /GarantTheme\.manifest\(\{ slug: SITE_SLUG/);
  for (const page of ["index.html", "404.html"]) {
    assert.doesNotMatch(read(page), /rel="manifest" href="\/manifest\.webmanifest"/, page);
    assert.match(read(page), /manifest-src 'self' blob: data:/, page);
  }
});


test("фото из настроек открываются от корня домена, а не от /<slug>/", () => {
  const app = read("app.js");
  assert.match(app, /function imageHref\(v\)/);
  assert.match(app, /s\.indexOf\("assets\/"\) === 0 \? "\/" \+ s : s/);
  assert.match(app, /heroImg\.src = imageHref\(hero\)/);
  assert.match(app, /img\.src = imageHref\(photo\)/);

  const admin = read("admin.js");
  assert.match(admin, /function imageHref\(v\)/);
  assert.equal((admin.match(/img\.src = imageHref\(src\)/g) || []).length, 2);
});


test("админка не подменяет запрошенный сайт первым доступным", () => {
  const admin = read("admin.js");
  assert.doesNotMatch(admin, /findSite\(wanted\)\s*\|\|\s*sitesList\[0\]/);
  assert.match(admin, /if \(hasRequestedSite\)/);
  assert.match(admin, /Нет доступа к сайту/);
  assert.match(admin, /Выберите сайт, которым хотите управлять/);
  assert.match(admin, /siteSelectionSeq/);
  assert.match(admin, /selectionSeq !== siteSelectionSeq/);
  const html = read("admin.html");
  assert.match(html, /id="site-selection-message"/);
});

test("токен из письма подтверждения забирается на любой странице", () => {
  const backend = read("backend.js");
  /* Один обработчик на всех: адрес возврата задаёт Supabase (Site URL),
     поэтому страницу заранее знать нельзя. */
  assert.match(backend, /function adoptFromUrl\(\)/);
  assert.match(backend, /adoptFromUrl: adoptFromUrl/);
  assert.match(backend, /history\.replaceState\(null, "", location\.pathname \+ location\.search\)/);

  assert.match(read("app.js"), /Backend\.auth\.adoptFromUrl\(\)/);
  assert.match(read("admin.js"), /Backend\.auth\.adoptFromUrl\(\)/);
  assert.match(read("claim.js"), /Backend\.auth\.adoptFromUrl\(\)/);

  /* После подтверждения почты на сайте человека ведут к приглашению. */
  assert.match(read("app.js"), /if \(adopted\) \{\s*location\.replace\("\/claim\.html"\)/);
});

test("приглашение переживает переход по письму", () => {
  const claim = read("claim.js");
  assert.match(claim, /var INVITE_KEY = "garant:invite"/);
  assert.match(claim, /rememberInvite\(token\)/);
  assert.match(claim, /storedInvite\(\)/);
  assert.match(claim, /token = new URLSearchParams\(location\.search\)\.get\("t"\) \|\| storedInvite\(\)/);
  /* Принятое приглашение больше не висит в браузере. */
  assert.match(claim, /function done\(slug\) \{\s*rememberInvite\(""\)/);

  /* Вошедшему без токена — путь в панель, а не «ссылка недействительна». */
  assert.match(read("claim.html"), /id="claim-welcome"/);
  assert.match(claim, /if \(authed\) \{ show\("claim-welcome"\); return; \}/);
});

test("панель красится в цвет акцента выбранного сайта", () => {
  const admin = read("admin.js");
  assert.match(admin, /function applyAccent\(color\)/);
  assert.match(admin, /root\.setProperty\("--accent", value\)/);
  assert.match(admin, /root\.setProperty\("--accent-hover", lighten\(value, 0\.15\)\)/);
  assert.match(admin, /renderDesignForm[\s\S]*?applyAccent\(state\.accent \|\| DEFAULTS\.accent\)/);
  /* Выбор цвета сразу виден, без сохранения. */
  assert.match(admin, /f-accent"\)\.addEventListener\("input", function \(\) \{\s*applyAccent\(this\.value\)/);
  /* При переключении сайта — акцент из списка, без мигания чужим цветом. */
  assert.match(admin, /applyAccent\(\(site\.data && site\.data\.accent\) \|\| DEFAULTS\.accent\)/);
  /* Без выбранного сайта — исходный оранжевый. */
  assert.match(admin, /applyAccent\(DEFAULTS\.accent\)/);

  const css = read("admin.css");
  assert.match(css, /--accent-soft: rgba\(255, 90, 31, 0\.22\)/);
  assert.match(css, /\.input:focus \{[^}]*box-shadow: 0 0 0 3px var\(--accent-soft\)/);
});

test("форма записи: поле «Другое» появляется по выбору услуги", () => {
  for (const page of ["index.html", "404.html"]) {
    const html = read(page);
    assert.match(html, /id="reason-other-field" hidden/);
    assert.match(html, /id="reason-other" type="text" maxlength="110"/);
    assert.match(html, /Уточните услугу/);
    assert.match(html, /Записаться в <span class="t-accent">сервис<\/span>/);
    assert.doesNotMatch(html, /Запишитесь на <span class="t-accent">ремонт/);
    assert.match(html, /<h2 id="booking-title">Запись в сервис<\/h2>/);
    assert.doesNotMatch(html, /Запись на ремонт<\/h2>/);
  }

  const app = read("app.js");
  assert.match(app, /function otherReasonSelected\(\)/);
  assert.match(app, /function syncReasonOther\(\)/);
  assert.match(app, /reasonOtherField\.hidden = !otherReasonSelected\(\)/);
  assert.match(app, /otherText\.length < 3/);
  assert.match(app, /"Другое: " \+ otherText\)\.slice\(0, 120\)/);
});

test("восстановление пароля: письмо и установка нового без старого", () => {
  const adminHtml = read("admin.html");
  assert.match(adminHtml, /id="forgot-form"/);
  assert.match(adminHtml, /id="reset-form"/);
  assert.match(adminHtml, /Забыли пароль\?/);

  const admin = read("admin.js");
  assert.match(admin, /requestPasswordReset\(email, location\.origin \+ "\/admin\.html"\)/);
  assert.match(admin, /Backend\.auth\.setPassword\(pass\)/);
  assert.match(admin, /type"\) === "recovery"/);

  const backend = read("backend.js");
  assert.match(backend, /function requestPasswordReset\(email, redirectTo\)/);
  assert.match(backend, /"\/auth\/v1\/recover"/);
  assert.match(backend, /function setPassword\(next\)/);
  assert.match(backend, /requestPasswordReset: requestPasswordReset/);
});

test("админка — устанавливаемое PWA со своим манифестом", () => {
  const html = read("admin.html");
  assert.match(html, /rel="manifest" href="\/admin-manifest\.webmanifest"/);
  assert.match(html, /id="admin-install-btn"/);
  assert.match(html, /id="admin-install-auth"/);
  assert.match(html, /class="mobile-tabs"/);
  assert.match(html, /data-tab="bookings"/);
  assert.match(html, /class="panel-sub"/);
  assert.match(html, /apple-mobile-web-app-capable" content="yes"/);
  assert.match(html, /apple-mobile-web-app-title" content="Панель"/);
  assert.match(html, /apple-touch-icon/);

  const manifest = JSON.parse(read("admin-manifest.webmanifest"));
  assert.equal(manifest.start_url, "./admin.html");
  assert.equal(manifest.scope, "./admin.html");
  assert.equal(manifest.display, "standalone");
  assert.ok(manifest.icons.some((i) => i.sizes === "192x192"));
  assert.ok(manifest.icons.some((i) => i.sizes === "512x512"));

  const admin = read("admin.js");
  assert.match(admin, /beforeinstallprompt/);
  assert.match(admin, /adminInstallBtn/);
  assert.match(admin, /navigator\.serviceWorker\.register\("\/sw\.js", \{ scope: "\/" \}\)/);

  const sw = read("sw.js");
  assert.match(sw, /"\/admin\.html"/);
  assert.match(sw, /"\/admin-manifest\.webmanifest"/);
  assert.match(sw, /url\.pathname === "\/admin\.html"/);
  assert.match(sw, /caches\.match\(req, \{ ignoreSearch: true \}\)/);
});


test("шрифты лежат на своём домене: без Google Fonts и с открытым CSP", () => {
  const { statSync } = require("node:fs");
  const { join } = require("node:path");
  for (const page of ["index.html", "404.html"]) {
    const html = read(page);
    assert.doesNotMatch(html, /fonts\.googleapis\.com|fonts\.gstatic\.com/, page + ": чужой CDN");
    assert.match(html, /font-src 'self'/, page + ": CSP должен разрешать только свои шрифты");
    assert.match(html, /preload[^>]+oswald-cyrillic\.woff2/, page + ": прелоад кириллицы");
    assert.match(html, /rel="stylesheet" href="\/styles\.css\?v=\d+"/, page);
  }

  const css = read("styles.css");
  for (const file of ["oswald-cyrillic", "oswald-latin", "onest-cyrillic", "onest-latin"]) {
    assert.match(css, new RegExp("/assets/fonts/" + file + "\.woff2"), file + ": нет @font-face");
    const size = statSync(join(__dirname, "..", "assets", "fonts", file + ".woff2")).size;
    assert.ok(size > 4000, file + ": файл шрифта подозрительно мал");
  }
  /* Кириллица идёт первым диапазоном: латиница не должна грузиться ради русских букв. */
  assert.match(css, /unicode-range:\s*U\+0301,\s*U\+0400-045F/);
  assert.match(css, /--font-display:\s*"Oswald"/);
  assert.match(css, /--font-body:\s*"Onest"/);
});

test("сцена и движение — отдельные необязательные скрипты, закэшированы в sw", () => {
  const html = read("index.html");
  assert.match(html, /<canvas class="hero-scene" id="hero-scene" aria-hidden="true">/);
  assert.match(html, /<script src="\/motion\.js\?v=\d+" defer><\/script>/);
  assert.match(html, /<script src="\/scene\.js\?v=\d+" defer><\/script>/);

  const sw = read("sw.js");
  for (const file of ["/motion.js", "/scene.js", "/assets/fonts/oswald-cyrillic.woff2", "/assets/fonts/onest-cyrillic.woff2"]) {
    assert.ok(sw.includes('"' + file + '"'), "sw.js: нет в предзагрузке " + file);
  }

  /* Сцена не должна включаться на телефоне и при отключённом движении. */
  const scene = read("scene.js");
  assert.match(scene, /prefers-reduced-motion: reduce/);
  assert.match(scene, /min-width: 900px/);
  assert.match(scene, /saveData/);

  const motion = read("motion.js");
  assert.match(motion, /prefers-reduced-motion: reduce/);
  assert.match(motion, /IntersectionObserver/);
});


test("цвет оформления берётся из акцента сайта, а не зашит оранжевым", () => {
  /* Значения по умолчанию в :root — только для первого кадра до прихода
     настроек; всё остальное должно идти через --accent* токены. */
  const css = read("styles.css");
  const outsideRoot = css.replace(/:root\s*\{[^}]*\}/g, "");
  for (const literal of ["#ff8a52", "#ff9a5e", "#e94c11", "#ea4f13", "#ff9a68", "#f05212", "#1a0a02", "88, 116, 255"]) {
    assert.ok(!outsideRoot.includes(literal), "зашитый цвет вне токенов: " + literal);
  }

  const app = read("app.js");
  for (const token of ["--accent-light", "--accent-deep", "--accent-ink", "inkFor"]) {
    assert.ok(app.includes(token), "app.js: нет " + token);
  }

  /* Акцент приходит из настроек после старта скриптов — сцена обязана
     перечитывать его перед отрисовкой, иначе останется оранжевой. */
  const scene = read("scene.js");
  assert.match(scene, /function draw\([^)]*\) \{[\s\S]{0,400}?readAccent\(\)/);
});
