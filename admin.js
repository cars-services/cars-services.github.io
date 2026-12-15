/* Панель владельца — Гарант авто. Данные живут в Supabase: страница
   статическая и работает на GitHub Pages. */
(function () {
  "use strict";

  /* На GitHub Pages нельзя выставить X-Frame-Options, поэтому не даём
     встроить страницу в чужой iframe. */
  if (window.top !== window.self) {
    try { window.top.location.replace(window.self.location.href); } catch (e) { /* cross-origin */ }
    document.documentElement.style.visibility = "hidden";
  }

  var Backend = window.GarantBackend;
  var MAX_FILE = 2 * 1024 * 1024;
  var PASSWORD_MIN = 8;

  /* Заготовка формы, пока в базе нет сохранённых настроек: первая же
     загрузка из Supabase заменяет её реальными значениями. Список услуг
     совпадает с app.js — меняйте оба файла вместе. */
  var DEFAULTS = {
    name: "Гарант авто",
    tagline: "Ремонт и обслуживание автомобилей",
    phone: "+7 (495) 857-01-21",
    address: "Москва, улица Адмирала Корнилова, вл1а ст5",
    hours: "Ежедневно 9:00–20:00",
    telegram: "https://t.me/+79686073131",
    gis: "https://2gis.com/firm/70000001048812984",
    accent: "#ff5a1f",
    hero: "assets/photos/hero-workshop.jpg",
    services: [
      { id: "s1", name: "Компьютерная диагностика", desc: "Причина неисправности и смета ремонта.", price: "от 1 500 ₽", photo: "assets/photos/srv-diagnostic.jpg" },
      { id: "s2", name: "Техническое обслуживание", desc: "Масло, фильтры и технические жидкости.", price: "от 800 ₽", photo: "assets/photos/srv-oil.jpg" },
      { id: "s3", name: "Ремонт ходовой и подвески", desc: "Амортизаторы, рычаги, стойки, подшипники.", price: "от 2 500 ₽", photo: "assets/photos/srv-suspension.jpg" },
      { id: "s4", name: "Развал-схождение", desc: "Углы установки колёс на стенде.", price: "от 2 000 ₽", photo: "assets/photos/srv-alignment.jpg" },
      { id: "s5", name: "Ремонт АКПП и МКПП", desc: "Диагностика и ремонт АКПП и МКПП.", price: "от 15 000 ₽", photo: "assets/photos/srv-gearbox.jpg" },
      { id: "s6", name: "Кузовной ремонт", desc: "Геометрия, покраска, устранение вмятин.", price: "от 8 000 ₽", photo: "assets/photos/srv-body.jpg" }
    ]
  };

  /* Пустое {}/частичное хранилище: недостающие поля берём из заготовки,
     но явно сохранённый пустой список услуг не подменяем. */
  function withDefaults(saved) {
    var out = clone(DEFAULTS);
    var src = saved && typeof saved === "object" ? saved : {};
    Object.keys(DEFAULTS).forEach(function (key) {
      if (!Object.prototype.hasOwnProperty.call(src, key)) return;
      out[key] = src[key];
    });
    if (!Array.isArray(out.services)) out.services = clone(DEFAULTS.services);
    return out;
  }

  /* ---------- Утилиты ---------- */
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }
  function clone(obj) { return JSON.parse(JSON.stringify(obj)); }

  function isSafeHref(v) {
    if (typeof v !== "string") return false;
    var s = v.trim().toLowerCase();
    return s.indexOf("http://") === 0 || s.indexOf("https://") === 0;
  }
  function isSafeImage(v) {
    if (typeof v !== "string" || !v.trim()) return false;
    var s = v.trim();
    if (/[\s"'<>\\]/.test(s) || s.indexOf("..") !== -1) return false;
    if (s.indexOf("data:") === 0) return /^data:image\/(png|jpeg|webp);base64,/.test(s);
    if (s.indexOf("/uploads/") === 0) return /^\/uploads\/[A-Za-z0-9-]+\.(?:jpg|png|webp)$/.test(s);
    if (s.indexOf("assets/") === 0) return true;
    return isSafeHref(s);
  }
  function isSafeColor(v) {
    return typeof v === "string" && /^#[0-9a-fA-F]{3,8}$/.test(v.trim());
  }
  function hexToRgb(hex) {
    var h = String(hex || "").replace("#", "");
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    if (h.length !== 6) return null;
    var num = parseInt(h, 16);
    if (isNaN(num)) return null;
    return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
  }
  function lighten(hex, amount) {
    var c = hexToRgb(hex);
    if (!c) return hex;
    var r = Math.min(255, Math.round(c.r + (255 - c.r) * amount));
    var g = Math.min(255, Math.round(c.g + (255 - c.g) * amount));
    var b = Math.min(255, Math.round(c.b + (255 - c.b) * amount));
    return "#" + [r, g, b].map(function (n) {
      return n.toString(16).padStart(2, "0");
    }).join("");
  }

  /* Панель красится в цвет выбранного сайта: владелец сразу видит, чей
     сайт редактирует, а не одинаковый оранжевый у всех. */
  function applyAccent(color) {
    var value = isSafeColor(color) ? color.trim() : DEFAULTS.accent;
    var root = document.documentElement.style;
    root.setProperty("--accent", value);
    root.setProperty("--accent-hover", lighten(value, 0.15));
    var rgb = hexToRgb(value);
    if (rgb) {
      root.setProperty("--accent-rgb", rgb.r + ", " + rgb.g + ", " + rgb.b);
      root.setProperty("--accent-soft", "rgba(" + rgb.r + ", " + rgb.g + ", " + rgb.b + ", 0.22)");
    }
    if (window.GarantTheme) {
      GarantTheme.favicon(value);
      GarantTheme.logo(value);
    }
  }

  function imageHref(v) {
    var s = String(v || "").trim();
    return s.indexOf("assets/") === 0 ? "/" + s : s;
  }
  function normalizePhone(value) {
    var digits = String(value || "").replace(/\D/g, "");
    if (!digits) return null;
    if (digits.charAt(0) === "8") digits = "7" + digits.slice(1);
    if (digits.charAt(0) !== "7") digits = "7" + digits;
    if (digits.length !== 11) return null;
    return "+7 (" + digits.slice(1, 4) + ") " + digits.slice(4, 7) + "-" + digits.slice(7, 9) + "-" + digits.slice(9, 11);
  }

  function showStatus(id, text, ms) {
    var s = $(id);
    if (!s) return;
    s.textContent = text || "Сохранено";
    clearTimeout(s._t);
    s._t = setTimeout(function () { s.textContent = ""; }, ms || 2500);
  }
  function showError(id, text) {
    var s = $(id);
    if (!s) return;
    s.hidden = !text;
    s.textContent = text || "";
  }

  /* ---------- Источник данных ---------- */
  var onUnauthorized = function () { showAuth(); };

  function apiError(res, fallback) {
    var m = res && res.data && res.data.message;
    var map = {
      data_too_large: "Слишком много данных: сервер не принимает столько услуг или такие длинные тексты.",
      bad_data: "Данные не прошли проверку: проверьте названия, цены и описания услуг.",
      forbidden: "Нет прав сохранять этот сайт.",
      site_not_found: "Сайт не найден.",
      backend_not_configured: "Сохранение выключено: не настроен сервер."
    };
    if (m && map[m]) return map[m];
    return m || fallback;
  }

  function offlineError() {
    return "Нет связи с сервером. Проверьте интернет и попробуйте снова.";
  }

  /* ---------- Состояние ---------- */
  var state = clone(DEFAULTS);
  /* Сайт, который сейчас редактируется, и список доступных сайтов.
     У владельца он один, у мастера — все. */
  var currentSlug = "";
  var currentRole = "owner";
  var sitesList = [];
  var siteSelectionSeq = 0;

  /* ---------- Табы ---------- */
  var desktopTabs = Array.prototype.slice.call(document.querySelectorAll(".tabs [role='tab']"));
  var tabs = desktopTabs.concat(Array.prototype.slice.call(document.querySelectorAll(".mobile-tabs [role='tab']")));
  var siteSpecificTabs = ["bookings", "services", "data", "design"];
  function activateTab(name) {
    tabs.forEach(function (t) {
      var active = t.getAttribute("data-tab") === name;
      t.setAttribute("aria-selected", String(active));
    });
    document.querySelectorAll(".tab-panel").forEach(function (p) {
      p.hidden = p.id !== "tab-" + name;
    });
  }
  function openTab(tab) {
    var name = tab.getAttribute("data-tab");
    activateTab(name);
    window.scrollTo(0, 0);
    /* Без выбранного сайта разделы пока пустые — напоминаем, что сначала
       нужно выбрать сайт. Но вкладка всё равно переключается: кнопка должна
       реагировать на нажатие. */
    if (siteSpecificTabs.indexOf(name) !== -1 && !currentSlug) {
      var messageEl = $("site-selection-message");
      if (messageEl) {
        if (!messageEl.textContent.trim()) {
          messageEl.textContent = "Сначала выберите сайт — эти разделы относятся к конкретному сайту.";
        }
        messageEl.hidden = false;
      }
      var sel = $("site-select");
      if (sel && !sel.hidden) sel.focus();
    }
  }
  tabs.forEach(function (t) {
    t.addEventListener("click", function () { openTab(t); });
  });
  document.querySelector(".tabs").addEventListener("keydown", function (e) {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    var idx = desktopTabs.indexOf(document.activeElement);
    if (idx === -1) return;
    var next = e.key === "ArrowRight" ? (idx + 1) % desktopTabs.length : (idx - 1 + desktopTabs.length) % desktopTabs.length;
    desktopTabs[next].focus();
    activateTab(desktopTabs[next].getAttribute("data-tab"));
  });

  /* ---------- Заявки ---------- */
  function formatDate(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    return d.toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  }

  function renderBookings(list) {
    var ul = $("bookings-list");
    if (!ul) return;
    ul.textContent = "";
    $("bookings-empty").hidden = list.length !== 0;

    /* Сводка над списком: всего, ближайшая и загрузка на неделю. */
    var today = new Date();
    today.setHours(0, 0, 0, 0);
    var weekEnd = new Date(today.getTime() + 7 * 86400000);
    var next = null;
    var week = 0;
    list.forEach(function (b) {
      var parts = String(b.iso || "").split("-");
      if (parts.length !== 3) return;
      var d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
      if (isNaN(d.getTime()) || d < today) return;
      if (!next || d < next.date) next = { date: d, label: b.label || b.iso };
      if (d <= weekEnd) week++;
    });
    var totalEl = $("kpi-total");
    var nextEl = $("kpi-next");
    var weekEl = $("kpi-week");
    if (totalEl) totalEl.textContent = String(list.length);
    if (nextEl) nextEl.textContent = next ? String(next.label).replace(/^[^,]+,\s*/, "") : "—";
    if (weekEl) weekEl.textContent = String(week);

    list.forEach(function (b) {
      var li = el("li", "booking-row");

      var main = el("div", "booking-main");
      main.appendChild(el("span", "b-date", b.label || b.iso || ""));
      main.appendChild(el("span", "b-meta", [b.phone, b.reason].filter(Boolean).join(" · ")));
      main.appendChild(el("span", "b-created", formatDate(b.createdAt)));
      li.appendChild(main);

      var del = el("button", "btn btn-ghost btn-sm", "Удалить");
      del.type = "button";
      del.addEventListener("click", function () {
        if (!confirm("Удалить заявку на " + (b.label || b.iso) + "?")) return;
        del.disabled = true;
        del.textContent = "Удаляем…";
        Backend.admin.deleteBooking(b.id).then(function (res) {
          if (res.status === 401) { onUnauthorized(); return; }
          if (res.ok || res.status === 404) { loadBookings(); return; }
          del.disabled = false;
          del.textContent = "Удалить";
          alert(apiError(res, "Не удалось удалить заявку."));
        }).catch(function () {
          del.disabled = false;
          del.textContent = "Удалить";
          alert(offlineError());
        });
      });
      li.appendChild(del);

      ul.appendChild(li);
    });
  }

  function loadBookings(siteSlug, selectionSeq) {
    var slug = siteSlug || currentSlug;
    var seq = selectionSeq == null ? siteSelectionSeq : selectionSeq;
    if (!slug) return Promise.resolve();
    var ul = $("bookings-list");
    if (ul) ul.setAttribute("aria-busy", "true");
    return Backend.admin.bookings(slug).then(function (res) {
      if (seq !== siteSelectionSeq || slug !== currentSlug) return;
      if (ul) ul.removeAttribute("aria-busy");
      if (res.status === 401) { onUnauthorized(); return; }
      if (!res.ok || !res.data || !Array.isArray(res.data.bookings)) {
        alert(apiError(res, "Не удалось загрузить заявки."));
        return;
      }
      renderBookings(res.data.bookings);
    }).catch(function () {
      if (seq !== siteSelectionSeq || slug !== currentSlug) return;
      if (ul) ul.removeAttribute("aria-busy");
      alert(offlineError());
    });
  }

  $("refresh-bookings").addEventListener("click", function () {
    this.disabled = true;
    loadBookings().then(function () {}, function () {}).then(function () {
      $("refresh-bookings").disabled = false;
    });
  });

  /* ---------- Загрузка фото ---------- */
  function uploadImage(file) {
    if (!file) return Promise.reject(new Error("Файл не выбран."));
    if (file.size > MAX_FILE) return Promise.reject(new Error("Файл больше 2 MB."));
    if (file.type.indexOf("image/") !== 0) return Promise.reject(new Error("Выберите файл изображения."));

    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(reader.result); };
      reader.onerror = function () { reject(new Error("Не удалось прочитать файл.")); };
      reader.readAsDataURL(file);
    }).then(function (dataUrl) {
      return Backend.admin.uploadPhoto(currentSlug, dataUrl);
    }).then(function (res) {
      if (res.status === 401) {
        onUnauthorized();
        throw new Error("Требуется повторный вход.");
      }
      if (!res.ok || !res.data || !res.data.url) {
        throw new Error(apiError(res, "Не удалось загрузить фото."));
      }
      return res.data.url;
    });
  }

  /* ---------- Сохранение настроек ---------- */
  function saveSettings(statusId, errorId) {
    if (!currentSlug) {
      if (errorId) showError(errorId, "Сначала выберите сайт.");
      if (statusId) showStatus(statusId, "Сначала выберите сайт.", 3000);
      return Promise.resolve(false);
    }
    return Backend.admin.updateSite(currentSlug, state).then(function (res) {
      if (res.status === 401) { onUnauthorized(); return false; }
      if (!res.ok) {
        var msg = apiError(res, "Не удалось сохранить изменения.");
        if (errorId) showError(errorId, msg);
        else if (statusId) showStatus(statusId, msg, 6000);
        return false;
      }
      if (res.data && res.data.settings) state = res.data.settings;
      syncSiteData();
      if (errorId) showError(errorId, "");
      if (statusId) showStatus(statusId);
      return true;
    }).catch(function () {
      var msg = offlineError();
      if (errorId) showError(errorId, msg);
      else if (statusId) showStatus(statusId, msg, 6000);
      return false;
    });
  }

  /* ---------- Услуги ---------- */
  function field(labelText, inputEl) {
    inputEl.setAttribute("aria-label", labelText);
    var d = el("div", "field");
    d.appendChild(el("label", "field-label", labelText));
    d.appendChild(inputEl);
    return d;
  }
  function renderPreview(box, src) {
    box.textContent = "";
    if (!isSafeImage(src)) return;
    var img = el("img", "preview-img");
    img.src = imageHref(src);
    img.alt = "";
    box.appendChild(img);
  }

  function buildServiceRow(svc, i) {
    var card = el("div", "service-editor");
    var preview = el("div", "preview");
    var thumb = el("div", "service-editor-thumb");
    var thumbImg = el("img", "service-editor-thumb-img");
    thumbImg.alt = "";
    thumb.appendChild(thumbImg);
    var thumbEmpty = el("span", "service-editor-thumb-empty", "нет фото");
    thumb.appendChild(thumbEmpty);

    function setThumb(src) {
      var ok = isSafeImage(src);
      thumbImg.src = ok ? imageHref(src) : "";
      thumbImg.hidden = !ok;
      thumbEmpty.hidden = ok;
    }
    setThumb(svc.photo);

    var head = el("div", "service-editor-head");
    head.appendChild(thumb);
    var summary = el("div", "service-editor-summary");
    summary.appendChild(el("span", "service-editor-num", String(i + 1).padStart(2, "0")));
    summary.appendChild(el("span", "service-editor-name", svc.name && svc.name.trim() ? svc.name.trim() : "Без названия"));
    summary.appendChild(el("span", "service-editor-price", svc.price && svc.price.trim() ? svc.price.trim() : "цена не указана"));
    head.appendChild(summary);

    var body = el("div", "service-editor-body");

    var toggleBtn = el("button", "btn btn-ghost btn-sm service-editor-toggle", "Изменить");
    toggleBtn.type = "button";
    toggleBtn.setAttribute("aria-expanded", "false");

    var delBtn = el("button", "btn btn-ghost btn-sm", "Удалить");
    delBtn.type = "button";
    delBtn.addEventListener("click", function () {
      var title = svc.name && svc.name.trim() ? svc.name.trim() : "услугу";
      if (!confirm("Удалить услугу «" + title + "»?")) return;
      state.services.splice(i, 1);
      renderServiceEditors();
    });
    var actions = el("div", "service-editor-actions");
    actions.appendChild(toggleBtn);
    actions.appendChild(delBtn);
    card.appendChild(head);
    card.appendChild(actions);
    card.appendChild(body);

    toggleBtn.addEventListener("click", function () {
      var open = card.classList.toggle("is-open");
      body.hidden = !open;
      toggleBtn.textContent = open ? "Свернуть" : "Изменить";
      toggleBtn.setAttribute("aria-expanded", open ? "true" : "false");
    });

    var nameInput = el("input", "input");
    nameInput.type = "text";
    nameInput.value = svc.name || "";
    nameInput.placeholder = "Название";
    nameInput.addEventListener("input", function () {
      state.services[i].name = nameInput.value;
      summary.firstChild.textContent = nameInput.value.trim() || "Без названия";
    });
    body.appendChild(field("Название", nameInput));

    var priceInput = el("input", "input");
    priceInput.type = "text";
    priceInput.value = svc.price || "";
    priceInput.placeholder = "от 1 500 ₽";
    priceInput.addEventListener("input", function () {
      state.services[i].price = priceInput.value;
      summary.lastChild.textContent = priceInput.value.trim() || "цена не указана";
    });
    body.appendChild(field("Цена", priceInput));

    var descInput = el("textarea", "input textarea");
    descInput.rows = 2;
    descInput.value = svc.desc || "";
    descInput.placeholder = "Описание";
    descInput.addEventListener("input", function () { state.services[i].desc = descInput.value; });
    body.appendChild(field("Описание", descInput));

    var urlInput = el("input", "input");
    urlInput.type = "text";
    if (isSafeImage(svc.photo) && svc.photo.indexOf("data:") !== 0) urlInput.value = svc.photo || "";
    urlInput.placeholder = "URL фото";
    urlInput.addEventListener("input", function () {
      state.services[i].photo = urlInput.value.trim();
      renderPreview(preview, urlInput.value);
      setThumb(urlInput.value);
    });
    body.appendChild(field("Фото (URL)", urlInput));

    var fileInput = el("input", "input");
    fileInput.type = "file";
    fileInput.accept = "image/jpeg,image/png,image/webp";
    fileInput.addEventListener("change", function () {
      var file = fileInput.files && fileInput.files[0];
      if (!file) return;
      showStatus("services-status", "Загружаем фото…", 8000);
      uploadImage(file).then(function (url) {
        state.services[i].photo = url;
        urlInput.value = url;
        renderPreview(preview, url);
        setThumb(url);
        showStatus("services-status", "Фото загружено. Не забудьте сохранить услуги.", 4000);
      }).catch(function (err) {
        showStatus("services-status", err.message || "Не удалось загрузить фото.", 4000);
      }).then(function () {
        fileInput.value = "";
      });
    });
    body.appendChild(field("Или файл (до 2 MB)", fileInput));

    body.appendChild(preview);
    renderPreview(preview, svc.photo);
    body.hidden = true;

    return card;
  }

  function renderServiceEditors() {
    var wrap = $("services-editor");
    wrap.textContent = "";
    state.services.forEach(function (svc, i) {
      wrap.appendChild(buildServiceRow(svc, i));
    });
  }

  $("add-service").addEventListener("click", function () {
    state.services.push({ id: "s" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name: "", desc: "", price: "", photo: "" });
    renderServiceEditors();
  });

  /* ---------- Импорт услуг с 2ГИС ---------- */
  /* Ссылка вида .../firm/<id>/tab/prices/offer/<offerId> — забираем прайс
     фирмы и раскладываем его в карточки: название, цена, описание, фото. */
  var GIS_HOSTS = ["2gis.ru", "2gis.com", "2gis.kz", "2gis.kg", "2gis.by", "2gis.uz", "2gis.am", "2gis.az", "2gis.ge", "2gis.tj"];
  var gisState = { items: [], slug: "", firmId: "" };

  function gisParseUrl(raw) {
    var s = String(raw || "").trim();
    if (!s) return null;
    if (s.indexOf("//") === 0) s = "https:" + s;
    else if (s.indexOf("http") !== 0) s = "https://" + s;
    var u;
    try { u = new URL(s); } catch (e) { return null; }
    var host = u.hostname.toLowerCase().replace(/^www\./, "");
    var known = GIS_HOSTS.some(function (h) { return host === h || host.indexOf("." + h) !== -1; });
    if (!known) return null;
    var firm = /\/(?:firm|org)\/(\d{6,})/.exec(u.pathname);
    if (!firm) return null;
    var offer = /\/offer\/(\d{6,})/.exec(u.pathname);
    var city = (u.pathname.split("/")[1] || "").toLowerCase();
    return {
      href: u.href,
      firmId: firm[1],
      offerId: offer ? offer[1] : "",
      city: /^[a-z-]{2,40}$/.test(city) ? city : "moscow"
    };
  }

  /* 2ГИС не отдаёт браузеру CORS-заголовок, поэтому напрямую fetch не проходит.
     Грузим через несколько публичных прокси по очереди; чтобы не упереться
     в антибот, убираем из запроса браузерные заголовки (важно: 2ГИС отдаёт
     полную страницу серверному запросу без браузерного User-Agent). */
  var GIS_PROXIES = [
    "https://api.allorigins.win/raw?url=",
    "https://api.codetabs.com/v1/proxy?quest=",
    "https://corsproxy.io/?url=",
    "https://thingproxy.freeboard.io/fetch/"
  ];

  function gisFetchText(target) {
    function once(u, bare) {
      var opts = { method: "GET", cache: "no-store", credentials: "omit", redirect: "follow" };
      if (bare) opts.headers = { Accept: "text/html" };
      return fetch(u, opts).then(function (res) {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.text();
      });
    }
    var attempts = [];
    GIS_PROXIES.forEach(function (proxy) {
      attempts.push(proxy.indexOf("?") !== -1 ? proxy + encodeURIComponent(target) : proxy + target);
    });
    return (function tryNext(i) {
      if (i >= attempts.length) {
        throw new Error("Не удалось открыть страницу 2ГИС: прокси-сервисы недоступны. Откройте страницу в браузере, скопируйте её текст (Ctrl+U → Ctrl+A → Ctrl+C) и вставьте в поле «Текст страницы».");
      }
      return once(attempts[i], true).then(function (html) {
        if (gisLooksLikeCaptcha(html)) throw new Error("captcha");
        return html;
      }).catch(function () {
        return tryNext(i + 1);
      });
    })(0);
  }

  function gisLooksLikeCaptcha(html) {
    var s = String(html || "");
    if (s.length > 50000) return false;
    return /servicepipe|js-challenge|captcha|__captcha|spinner-container/i.test(s) && s.length < 8000;
  }
  /* Снимаем экранирование у строк из JSON-состояния страницы. */
  function gisUnescapeJson(s) {
    return String(s || "")
      .replace(/\\\\/g, "\\")
      .replace(/\\n/g, "\n")
      .replace(/\\r/g, "\r")
      .replace(/\\t/g, "\t")
      .replace(/\\"/g, '"')
      .replace(/\\u([0-9a-f]{4})/gi, function (m, h) { return String.fromCharCode(parseInt(h, 16)); });
  }

  function gisDecode(text) {
    var s = String(text || "");
    return s
      .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, "\n")
      .replace(/&nbsp;/gi, " ")
      .replace(/&quot;/gi, '"')
      .replace(/&laquo;/gi, "«")
      .replace(/&raquo;/gi, "»")
      .replace(/&amp;/gi, "&")
      .replace(/&#(\d+);/g, function (m, n) { return String.fromCharCode(Number(n)); })
      .replace(/\u00a0/g, " ");
  }

  var GIS_PRICE_RE = /(\d[\d\s.]*)\s*(?:₽|руб\.?|р\.)/i;

  function gisNormPrice(raw) {
    var s = String(raw || "").replace(/\u00a0/g, " ").trim();
    var m = GIS_PRICE_RE.exec(s);
    if (!m) return s;
    var num = m[1].replace(/\s|\./g, "").replace(/,/g, "");
    var n = Number(num);
    if (!n || !isFinite(n)) return s;
    var grouped = String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
    return "от " + grouped + " ₽";
  }

  /* Запись услуги в JSON 2ГИС — это объект: имя, цена, описание, фото.
     Берём только то, что до начала следующей записи, чтобы цена
     соседней услуги не прилипала к этой. */
  /* Реальная страница прайса 2ГИС: каждая услуга — <article>, внутри
     название в div._m0otqk, описание в span._ksc2xc, цена — два спана
     (число в _f9pg1j5 + «₽» в _1x8uqijr). Классы хешируются, поэтому
     опираемся на них лишь как на подсказку, а данные берём по структуре. */
  function gisStrip(html) {
    return String(html || "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/gi, " ").replace(/\s+/g, " ").trim();
  }

  function gisDecodeEntities(s) {
    return String(s || "")
      .replace(/&quot;/gi, '"').replace(/&laquo;/gi, "«").replace(/&raquo;/gi, "»")
      .replace(/&#(\d+);/g, function (m, n) { return String.fromCharCode(Number(n)); })
      .replace(/&amp;/gi, "&").replace(/\u00a0/g, " ");
  }

  function gisPriceFromArticle(art) {
    var spans = art.match(/<span[^>]*>[^<]*<\/span>/g) || [];
    for (var i = 0; i < spans.length; i++) {
      var t = gisDecodeEntities(gisStrip(spans[i]));
      if (/^\d[\d\s.]*$/.test(t)) {
        var j = i + 1 < spans.length ? gisDecodeEntities(gisStrip(spans[i + 1])) : "";
        if (/^(₽|руб\.?|р\.)$/i.test(j) || !j) return { num: t.replace(/\s/g, " "), cur: j || "₽" };
      }
      var both = /^(\d[\d\s.]*)\s*(₽|руб\.?|р\.)$/i.exec(t);
      if (both) return { num: both[1], cur: both[2] };
    }
    var m = /(\d[\d\s.]*)\s*(?:₽|руб\.?|р\.)/i.exec(gisDecodeEntities(gisStrip(art)));
    return m ? { num: m[1], cur: "₽" } : null;
  }

  /* Название в нижнем регистре без знаков — ключ для сопоставления карточки
     прайса с записью товара в JSON-состоянии страницы. */
  function gisNormName(s) {
    return String(s || "").toLowerCase().replace(/ё/g, "е")
      .replace(/[^a-zа-я0-9]+/gi, " ").trim();
  }

  /* Фото услуг лежат не в самих карточках прайса (там серые заглушки),
     а в JSON страницы: "market":{"products":{ "<id>": { product: { name,
     description, images: ["https://cachizerN.2gis.com/market/….jpg"] } } } }.
     Достаём их и строим карту «название → ссылка на картинку». */
  function gisParsePhotos(html) {
    var map = {};
    var chunks = String(html || "").split('"product":{');
    for (var i = 1; i < chunks.length; i++) {
      var ch = chunks[i].slice(0, 4000);
      var nm = /^"id":"\d+","name":"((?:[^"\\]|\\.)*)"/.exec(ch);
      var im = /"images":\[([^\]]*)\]/.exec(ch);
      if (!nm || !im) continue;
      var name = gisDecodeEntities(gisUnescapeJson(nm[1]));
      var url = /"(https?:[^"]*?\.(?:jpg|jpeg|png|webp)[^"]*)"/i.exec(im[1]);
      if (!url) continue;
      var u = url[1].replace(/\{width\}/gi, "400").replace(/\{height\}/gi, "400");
      var key = gisNormName(name);
      if (key && !map[key]) map[key] = u;
    }
    return map;
  }

  function gisParseArticles(html) {
    var arts = String(html || "").match(/<article[\s\S]*?<\/article>/g) || [];
    var out = [];
    for (var i = 0; i < arts.length; i++) {
      var art = arts[i];
      var nameEl = /class="[^"]*(?:_m0otqk|article-title)[^"]*"[^>]*>([\s\S]{1,300}?)<\/(?:div|span|h\d)>/.exec(art);
      var name = nameEl ? gisDecodeEntities(gisStrip(nameEl[1])) : "";
      if (!name) {
        var b = /<div[^>]*class="[^"]*"[^>]*>([^<]{3,160})<\/div>/.exec(art);
        name = b ? gisDecodeEntities(b[1].trim()) : "";
      }
      if (!name || name.length < 2) continue;
      var descEl = /class="[^"]*(?:_ksc2xc|article-description)[^"]*"[^>]*>([\s\S]{1,1200}?)<\/span>/.exec(art);
      var desc = descEl ? gisDecodeEntities(gisStrip(descEl[1])).slice(0, 300) : "";
      var pr = gisPriceFromArticle(art);
      var price = pr ? ("от " + pr.num.replace(/\s|\./g, "").replace(/\B(?=(\d{3})+(?!\d))/g, " ") + " ₽") : "";
      var imgM = /<img[^>]+(?:src|data-src)="([^"]+)"/i.exec(art);
      out.push({ name: name, price: price, desc: desc, photo: imgM ? imgM[1] : "" });
    }
    return out;
  }

  /* Запасные разборщики: если страница пришла не в виде <article>, пробуем
     вытащить данные из JSON-снимка или из простого текста. */
  function gisFromJson(html) {
    var out = [];
    var seen = {};
    var re = /"(?:name|title)"\s*:\s*"((?:[^"\\]|\\.){2,160})"/g;
    var starts = [];
    var m;
    while ((m = re.exec(html))) starts.push({ at: m.index, name: gisUnescapeJson(m[1]) });
    for (var i = 0; i < starts.length; i++) {
      var name = starts[i].name;
      if (!name || seen[name.toLowerCase()]) continue;
      var from = starts[i].at;
      var to = i + 1 < starts.length ? starts[i + 1].at : Math.min(html.length, from + 1200);
      var chunk = html.slice(from, Math.min(to, from + 1600));
      var priceM = GIS_PRICE_RE.exec(gisDecode(chunk));
      var dm = /"(?:description|text|shortDescription)"\s*:\s*"((?:[^"\\]|\\.){0,400})"/.exec(chunk);
      var im = /"((?:https?:)?\/\/[^"\\]+\.(?:jpg|jpeg|png|webp)[^"\\]*)"/i.exec(chunk);
      if (!priceM && !dm) continue;
      seen[name.toLowerCase()] = true;
      out.push({
        name: name,
        price: priceM ? gisNormPrice(priceM[0]) : "",
        desc: dm ? gisUnescapeJson(dm[1]).slice(0, 160) : "",
        photo: im ? gisUnescapeJson(im[1]) : ""
      });
    }
    return out;
  }

  /* Разбор вставленного вручную текста. Годится и исходный код страницы
     (там есть <article>, его разберёт gisParseArticles), и обычный текст,
     скопированный с экрана: тогда название, цена и «₽» идут разными
     строками, поэтому число и валюту склеиваем. */
  var GIS_NUM_LINE_RE = /^\d[\d\s.]{0,15}$/;

  function gisFromText(html) {
    var s = String(html || "");
    s = s.replace(/<script[\s\S]*?<\/script>/gi, " ")
         .replace(/<style[\s\S]*?<\/style>/gi, " ")
         .replace(/<\/(?:div|p|li|article|h\d|tr|section)>/gi, "\n")
         .replace(/<br\s*\/?>/gi, "\n");
    s = gisDecode(s.replace(/<[^>]+>/g, " "));
    var lines = s.split(/\n+/).map(function (x) { return x.replace(/\s+/g, " ").trim(); }).filter(function (x) { return x.length > 0; });
    var out = [];
    var seen = {};
    function addItem(name, priceText) {
      var n = String(name || "").trim();
      if (n.length < 3 || n.length > 120) return;
      if (GIS_PRICE_RE.test(n) || GIS_NUM_LINE_RE.test(n)) return;
      if (/^(цены|услуги|прайс|отзывы|меню|главная|записаться|показать)/i.test(n)) return;
      var key = n.toLowerCase();
      if (seen[key]) return;
      var price = gisNormPrice(priceText);
      if (!price) return;
      seen[key] = true;
      out.push({ name: n, price: price, desc: "", photo: "" });
    }
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      var direct = GIS_PRICE_RE.exec(line);
      var name = "";
      for (var k = i - 1; k >= 0 && k >= i - 3; k--) {
        var cand = lines[k];
        if (cand.length < 3 || cand.length > 120) continue;
        if (GIS_PRICE_RE.test(cand) || GIS_NUM_LINE_RE.test(cand)) continue;
        name = cand;
        break;
      }
      if (direct) {
        // «Замена свечей 1 620 ₽» — название и цена в одной строке.
        var beforePrice = line.slice(0, direct.index).replace(/[\s,;:—–-]+$/, "").trim();
        if (beforePrice.length >= 3 && !GIS_NUM_LINE_RE.test(beforePrice)) addItem(beforePrice, line.slice(direct.index));
        else addItem(name, line.slice(direct.index));
        continue;
      }
      // Цена вида «3 780» отдельной строкой, а «₽» — следующей.
      if (GIS_NUM_LINE_RE.test(line)) {
        var next = lines[i + 1] || "";
        if (/^(₽|руб\.?|р\.)$/i.test(next) || /^₽/.test(next)) {
          addItem(name, line + " ₽");
          i++;
        }
      }
    }
    return out;
  }
  function gisParsePage(html, offerId) {
    /* Сначала настоящие карточки услуги: у них есть и цена, и описание.
       Запасные разборщики включаются только если карточек не нашлось —
       иначе они затирали бы хорошие данные пустыми описаниями. */
    var items = gisParseArticles(html);
    if (!items.length) items = gisFromJson(html);
    if (!items.length) items = gisFromText(html);
    var photos = gisParsePhotos(html);
    items.forEach(function (it) {
      if (!it.photo) {
        var key = gisNormName(it.name);
        if (key && photos[key]) it.photo = photos[key];
      }
    });
    var seen = {};
    items = items.filter(function (it) {
      var k = String(it.name || "").trim().toLowerCase();
      if (!k || k.length < 2 || seen[k]) return false;
      seen[k] = true;
      return true;
    });
    if (offerId) {
      items.sort(function (a, b) { return gisOfferScore(b, offerId) - gisOfferScore(a, offerId); });
    }
    return items.slice(0, 60);
  }

  function gisOfferScore(item, offerId) {
    var probe = String(item.desc || "") + " " + String(item.photo || "");
    return probe.indexOf(offerId) !== -1 ? 1 : 0;
  }
  /* Если прокси-сервисы не ответили, сразу раскрываем блок ручной вставки
     и даём ссылку «открыть страницу», чтобы скопировать её исходный код. */
  function gisOpenManual(parsed) {
    var box = $("import-gis-manual");
    if (box) box.open = true;
    var link = $("import-gis-open");
    if (link && parsed && parsed.href) link.href = parsed.href;
    var ta = $("import-gis-paste");
    if (ta) { try { ta.focus(); } catch (e) {} }
  }
  function gisRenderList() {
    var list = $("import-gis-list");
    list.textContent = "";
    if (!gisState.items.length) {
      list.hidden = true;
      $("import-gis-actions").hidden = true;
      return;
    }
    var head = el("p", "import-gis-count", "Найдено услуг: " + gisState.items.length);
    list.appendChild(head);
    gisState.items.forEach(function (it, i) {
      var row = el("label", "import-gis-item");
      var box = el("input", "import-gis-check");
      box.type = "checkbox";
      box.checked = true;
      box.checked = true;
      row.appendChild(box);
      if (it.photo && isSafeImage(it.photo)) {
        var im = el("img", "import-gis-thumb");
        im.src = imageHref(it.photo);
        im.alt = "";
        row.appendChild(im);
      }
      var info = el("span", "import-gis-info");
      info.appendChild(el("span", "import-gis-name", it.name));
      if (it.price) info.appendChild(el("span", "import-gis-price", it.price));
      if (it.desc) info.appendChild(el("span", "import-gis-desc", it.desc));
      row.appendChild(info);
      list.appendChild(row);
    });
    list.hidden = false;
    $("import-gis-actions").hidden = false;
  }

  function gisShowPanel(show) {
    var form = $("import-gis");
    form.hidden = !show;
    var btn = $("import-gis-toggle");
    btn.setAttribute("aria-expanded", show ? "true" : "false");
    if (show) {
      var inp = $("import-gis-url");
      inp.focus();
      inp.select();
    }
  }

  $("import-gis-toggle").addEventListener("click", function () {
    var form = $("import-gis");
    gisShowPanel(form.hidden);
    if (form.hidden) {
      gisState.items = [];
      gisRenderList();
    }
  });

  $("import-gis-url").addEventListener("input", function () {
    var hint = $("import-gis-hint");
    var parsed = gisParseUrl(this.value);
    hint.textContent = parsed
      ? "Ссылка распознана: фирма " + parsed.firmId + (parsed.offerId ? ", оффер " + parsed.offerId : "") + ". Нажмите «Импортировать»."
      : "Вставьте ссылку на прайс или на оффер из 2ГИС — названия, цены, описания и фото подтянутся автоматически.";
  });

  $("import-gis").addEventListener("submit", function (event) {
    event.preventDefault();
    var input = $("import-gis-url");
    var hint = $("import-gis-hint");
    var parsed = gisParseUrl(input.value);
    if (!parsed) {
      hint.textContent = "Не похоже на ссылку 2ГИС. Пример: https://2gis.ru/moscow/firm/70000001094098778/tab/prices/offer/70266204850061056";
      showStatus("services-status", "Нужна ссылка 2ГИС.", 4000);
      return;
    }
    var run = $("import-gis-run");
    run.disabled = true;
    hint.textContent = "Загружаем прайс 2ГИС…";
    gisRenderList();

    gisFetchText(parsed.href).then(function (html) {
      var items = gisParsePage(html, parsed.offerId);
      gisState.items = items;
      gisState.firmId = parsed.firmId;
      if (!items.length) {
        hint.textContent = "На странице не нашлось услуг с ценами. Откройте вкладку «Цены» у нужной фирмы и скопируйте ссылку оттуда.";
        showStatus("services-status", "Услуги не найдены.", 4000);
        gisRenderList();
        return;
      }
      hint.textContent = "Найдено " + items.length + " услуг. Снимите галочки с лишних и нажмите «Добавить выбранные».";
      gisRenderList();
    }).catch(function (err) {
      hint.textContent = "Ссылка не открылась: сервисы-посредники недоступны. Откройте блок ручной вставки ниже — этот способ работает всегда.";
      showStatus("services-status", "Импорт не удался.", 4000);
      gisRenderList();
      gisOpenManual(parsed);
    }).then(function () {
      run.disabled = false;
    });
  });

  $("import-gis-select-all").addEventListener("click", function () {
    var checks = $("import-gis-list").querySelectorAll(".import-gis-check");
    var allOn = true;
    for (var i = 0; i < checks.length; i++) if (!checks[i].checked) { allOn = false; break; }
    for (var k = 0; k < checks.length; k++) checks[k].checked = !allOn;
    this.textContent = allOn ? "Выбрать все" : "Снять все";
  });

  $("import-gis-cancel").addEventListener("click", function () {
    gisState.items = [];
    gisRenderList();
    gisShowPanel(false);
    showStatus("services-status", "Импорт отменён.", 3000);
  });

  $("import-gis-apply").addEventListener("click", function () {
    var checks = $("import-gis-list").querySelectorAll(".import-gis-check");
    var picked = [];
    for (var i = 0; i < checks.length; i++) {
      if (checks[i].checked && gisState.items[i]) picked.push(gisState.items[i]);
    }
    if (!picked.length) {
      showStatus("services-status", "Выберите хотя бы одну услугу.", 4000);
      return;
    }
    var have = {};
    state.services.forEach(function (s) { have[String(s.name || "").trim().toLowerCase()] = true; });
    var added = 0;
    picked.forEach(function (it) {
      var key = String(it.name || "").trim().toLowerCase();
      if (!key || have[key]) return;
      have[key] = true;
      state.services.push({
        id: "s" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
        name: String(it.name || "").trim(),
        desc: String(it.desc || "").trim(),
        price: String(it.price || "").trim(),
        photo: isSafeImage(it.photo) ? String(it.photo).trim() : ""
      });
      added++;
    });
    renderServiceEditors();
    gisState.items = [];
    gisRenderList();
    gisShowPanel(false);
    if (added) {
      showStatus("services-status", "Добавлено услуг: " + added + ". Проверьте и нажмите «Сохранить услуги».", 6000);
    } else {
      showStatus("services-status", "Такие услуги уже есть в списке.", 4000);
    }
  });

    /* Запасной путь: если прокси-сервисы не отвечают, текст страницы 2ГИС
     можно вставить вручную (Ctrl+U → Ctrl+A → Ctrl+C). */
  $("import-gis-paste-run").addEventListener("click", function () {
    var hint = $("import-gis-hint");
    var raw = ($("import-gis-paste").value || "").trim();
    if (raw.length < 200) {
      hint.textContent = "Вставьте исходный код страницы 2ГИС (Ctrl+U, затем Ctrl+A и Ctrl+C).";
      showStatus("services-status", "Текст страницы пустой.", 4000);
      return;
    }
    var items = gisParsePage(raw, "");
    if (!items.length) {
      hint.textContent = "В этом тексте не нашлось услуг с ценами. Скопируйте всю страницу целиком.";
      showStatus("services-status", "Услуги не найдены.", 4000);
      gisRenderList();
      return;
    }
    gisState.items = items;
    gisState.firmId = "";
    hint.textContent = "Найдено " + items.length + " услуг. Снимите галочки с лишних и нажмите «Добавить выбранные».";
    showStatus("services-status", "Разобрано услуг: " + items.length, 4000);
    gisRenderList();
  });
  $("save-services").addEventListener("click", function () {
    var err = "";
    for (var i = 0; i < state.services.length; i++) {
      var svc = state.services[i];
      if (!svc.name || !svc.name.trim()) { err = "У услуги " + (i + 1) + " нет названия."; break; }
      if (!svc.price || !svc.price.trim()) { err = "У услуги " + (i + 1) + " нет цены."; break; }
      if (svc.photo && !isSafeImage(svc.photo)) { err = "У услуги " + (i + 1) + " недопустимый адрес фото."; break; }
    }
    if (err) { showStatus("services-status", err, 4000); return; }

    /* Сервер хранит не более 60 услуг. Предупреждаем заранее и понятно,
       вместо молчаливого отказа при сохранении. */
    if (state.services.length > 60) {
      showStatus("services-status", "Сейчас " + state.services.length + " услуг, а сохранить можно не более 60. Удалите лишние и повторите.", 6000);
      return;
    }

    /* Приводим поля к серверным лимитам, чтобы длинные названия и описания
       не блокировали сохранение. */
    state.services = state.services.map(function (svc) {
      return {
        id: svc.id,
        name: svc.name.trim().slice(0, 120),
        desc: (svc.desc || "").trim().slice(0, 400),
        price: svc.price.trim().slice(0, 60),
        photo: (svc.photo || "").trim().slice(0, 400)
      };
    });

    var btn = this;
    btn.disabled = true;
    saveSettings("services-status", null).then(function () {
      btn.disabled = false;
      renderServiceEditors();
    });
  });

  /* ---------- Данные ---------- */
  function renderDataForm() {
    $("f-name").value = state.name || "";
    $("f-tagline").value = state.tagline || "";
    $("f-phone").value = state.phone || "";
    $("f-address").value = state.address || "";
    $("f-hours").value = state.hours || "";
    $("f-telegram").value = state.telegram || "";
    $("f-gis").value = state.gis || "";
  }

  $("data-form").addEventListener("submit", function (e) {
    e.preventDefault();
    var name = $("f-name").value.trim();
    var tagline = $("f-tagline").value.trim();
    var phone = normalizePhone($("f-phone").value);
    var address = $("f-address").value.trim();
    var hours = $("f-hours").value.trim();
    var telegram = $("f-telegram").value.trim();
    var gis = $("f-gis").value.trim();

    if (!name || !tagline || !address || !hours) { showError("data-error", "Заполните обязательные поля."); return; }
    if (name.length > 60) { showError("data-error", "Название слишком длинное (до 60 символов)."); return; }
    if (!phone) { showError("data-error", "Введите телефон полностью, например +7 (900) 000-00-00."); return; }
    if (telegram && !isSafeHref(telegram)) { showError("data-error", "Telegram должен быть ссылкой https."); return; }
    if (gis && !isSafeHref(gis)) { showError("data-error", "2ГИС должен быть ссылкой https."); return; }

    state.name = name;
    state.tagline = tagline;
    state.phone = phone;
    state.address = address;
    state.hours = hours;
    state.telegram = telegram;
    state.gis = gis;

    var btn = this.querySelector('button[type="submit"]');
    if (btn) btn.disabled = true;
    saveSettings("data-status", "data-error").then(function () {
      if (btn) btn.disabled = false;
      $("f-phone").value = phone;
    });
  });

  /* ---------- Смена пароля ---------- */
  var passForm = $("password-form");
  if (passForm) {
    passForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var current = $("f-pass-current").value;
      var next = $("f-pass-new").value;
      var repeat = $("f-pass-repeat").value;

      if (!current) { showError("password-error", "Введите текущий пароль."); return; }
      if (!next || next.length < PASSWORD_MIN) { showError("password-error", "Новый пароль — не короче " + PASSWORD_MIN + " символов."); return; }
      if (next !== repeat) { showError("password-error", "Пароли не совпадают."); return; }

      var btn = passForm.querySelector('button[type="submit"]');
      if (btn) btn.disabled = true;
      Backend.auth.changePassword(current, next, Backend.auth.email()).then(function (res) {
        if (btn) btn.disabled = false;
        if (res.status === 401) {
          showError("password-error", apiError(res, "Текущий пароль неверен."));
          return;
        }
        if (!res.ok) {
          showError("password-error", apiError(res, "Не удалось сменить пароль."));
          return;
        }
        passForm.reset();
        showError("password-error", "");
        showStatus("password-status", "Пароль изменён. Остальные устройства выйдут из панели.", 5000);
      }).catch(function () {
        if (btn) btn.disabled = false;
        showError("password-error", offlineError());
      });
    });
  }

  /* ---------- Оформление ---------- */
  var pendingHero = null;

  function renderHeroPreview(src) {
    var box = $("hero-preview");
    if (!box) return;
    box.textContent = "";
    if (!isSafeImage(src)) return;
    var img = el("img", "preview-img");
    img.src = imageHref(src);
    img.alt = "";
    box.appendChild(img);
  }

  function renderDesignForm() {
    $("f-accent").value = state.accent || DEFAULTS.accent;
    /* Вся панель и иконка вкладки — в цвете акцента выбранного сайта. */
    applyAccent(state.accent || DEFAULTS.accent);
    if (isSafeImage(state.hero) && state.hero.indexOf("data:") !== 0) {
      $("f-hero-url").value = state.hero || "";
    } else {
      $("f-hero-url").value = "";
    }
    pendingHero = null;
    renderHeroPreview(state.hero);
  }

  /* Выбор цвета в форме оформления сразу перекрашивает панель. */
  $("f-accent").addEventListener("input", function () {
    applyAccent(this.value);
  });

  $("f-hero-url").addEventListener("input", function () {
    pendingHero = null;
    renderHeroPreview(this.value);
  });

  $("f-hero-file").addEventListener("change", function () {
    var fileInput = this;
    var file = fileInput.files && fileInput.files[0];
    if (!file) return;
    showError("design-error", "");
    showStatus("design-status", "Загружаем фото…", 8000);
    uploadImage(file).then(function (url) {
      pendingHero = url;
      $("f-hero-url").value = url;
      renderHeroPreview(url);
      showStatus("design-status", "Фото загружено. Не забудьте сохранить.", 4000);
    }).catch(function (err) {
      showError("design-error", err.message || "Не удалось загрузить фото.");
    }).then(function () {
      fileInput.value = "";
    });
  });

  $("design-form").addEventListener("submit", function (e) {
    e.preventDefault();
    var accent = $("f-accent").value;
    var hero = pendingHero || $("f-hero-url").value.trim();

    if (!/^#[0-9a-fA-F]{3,8}$/.test(accent)) { showError("design-error", "Недопустимый цвет акцента."); return; }
    if (!hero) { showError("design-error", "Укажите фото hero (URL или файл)."); return; }
    if (!isSafeImage(hero)) { showError("design-error", "Недопустимый адрес фото."); return; }

    state.accent = accent;
    state.hero = hero;
    applyAccent(accent);

    var btn = this.querySelector('button[type="submit"]');
    if (btn) btn.disabled = true;
    saveSettings("design-status", "design-error").then(function (ok) {
      if (btn) btn.disabled = false;
      if (ok) pendingHero = null;
    });
  });

  /* ---------- Сайты: мастер-панель ---------- */
  function findSite(slug) {
    for (var i = 0; i < sitesList.length; i++) if (sitesList[i].slug === slug) return sitesList[i];
    return null;
  }

  function siteLabel(site) {
    var d = site && site.data ? site.data : {};
    var name = (d.name && String(d.name).trim()) || site.slug;
    return name + (site.published ? "" : " · черновик");
  }

  function siteUrl(slug) {
    return "/" + slug + "/";
  }

  function syncSiteData() {
    var site = findSite(currentSlug);
    if (site) site.data = state;
    renderSites();
    updateSiteBar();
    fillCopySelect();
  }

  function updateSiteBar() {
    var site = findSite(currentSlug);
    if (!site) return;
    $("site-link").href = siteUrl(site.slug);
    var status = $("site-status");
    status.textContent = site.published ? "опубликован" : "черновик";
    status.className = "sitebar-status" + (site.published ? "" : " is-draft");
    var siteName = $("site-name");
    if (siteName) {
      var siteData = site.data || {};
      siteName.textContent = (siteData.name && String(siteData.name).trim()) || site.slug;
    }
    var pub = $("publish-btn");
    pub.hidden = currentRole !== "master";
    pub.textContent = site.published ? "Скрыть сайт" : "Опубликовать";
    $("site-select").value = site.slug;
    try {
      var params = new URLSearchParams(location.search);
      params.set("s", site.slug);
      history.replaceState(null, "", location.pathname + "?" + params.toString() + location.hash);
    } catch (e) {}
    var master = currentRole === "master";
    $("access-note").textContent = master
      ? "Доступ к сайту «" + siteLabel(site) + "»:"
      : "Доступ к сайту «" + siteLabel(site) + "». Выдать доступ может владелец платформы.";
    $("invite-btn").disabled = !master;
    var inviteEmail = $("invite-email");
    if (inviteEmail) inviteEmail.disabled = !master;
    $("bind-btn").disabled = !master;
    $("bind-email").disabled = !master;
    var accounts = $("accounts-box");
    if (accounts) accounts.hidden = !master;
  }

  function renderSites() {
    var ul = $("sites-list");
    if (!ul) return;
    ul.textContent = "";
    $("sites-empty").hidden = sitesList.length > 0;

    sitesList.forEach(function (site) {
      var li = el("li", "site-row");

      var main = el("div", "site-row-main");
      var title = el("div", "site-row-title");
      title.appendChild(el("strong", "", siteLabel(site)));
      title.appendChild(el("span", "site-badge" + (site.published ? " is-live" : ""), site.published ? "опубликован" : "черновик"));
      main.appendChild(title);

      var d = site.data || {};
      var meta = [d.phone, d.address].filter(function (x) { return x && String(x).trim(); }).join(" · ");
      main.appendChild(el("div", "site-row-meta", meta || "—"));

      var link = el("a", "site-row-url", siteUrl(site.slug));
      link.href = siteUrl(site.slug);
      link.target = "_blank";
      link.rel = "noopener";
      main.appendChild(link);
      li.appendChild(main);

      var actions = el("div", "site-row-actions");
      var editBtn = el("button", "btn btn-ghost btn-sm", "Править");
      editBtn.type = "button";
      editBtn.addEventListener("click", function () {
        selectSite(site.slug);
        activateTab("bookings");
      });
      actions.appendChild(editBtn);

      if (currentRole === "master") {
        var pubBtn = el("button", "btn btn-ghost btn-sm", site.published ? "Скрыть" : "Опубликовать");
        pubBtn.type = "button";
        pubBtn.addEventListener("click", function () {
          togglePublished(site.slug, !site.published);
        });
        actions.appendChild(pubBtn);

        {
          var delBtn = el("button", "btn btn-ghost btn-sm", "Удалить");
          delBtn.type = "button";
          delBtn.addEventListener("click", function () {
            if (!confirm("Удалить сайт «" + siteLabel(site) + "»? Вместе с ним удалятся его заявки. Отменить нельзя.")) return;
            Backend.admin.deleteSite(site.slug).then(function (res) {
              if (res.status === 401) { onUnauthorized(); return; }
              if (!res.ok) { alert(apiError(res, "Не удалось удалить сайт.")); return; }
              sitesList = sitesList.filter(function (x) { return x.slug !== site.slug; });
              renderSites();
              fillCopySelect();
              if (currentSlug === site.slug) clearSiteSelection("Сайт удалён. Выберите другой сайт.");
            }).catch(function () { alert(offlineError()); });
          });
          actions.appendChild(delBtn);
        }
      }

      li.appendChild(actions);
      ul.appendChild(li);
    });
  }

  function fillCopySelect() {
    var sel = $("new-copy");
    if (!sel) return;
    var keep = sel.value;
    sel.textContent = "";
    var blank = el("option", "", "Услуги из шаблона, тексты пустые");
    blank.value = "__blank";
    sel.appendChild(blank);
    sitesList.forEach(function (site) {
      var opt = el("option", "", "Копия: " + siteLabel(site));
      opt.value = site.slug;
      sel.appendChild(opt);
    });
    if (keep && sel.querySelector('option[value="' + keep + '"]')) sel.value = keep;
    else sel.value = "__blank";
  }

  function loadSites() {
    return Backend.admin.sites().then(function (res) {
      if (res.status === 401) { onUnauthorized(); return false; }
      if (!res.ok) {
        alert(apiError(res, "Не удалось загрузить список сайтов."));
        return false;
      }
      sitesList = res.data.sites || [];
      currentRole = sitesList.some(function (s) { return s.role === "master"; }) ? "master" : "owner";
      if (currentSlug && !findSite(currentSlug)) {
        clearSiteSelection("Доступ к выбранному сайту больше не выдан. Выберите другой сайт.");
        /* Остался один сайт — выбора нет, открываем его. */
        if (sitesList.length === 1) selectSite(sitesList[0].slug);
      }
      $("tab-btn-sites").hidden = currentRole !== "master";
      $("site-bar").hidden = sitesList.length === 0;
      $("site-select").hidden = sitesList.length < 2;
      fillCopySelect();
      renderSites();

      if (!sitesList.length) {
        clearSiteSelection("У вас пока нет доступа ни к одному сайту. Если доступ отключили, обратитесь к владельцу платформы.");
      }
      return true;
    }).catch(function () {
      alert(offlineError());
      return false;
    });
  }

  function clearSiteSelection(message) {
    siteSelectionSeq++;
    currentSlug = "";
    state = {
      name: "", tagline: "", phone: "", address: "", hours: "",
      telegram: "", gis: "", accent: DEFAULTS.accent, hero: "", services: []
    };
    applyAccent(DEFAULTS.accent);

    var sel = $("site-select");
    if (sel) {
      sel.textContent = "";
      var placeholder = el("option", "", "Выберите сайт");
      placeholder.value = "";
      sel.appendChild(placeholder);
      sitesList.forEach(function (site) {
        var opt = el("option", "", siteLabel(site));
        opt.value = site.slug;
        sel.appendChild(opt);
      });
      sel.value = "";
      sel.hidden = sitesList.length === 0;
    }
    $("site-bar").hidden = sitesList.length === 0;

    var messageEl = $("site-selection-message");
    if (messageEl) {
      messageEl.textContent = message || "";
      messageEl.hidden = !message;
    }

    var brandEls = document.querySelectorAll(".admin-brand");
    for (var bi = 0; bi < brandEls.length; bi++) {
      var brandName = brandEls[bi].querySelector(".admin-brand-name") || brandEls[bi];
      brandName.textContent = "Автосервис";
    }
    var pub = $("publish-btn");
    if (pub) pub.hidden = true;
    var siteLink = $("site-link");
    if (siteLink) siteLink.removeAttribute("href");
    var status = $("site-status");
    if (status) status.textContent = "";

    var bookings = $("bookings-list");
    if (bookings) bookings.textContent = "";
    var empty = $("bookings-empty");
    if (empty) {
      empty.textContent = message || "Выберите сайт для просмотра заявок.";
      empty.hidden = false;
    }
    var members = $("members-list");
    if (members) members.textContent = "";
    ["site-error", "access-error", "accounts-error", "data-error", "design-error"].forEach(function (id) { showError(id, ""); });
    var inviteOut = $("invite-out");
    if (inviteOut) inviteOut.hidden = true;
    $("invite-btn").disabled = true;
    $("bind-btn").disabled = true;
    $("bind-email").disabled = true;
    var accounts = $("accounts-box");
    if (accounts) accounts.hidden = currentRole !== "master";

    renderDataForm();
    renderDesignForm();
    renderServiceEditors();
    activateTab(currentRole === "master" ? "sites" : "access");
    if (currentRole === "master") loadAccounts();
  }

  function selectSite(slug) {
    if (!slug) {
      clearSiteSelection("Выберите сайт, которым хотите управлять.");
      return;
    }
    var site = findSite(slug);
    if (!site) {
      clearSiteSelection("Сайт «" + String(slug || "") + "» не найден среди доступных аккаунту. Выберите сайт из списка.");
      return;
    }
    currentSlug = site.slug;
    try { localStorage.setItem("garant:last-site", site.slug); } catch (e) {}
    currentRole = site.role === "master" ? "master" : "owner";
    /* Список сайтов уже содержит оформление: красим панель сразу, не
       дожидаясь ответа с настройками. */
    applyAccent((site.data && site.data.accent) || DEFAULTS.accent);
    var selectionSeq = ++siteSelectionSeq;
    $("tab-btn-sites").hidden = currentRole !== "master";
    var messageEl = $("site-selection-message");
    if (messageEl) { messageEl.textContent = ""; messageEl.hidden = true; }
    $("site-bar").hidden = false;

    var sel = $("site-select");
    sel.textContent = "";
    sitesList.forEach(function (s) {
      var opt = el("option", "", siteLabel(s));
      opt.value = s.slug;
      sel.appendChild(opt);
    });

    updateSiteBar();
    showError("site-error", "");
    showError("access-error", "");
    $("invite-out").hidden = true;

    renderDataForm();
    renderDesignForm();
    renderServiceEditors();
    loadSettings(site.slug, selectionSeq).then(function (ok) {
      if (selectionSeq !== siteSelectionSeq || currentSlug !== site.slug) return;
      if (!ok) {
        showError("data-error", "Не удалось загрузить настройки сайта. Обновите страницу.");
        return;
      }
      renderDataForm();
      renderDesignForm();
      renderServiceEditors();
    });
    loadBookings(site.slug, selectionSeq);
    loadMembers(site.slug, selectionSeq);
    loadAccounts();
  }

  /* ---------- Главный админ: аккаунты платформы ---------- */
  function accountError(res, fallback) {
    var text = res && res.data && res.data.message ? res.data.message : fallback;
    showError("accounts-error", text || "Не удалось выполнить действие.");
  }

  function loadAccounts() {
    var box = $("accounts-box");
    if (!box) return;
    if (currentRole !== "master") { box.hidden = true; return; }
    box.hidden = false;
    Backend.admin.accounts().then(function (res) {
      if (res.status === 401) { onUnauthorized(); return; }
      if (!res.ok) { accountError(res, "Не удалось загрузить аккаунты."); return; }
      showError("accounts-error", "");
      renderAccounts(res.data.accounts || []);
    }).catch(function () {
      showError("accounts-error", offlineError());
    });
  }

  function renderAccounts(list) {
    var ul = $("accounts-list");
    if (!ul) return;
    ul.textContent = "";
    if (!list.length) {
      ul.appendChild(el("li", "member-empty", "Аккаунтов пока нет."));
      return;
    }
    var me = Backend.auth.email();
    list.forEach(function (acc) {
      var mine = acc.master || acc.email === me;
      var li = el("li", "account-row" + (acc.blocked ? " is-blocked" : ""));

      var main = el("div", "account-main");
      var title = el("div", "account-title");
      title.appendChild(el("strong", "account-email", acc.email));
      if (acc.email === me) title.appendChild(el("span", "site-badge", "это вы"));
      if (acc.master) title.appendChild(el("span", "site-badge is-master", "главный админ"));
      if (acc.blocked) title.appendChild(el("span", "site-badge is-blocked", "заблокирован"));
      main.appendChild(title);

      var sites = Array.isArray(acc.sites) ? acc.sites : [];
      var meta = el("div", "account-sites");
      if (!sites.length) {
        meta.appendChild(el("span", "account-no-sites", "Нет доступа к сайтам"));
      } else {
        sites.forEach(function (slug) {
          var chip = el("span", "account-site");
          chip.appendChild(el("span", "", slug));
          if (!mine) {
            var x = el("button", "account-site-x", "×");
            x.type = "button";
            x.title = "Отозвать доступ к «" + slug + "»";
            x.setAttribute("aria-label", x.title);
            x.addEventListener("click", function () {
              if (!confirm("Отозвать доступ к «" + slug + "» у " + acc.email + "?")) return;
              x.disabled = true;
              Backend.admin.revokeSiteAccess(acc.email, slug).then(function (res) {
                if (res.status === 401) { onUnauthorized(); return; }
                if (!res.ok) { x.disabled = false; accountError(res, "Не удалось отозвать доступ."); return; }
                loadAccounts();
                loadMembers();
              }).catch(function () {
                x.disabled = false;
                showError("accounts-error", offlineError());
              });
            });
            chip.appendChild(x);
          }
          meta.appendChild(chip);
        });
      }
      main.appendChild(meta);
      li.appendChild(main);

      if (mine) { ul.appendChild(li); return; }

      var actions = el("div", "account-actions");
      var block = el("button", "btn btn-ghost btn-sm", acc.blocked ? "Включить доступ" : "Отключить доступ");
      block.type = "button";
      block.addEventListener("click", function () {
        var question = acc.blocked
          ? "Вернуть " + acc.email + " доступ к сайтам?"
          : "Отключить " + acc.email + " от всех сайтов? Заявки и данные сохранятся.";
        if (!confirm(question)) return;
        block.disabled = true;
        Backend.admin.blockAccount(acc.email, !acc.blocked).then(function (res) {
          if (res.status === 401) { onUnauthorized(); return; }
          if (!res.ok) { block.disabled = false; accountError(res, "Не удалось изменить доступ."); return; }
          loadAccounts();
          loadMembers();
        }).catch(function () {
          block.disabled = false;
          showError("accounts-error", offlineError());
        });
      });
      actions.appendChild(block);

      if (sites.length) {
        var all = el("button", "btn btn-ghost btn-sm", "Снять все доступы");
        all.type = "button";
        all.addEventListener("click", function () {
          if (!confirm("Снять доступ ко всем сайтам у " + acc.email + "?")) return;
          all.disabled = true;
          Backend.admin.revokeSiteAccess(acc.email, null).then(function (res) {
            if (res.status === 401) { onUnauthorized(); return; }
            if (!res.ok) { all.disabled = false; accountError(res, "Не удалось отозвать доступы."); return; }
            loadAccounts();
            loadMembers();
          }).catch(function () {
            all.disabled = false;
            showError("accounts-error", offlineError());
          });
        });
        actions.appendChild(all);
      }

      var del = el("button", "btn btn-danger btn-sm", "Удалить");
      del.type = "button";
      del.addEventListener("click", function () {
        if (!confirm("Удалить аккаунт " + acc.email + "? Доступ пропадёт сразу.")) return;
        if (!confirm("Это необратимо: учётка и её доступы удаляются навсегда. Точно удалить?")) return;
        del.disabled = true;
        Backend.admin.deleteAccount(acc.email).then(function (res) {
          if (res.status === 401) { onUnauthorized(); return; }
          if (!res.ok) { del.disabled = false; accountError(res, "Не удалось удалить аккаунт."); return; }
          loadAccounts();
          loadMembers();
        }).catch(function () {
          del.disabled = false;
          showError("accounts-error", offlineError());
        });
      });
      actions.appendChild(del);

      li.appendChild(actions);
      ul.appendChild(li);
    });
  }

  function togglePublished(slug, published) {
    if (!published && !confirm("Скрыть сайт? Он перестанет открываться для клиентов, заявки сохранятся.")) return;
    Backend.admin.setPublished(slug, published).then(function (res) {
      if (res.status === 401) { onUnauthorized(); return; }
      if (!res.ok) { alert(apiError(res, "Не удалось изменить публикацию.")); return; }
      var site = findSite(slug);
      if (site) site.published = published;
      renderSites();
      if (site) updateSiteBar();
      fillCopySelect();
    }).catch(function () { alert(offlineError()); });
  }

  function loadMembers(siteSlug, selectionSeq) {
    var slug = siteSlug || currentSlug;
    var seq = selectionSeq == null ? siteSelectionSeq : selectionSeq;
    var ul = $("members-list");
    if (!ul || !slug) return;
    Backend.admin.members(slug).then(function (res) {
      if (seq !== siteSelectionSeq || slug !== currentSlug) return;
      ul.textContent = "";
      if (!res.ok) return;
      var list = res.data.members || [];
      if (!list.length) {
        ul.appendChild(el("li", "member-empty", "Доступ пока никому не выдан."));
        return;
      }
      list.forEach(function (m) {
        var li = el("li", "member-row");
        li.appendChild(el("span", "", m.email));
        if (currentRole === "master") {
          var rm = el("button", "btn btn-ghost btn-sm", "Снять");
          rm.type = "button";
          rm.addEventListener("click", function () {
            if (!confirm("Снять доступ у " + m.email + "?")) return;
            Backend.admin.removeMember(currentSlug, m.email).then(function (r) {
              if (!r.ok) { alert(apiError(r, "Не удалось снять доступ.")); return; }
              loadMembers();
            }).catch(function () { alert(offlineError()); });
          });
          li.appendChild(rm);
        }
        ul.appendChild(li);
      });
    }).catch(function () {});
  }

  $("site-select").addEventListener("change", function () {
    selectSite(this.value);
  });

  $("publish-btn").addEventListener("click", function () {
    var site = findSite(currentSlug);
    if (!site) return;
    togglePublished(site.slug, !site.published);
  });

  $("refresh-sites").addEventListener("click", function () {
    var btn = this;
    btn.disabled = true;
    loadSites().then(function () { btn.disabled = false; });
  });

  var accountsRefresh = $("accounts-refresh");
  if (accountsRefresh) {
    accountsRefresh.addEventListener("click", function () { loadAccounts(); });
  }

  $("invite-btn").addEventListener("click", function () {
    if (!currentSlug) return;
    var btn = this;
    var emailInput = $("invite-email");
    var email = emailInput ? emailInput.value.trim() : "";
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      showError("access-error", "Проверьте email владельца.");
      return;
    }
    btn.disabled = true;
    Backend.admin.invite(currentSlug, email).then(function (res) {
      btn.disabled = false;
      if (res.status === 401) { onUnauthorized(); return; }
      if (!res.ok) { showError("access-error", apiError(res, "Не удалось создать приглашение.")); return; }
      var link = location.origin + "/claim.html?t=" + res.data.token;
      var out = $("invite-out");
      out.hidden = false;
      out.textContent = "";
      out.appendChild(el("span", "invite-label", "Одноразовая ссылка для владельца: "));
      var a = el("a", "invite-link", link);
      a.href = link;
      out.appendChild(a);
      var copy = el("button", "btn btn-ghost btn-sm", "Скопировать");
      copy.type = "button";
      copy.addEventListener("click", function () {
        var done = function () { copy.textContent = "Скопировано"; };
        if (navigator.clipboard) navigator.clipboard.writeText(link).then(done, done);
        else done();
      });
      out.appendChild(copy);
    }).catch(function () {
      btn.disabled = false;
      showError("access-error", offlineError());
    });
  });

  $("bind-form").addEventListener("submit", function (e) {
    e.preventDefault();
    if (!currentSlug) return;
    var email = ($("bind-email").value || "").trim();
    if (!email) { showError("access-error", "Введите email."); return; }
    Backend.admin.bindEmail(currentSlug, email).then(function (res) {
      if (res.status === 401) { onUnauthorized(); return; }
      if (!res.ok) { showError("access-error", apiError(res, "Не удалось выдать доступ.")); return; }
      showError("access-error", "");
      $("bind-email").value = "";
      loadMembers();
    }).catch(function () { showError("access-error", offlineError()); });
  });

  $("site-form").addEventListener("submit", function (e) {
    e.preventDefault();
    var slug = ($("new-slug").value || "").trim().toLowerCase();
    var name = ($("new-name").value || "").trim();
    if (!/^[a-z0-9][a-z0-9-]{1,38}$/.test(slug)) {
      showError("site-error", "Адрес: латиница, цифры и дефис, 2–39 символов. Например go-serves.");
      return;
    }
    if (!name) { showError("site-error", "Введите название автосервиса."); return; }

    var source = $("new-copy").value;
    var base = clone(DEFAULTS);
    if (source !== "__blank") {
      var src = findSite(source);
      if (src) base = clone(src.data || DEFAULTS);
    } else {
      base.name = "";
      base.tagline = "";
      base.phone = "";
      base.address = "";
      base.hours = "";
    }
    base.name = name;
    var phone = ($("new-phone").value || "").trim();
    var address = ($("new-address").value || "").trim();
    var hours = ($("new-hours").value || "").trim();
    if (phone) base.phone = phone;
    if (address) base.address = address;
    if (hours) base.hours = hours;

    var published = $("new-published").checked;
    var btn = $("create-site");
    btn.disabled = true;
    showError("site-error", "");
    Backend.admin.createSite({ slug: slug, settings: base, published: published }).then(function (res) {
      btn.disabled = false;
      if (res.status === 401) { onUnauthorized(); return; }
      if (!res.ok) { showError("site-error", apiError(res, "Не удалось создать сайт.")); return; }
      showStatus($("create-status"));
      $("site-form").reset();
      sitesList.push({ slug: slug, published: published, data: base, role: "master" });
      renderSites();
      fillCopySelect();
      selectSite(slug);
    }).catch(function () {
      btn.disabled = false;
      showError("site-error", offlineError());
    });
  });

  /* ---------- Авторизация ---------- */
  function showAuth() {
    $("admin-app").hidden = true;
    $("auth-screen").hidden = false;
    $("login-form").hidden = false;
    $("forgot-form").hidden = true;
    $("reset-form").hidden = true;
    var target = $("login-email") || $("login-pass");
    if (target) target.focus({ preventScroll: true });
  }

  function showForgotForm() {
    $("admin-app").hidden = true;
    $("auth-screen").hidden = false;
    $("login-form").hidden = true;
    $("reset-form").hidden = true;
    $("forgot-form").hidden = false;
    var email = $("forgot-email");
    if (email) {
      if (!email.value) email.value = $("login-email").value || "";
      email.focus({ preventScroll: true });
    }
  }

  /* По ссылке из письма Supabase возвращает сессию с type=recovery:
     показываем форму нового пароля вместо панели. */
  function showResetForm() {
    $("admin-app").hidden = true;
    $("auth-screen").hidden = false;
    $("login-form").hidden = true;
    $("forgot-form").hidden = true;
    $("reset-form").hidden = false;
    var pass = $("reset-pass");
    if (pass) pass.focus({ preventScroll: true });
  }

  /* Настройки живут на сервере: без этой загрузки формы показали бы
     дефолты и сохранение затёрло бы реальные услуги. */
  function loadSettings(siteSlug, selectionSeq) {
    var slug = siteSlug || currentSlug;
    var seq = selectionSeq == null ? siteSelectionSeq : selectionSeq;
    if (!slug) return Promise.resolve(false);
    return Backend.admin.getSettings(slug).then(function (res) {
      if (seq !== siteSelectionSeq || slug !== currentSlug) return false;
      if (res.status === 401) { onUnauthorized(); return false; }
      if (res.ok && res.data) state = withDefaults(res.data.settings);
      return res.ok;
    }).catch(function () {
      return false;
    });
  }

  function showAdmin() {
    $("auth-screen").hidden = true;
    $("admin-app").hidden = false;
    renderDataForm();
    renderDesignForm();
    renderServiceEditors();
    activateTab("bookings");
    loadSites().then(function (ok) {
      if (!ok) return;
      var params = new URLSearchParams(location.search);
      var hasRequestedSite = params.has("s");
      var wanted = params.get("s") || "";
      if (hasRequestedSite) {
        var requested = findSite(wanted);
        if (requested) selectSite(requested.slug);
        else clearSiteSelection("Нет доступа к сайту «" + wanted + "». Выберите сайт, к которому у вас есть доступ.");
      } else if (sitesList.length === 1) {
        selectSite(sitesList[0].slug);
      } else if (!sitesList.length) {
        clearSiteSelection("У вас пока нет доступа ни к одному сайту. Обратитесь к владельцу платформы.");
      } else {
        /* Установленное приложение открывается без ?s. Вспоминаем сайт,
           который выбирали в прошлый раз, иначе каждый запуск начинался
           бы с пустой панели и «мёртвого» меню. */
        var remembered = "";
        try { remembered = localStorage.getItem("garant:last-site") || ""; } catch (e) {}
        if (remembered && findSite(remembered)) {
          selectSite(remembered);
        } else {
          clearSiteSelection("Выберите сайт, которым хотите управлять.");
        }
      }
    });
  }

  $("login-form").addEventListener("submit", function (e) {
    e.preventDefault();
    var email = ($("login-email").value || "").trim();
    var password = $("login-pass").value;
    if (!email) { showError("login-error", "Введите email."); return; }
    if (!password) { showError("login-error", "Введите пароль."); return; }

    var btn = this.querySelector('button[type="submit"]');
    if (btn) btn.disabled = true;
    Backend.auth.signIn(email, password).then(function (res) {
      if (btn) btn.disabled = false;
      if (res.ok) {
        $("login-form").reset();
        showError("login-error", "");
        try { sessionStorage.removeItem("garant:recovery"); } catch (e) {}
        showAdmin();
        return;
      }
      showError("login-error", apiError(res, "Неверный email или пароль."));
    }).catch(function () {
      if (btn) btn.disabled = false;
      showError("login-error", offlineError());
    });
  });

  $("logout-btn").addEventListener("click", function () {
    Backend.auth.signOut().then(function () {
      showAuth();
    }).catch(function () {
      showAuth();
    });
  });

  $("forgot-btn").addEventListener("click", function () {
    showError("forgot-error", "");
    $("forgot-status").textContent = "";
    showForgotForm();
  });

  $("forgot-back").addEventListener("click", function () {
    showError("forgot-error", "");
    $("forgot-status").textContent = "";
    showAuth();
  });

  $("forgot-form").addEventListener("submit", function (e) {
    e.preventDefault();
    var email = ($("forgot-email").value || "").trim();
    showError("forgot-error", "");
    $("forgot-status").textContent = "";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      showError("forgot-error", "Проверьте email.");
      return;
    }
    var btn = this.querySelector('button[type="submit"]');
    if (btn) btn.disabled = true;
    Backend.auth.requestPasswordReset(email, location.origin + "/admin.html").then(function (res) {
      if (btn) btn.disabled = false;
      if (!res.ok) {
        showError("forgot-error", apiError(res, "Не удалось отправить письмо."));
        return;
      }
      showStatus("forgot-status", "Письмо отправлено. Проверьте почту.", 6000);
    }).catch(function () {
      if (btn) btn.disabled = false;
      showError("forgot-error", offlineError());
    });
  });

  $("reset-form").addEventListener("submit", function (e) {
    e.preventDefault();
    var pass = $("reset-pass").value;
    var pass2 = $("reset-pass2").value;
    showError("reset-error", "");
    if (pass.length < PASSWORD_MIN) {
      showError("reset-error", "Пароль короче " + PASSWORD_MIN + " символов.");
      return;
    }
    if (pass !== pass2) {
      showError("reset-error", "Пароли не совпадают.");
      return;
    }
    var btn = this.querySelector('button[type="submit"]');
    if (btn) btn.disabled = true;
    Backend.auth.setPassword(pass).then(function (res) {
      if (btn) btn.disabled = false;
      if (!res.ok) {
        showError("reset-error", apiError(res, "Не удалось сохранить пароль."));
        return;
      }
      $("reset-form").reset();
      try { sessionStorage.removeItem("garant:recovery"); } catch (e) {}
      showAdmin();
    }).catch(function () {
      if (btn) btn.disabled = false;
      showError("reset-error", offlineError());
    });
  });

  /* ---------- Установка панели как приложения ---------- */
  var adminInstallPrompt = null;
  var adminInstallBtns = [$("admin-install-btn"), $("admin-install-auth")].filter(Boolean);
  var adminInstallHint = $("admin-install-hint");
  var standalone = false;
  try {
    standalone = (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches)
      || navigator.standalone === true;
  } catch (e) {}
  var isIos = /iPad|iPhone|iPod/.test(navigator.userAgent);

  function showInstallUi(show) {
    adminInstallBtns.forEach(function (btn) { btn.hidden = !show; });
  }

  window.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault();
    adminInstallPrompt = e;
    showInstallUi(true);
  });

  window.addEventListener("appinstalled", function () {
    adminInstallPrompt = null;
    showInstallUi(false);
    if (adminInstallHint) adminInstallHint.hidden = true;
  });

  adminInstallBtns.forEach(function (btn) {
    btn.addEventListener("click", function () {
      if (!adminInstallPrompt) {
        if (adminInstallHint) adminInstallHint.hidden = false;
        return;
      }
      adminInstallPrompt.prompt();
      adminInstallPrompt.userChoice.then(function () {
        adminInstallPrompt = null;
        showInstallUi(false);
      });
    });
  });

  /* Safari не умеет beforeinstallprompt — показываем инструкцию. */
  if (isIos && !standalone) {
    showInstallUi(true);
    if (adminInstallHint) adminInstallHint.hidden = false;
  }

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(function () {});
  }

  /* ---------- Инициализация ---------- */
  /* Ссылка подтверждения почты может вернуть в панель: токен во фрагменте
     принимаем до проверки сессии, иначе человек увидит форму входа. */
  var recoveryLink = false;
  try {
    recoveryLink = new URLSearchParams(String(location.hash || "").replace(/^#/, "")).get("type") === "recovery";
  } catch (e) {}

  Backend.auth.adoptFromUrl().then(function (adopted) {
    if (adopted && recoveryLink) {
      try { sessionStorage.setItem("garant:recovery", "1"); } catch (e) {}
      showResetForm();
      return null;
    }
    if (adopted) return null;
    return Backend.auth.me();
  }).then(function (res) {
    if (!res) { showAdmin(); return; }
    if (res.ok && res.data && res.data.authenticated) {
      var pendingReset = false;
      try { pendingReset = sessionStorage.getItem("garant:recovery") === "1"; } catch (e) {}
      if (pendingReset) { showResetForm(); return; }
      showAdmin();
      return;
    }
    showAuth();
    if (!Backend.configured()) {
      showError("login-error", "Сервис ещё не подключён: проверьте настройки в backend-config.js.");
    } else if (res.data && res.data.offline) {
      showError("login-error", "Нет связи с сервером. Проверьте интернет.");
    }
  });
})();
