/* Сайт автосервиса — app-shell PWA: экраны, запись, настройки с сервера. */
(function () {
  "use strict";

  /* На GitHub Pages нельзя выставить X-Frame-Options, поэтому не даём
     встроить страницу в чужой iframe. */
  if (window.top !== window.self) {
    try { window.top.location.replace(window.self.location.href); } catch (e) { /* cross-origin */ }
    document.documentElement.style.visibility = "hidden";
  }

  var CLIENT_KEY = "garant:client";
  var LEGACY_KEYS = ["garant:bookings", "avtomasterskaya:bookings", "garant:settings", "garant:pass"];

  /* ---------- Дефолты (совпадают с разметкой) ---------- */
  /* Нейтральный каркас: ни названия, ни телефона, ни услуг. Всё, что
     видит посетитель, приходит из данных сайта в базе. */
  var DEFAULTS = {
    name: "Автосервис",
    tagline: "",
    phone: "",
    address: "",
    hours: "",
    telegram: "",
    gis: "",
    accent: "#ff5a1f",
    hero: "",
    services: []
  };

  var SCREENS = ["zapis", "uslugi", "kontakty", "zapisi"];
  var SCREEN_TITLES = {
    zapis: "Запись",
    uslugi: "Услуги",
    kontakty: "Контакты",
    zapisi: "Мои записи"
  };

  function $(id) { return document.getElementById(id); }
  function setText(id, text) { var el = $(id); if (el) el.textContent = text || ""; }
  /* Поле без данных не показываем: пустые строки и иконки хуже, чем их нет. */
  function toggle(id, on) { var el = $(id); if (el) el.hidden = !on; }
  function setHref(id, href) { var el = $(id); if (el) el.setAttribute("href", href); }

  /* ---------- Состояние с сервера ---------- */
  var state = { taken: [], today: null, days: 14, published: true };
  var myBookings = [];
  var bookingBusy = false;
  var booted = false;

  /* Ключ устройства — не персональные данные. По нему сервер отдаёт только
     заявки, созданные с этого браузера. Очистка данных сайта его сбросит. */
  function makeClientId() {
    try {
      var bytes = new Uint8Array(24);
      crypto.getRandomValues(bytes);
      var binary = "";
      for (var i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
      return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    } catch (e) {
      return "c" + Date.now().toString(36) + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
    }
  }

  function clientId() {
    var saved = "";
    try { saved = localStorage.getItem(CLIENT_KEY) || ""; } catch (e) {}
    if (/^[A-Za-z0-9_-]{20,100}$/.test(saved)) return saved;
    var id = makeClientId();
    try { localStorage.setItem(CLIENT_KEY, id); } catch (e) {}
    return id;
  }

  /* Данные живут в Supabase: страница статическая и годится для GitHub Pages. */
  var Backend = window.GarantBackend;
  /* Адрес вида /garant-avto/ запоминаем один раз: <base href="/"> в 404.html
     и replaceState при смене экрана могут переписать location, а запросы
     должны всегда идти к тому сайту, который открыли. */
  var SITE_SLUG = Backend.slug();

  function loadConfig() {
    return Backend.config(SITE_SLUG).then(function (res) {
      if (res.ok && res.data) {
        state.today = typeof res.data.today === "string" ? res.data.today : null;
        state.days = Number(res.data.days) || 14;
        state.taken = Array.isArray(res.data.taken) ? res.data.taken : [];
        state.published = res.data.published !== false;
        loaded = true;
        applySettings(res.data.settings || {});
        buildDays();
      } else if (res.data && res.data.code === "site_not_found") {
        /* Нет сайта и черновик для постороннего — одно и то же сообщение. */
        showPlainStub();
      }
      document.documentElement.setAttribute("data-config", "ready");
      return res.ok;
    }).catch(function () {
      document.documentElement.setAttribute("data-config", "ready");
      return false;
    });
  }

  /* Корень домена — не сайт: оставляем на странице только текст. */
  function showPlainStub() {
    var stub = $("stub-page");
    if (stub) {
      Array.prototype.forEach.call(document.body.children, function (el) {
        if (el !== stub) el.hidden = true;
      });
      stub.hidden = false;
    }
    document.title = "Такого сайта нет";
  }

  /* Ответы на запросы списка приходят в произвольном порядке: применяем
     только самый свежий, иначе отменённая заявка «воскресает» в списке. */
  var bookingsSeq = 0;

  function loadMyBookings() {
    if (!SITE_SLUG) return Promise.resolve();
    var seq = ++bookingsSeq;
    return Backend.myBookings(SITE_SLUG, clientId()).then(function (res) {
      if (seq !== bookingsSeq) return;
      if (res.ok && res.data && Array.isArray(res.data.bookings)) {
        myBookings = res.data.bookings;
      }
      renderBookings();
    }).catch(function () {
      if (seq !== bookingsSeq) return;
      renderBookings();
    });
  }

  /* ---------- Валидация значений ---------- */
  function isSafeHref(v) {
    if (typeof v !== "string") return false;
    var s = v.trim().toLowerCase();
    return s.indexOf("http://") === 0 || s.indexOf("https://") === 0;
  }
  function isSafeImageSrc(v) {
    if (typeof v !== "string") return false;
    var s = v.trim().toLowerCase();
    if (s.indexOf("javascript:") === 0) return false;
    if (s.indexOf("data:") === 0) return s.indexOf("data:image/") === 0;
    return true;
  }
  /* Фото хранится как "assets/…": на странице /<slug>/ такой путь искался
     бы внутри слага. Ведём его от корня домена. */
  function imageHref(v) {
    var s = String(v || "").trim();
    return s.indexOf("assets/") === 0 ? "/" + s : s;
  }
  function isSafeColor(v) {
    return typeof v === "string" && /^#[0-9a-fA-F]{3,8}$/.test(v.trim());
  }
  function telHref(phone) {
    var digits = String(phone || "").replace(/[^\d+]/g, "");
    return "tel:" + digits;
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
  function darken(hex, amount) {
    var c = hexToRgb(hex);
    if (!c) return hex;
    var r = Math.max(0, Math.round(c.r * (1 - amount)));
    var g = Math.max(0, Math.round(c.g * (1 - amount)));
    var b = Math.max(0, Math.round(c.b * (1 - amount)));
    return "#" + [r, g, b].map(function (n) {
      return n.toString(16).padStart(2, "0");
    }).join("");
  }
  function linearChannel(value) {
    var v = value / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  }
  /* Текст поверх акцента: на светлом — тёмный, на тёмном — белый.
     Тёмный чернильный цвет выводим из самого акцента, чтобы он был
     в тон (у оранжевого — коричневатый, у синего — тёмно-синий). */
  function inkFor(hex, rgb) {
    var lum = 0.2126 * linearChannel(rgb.r) + 0.7152 * linearChannel(rgb.g) + 0.0722 * linearChannel(rgb.b);
    var ink = darken(hex, 0.88);
    var inkRgb = hexToRgb(ink);
    var inkLum = inkRgb
      ? 0.2126 * linearChannel(inkRgb.r) + 0.7152 * linearChannel(inkRgb.g) + 0.0722 * linearChannel(inkRgb.b)
      : 0.005;
    var onWhite = 1.05 / (lum + 0.05);
    var onInk = (lum + 0.05) / (inkLum + 0.05);
    return onWhite > onInk ? "#ffffff" : ink;
  }

  /* ---------- Экраны ---------- */
  var navEls = Array.prototype.slice.call(document.querySelectorAll("[data-nav]"));
  var screens = {};
  SCREENS.forEach(function (name) { screens[name] = $("screen-" + name); });
  var brand = DEFAULTS.name;
  /* Пока данные сайта не пришли, заголовок вкладки не трогаем: иначе на
     чужом адресе мелькнёт чужой бренд. */
  var loaded = false;

  function currentScreenName() {
    var name = (location.hash || "").replace("#", "");
    return SCREENS.indexOf(name) === -1 ? "zapis" : name;
  }

  function showScreen(name, opts) {
    opts = opts || {};
    if (SCREENS.indexOf(name) === -1) name = "zapis";

    SCREENS.forEach(function (n) {
      if (screens[n]) screens[n].hidden = n !== name;
    });

    navEls.forEach(function (el) {
      var on = el.getAttribute("data-nav") === name;
      el.classList.toggle("is-active", on);
      if (on) el.setAttribute("aria-current", "page");
      else el.removeAttribute("aria-current");
    });

    document.body.setAttribute("data-screen", name);
    if (loaded) document.title = SCREEN_TITLES[name] + " · " + brand;

    if (opts.hash !== false && location.hash !== "#" + name) {
      try { history.replaceState(null, "", location.pathname + location.search + "#" + name); } catch (e) { location.hash = name; }
    }
    if (opts.scroll !== false) window.scrollTo(0, 0);
    if (opts.focus && screens[name]) screens[name].focus({ preventScroll: true });
    if (name === "zapisi" && booted) loadMyBookings();
  }

  navEls.forEach(function (el) {
    el.addEventListener("click", function (e) {
      var href = el.getAttribute("href") || "";
      if (el.tagName === "A" && href.charAt(0) === "#") e.preventDefault();
      showScreen(el.getAttribute("data-nav"), { focus: true });
    });
  });

  window.addEventListener("hashchange", function () {
    showScreen(currentScreenName(), { hash: false });
  });

  /* ---------- Цвет акцента и бренд ---------- */
  function applyAccent(color) {
    var root = document.documentElement.style;
    root.setProperty("--accent", color);
    root.setProperty("--accent-hover", lighten(color, 0.15));
    root.setProperty("--accent-light", lighten(color, 0.24));
    root.setProperty("--accent-deep", darken(color, 0.16));
    var rgb = hexToRgb(color);
    if (rgb) {
      root.setProperty("--accent-rgb", rgb.r + ", " + rgb.g + ", " + rgb.b);
      root.setProperty("--accent-soft", "rgba(" + rgb.r + ", " + rgb.g + ", " + rgb.b + ", 0.13)");
      root.setProperty("--accent-ink", inkFor(color, rgb));
    }
    if (window.GarantTheme) {
      GarantTheme.favicon(color);
      GarantTheme.logo(color);
    }
  }

  function applyBrandName(name) {
    var words = String(name).trim().split(/\s+/).filter(Boolean);
    document.querySelectorAll(".brand-name").forEach(function (el) {
      el.textContent = "";
      var first = words[0] || String(name);
      var rest = words.slice(1).join(" ");
      el.appendChild(document.createTextNode(first + (rest ? " " : "")));
      if (rest) {
        var span = document.createElement("span");
        span.textContent = rest;
        el.appendChild(span);
      }
    });
  }

  /* ---------- Статус «открыто / закрыто» ---------- */
  function applyOpenStatus(hours) {
    var box = $("open-status");
    var label = $("open-status-text");
    if (!box || !label) return;
    label.textContent = hours;

    var m = String(hours || "").match(/(\d{1,2})[:.](\d{2})\s*[–—-]\s*(\d{1,2})[:.](\d{2})/);
    if (!m) return;

    var open = parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
    var close = parseInt(m[3], 10) * 60 + parseInt(m[4], 10);
    var now = new Date();
    var cur = now.getHours() * 60 + now.getMinutes();
    var isOpen = cur >= open && cur < close;

    box.classList.toggle("is-closed", !isOpen);
    if (isOpen) {
      label.textContent = "Открыто до " + m[3] + ":" + m[4];
    } else {
      label.textContent = cur < open
        ? "Закрыто · откроемся в " + m[1] + ":" + m[2]
        : "Закрыто · откроемся завтра в " + m[1] + ":" + m[2];
    }
  }

  /* ---------- Услуги ---------- */
  function renderServices(services) {
    var grid = $("services-grid");
    if (!grid) return;
    grid.textContent = "";

    services.forEach(function (s) {
      var li = document.createElement("li");

      var card = document.createElement("button");
      card.type = "button";
      card.className = "service-card";
      card.setAttribute("aria-label", "Записаться: " + (s.name || "услуга"));

      var media = document.createElement("span");
      media.className = "service-media";
      var photo = isSafeImageSrc(s.photo) ? String(s.photo).trim() : "";
      if (photo) {
        var img = document.createElement("img");
        img.src = imageHref(photo);
        img.alt = "";
        img.loading = "lazy";
        img.decoding = "async";
        media.appendChild(img);
      }
      card.appendChild(media);

      var body = document.createElement("span");
      body.className = "service-body";
      var title = document.createElement("span");
      title.className = "service-title";
      title.textContent = s.name || "";
      var desc = document.createElement("span");
      desc.className = "service-desc";
      desc.textContent = s.desc || "";
      body.appendChild(title);
      body.appendChild(desc);
      card.appendChild(body);

      var price = document.createElement("span");
      price.className = "price";
      price.textContent = s.price || "";
      card.appendChild(price);

      card.addEventListener("click", function () {
        var confirmBox = $("confirm");
        if (confirmBox && !confirmBox.hidden) {
          confirmBox.hidden = true;
          if (form) form.hidden = false;
          buildDays();
        }
        var reasonEl = $("reason");
        if (reasonEl && s.name) {
          var matched = false;
          for (var i = 0; i < reasonEl.options.length; i++) {
            if (reasonEl.options[i].text === s.name) { reasonEl.value = reasonEl.options[i].value; matched = true; break; }
          }
          if (!matched) {
            var opt = document.createElement("option");
            opt.textContent = s.name;
            reasonEl.appendChild(opt);
            reasonEl.value = s.name;
          }
          reasonEl.dispatchEvent(new Event("change", { bubbles: true }));
        }
        showScreen("zapis", { focus: true });
      });

      li.appendChild(card);
      grid.appendChild(li);
    });
  }

  /* ---------- Применение настроек ---------- */
  function renderReasonOptions(services) {
    var select = $("reason");
    if (!select) return;
    var current = select.value;
    select.textContent = "";

    var placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "Выберите услугу";
    placeholder.disabled = true;
    select.appendChild(placeholder);

    (Array.isArray(services) ? services : []).forEach(function (service) {
      if (!service || !service.name) return;
      var option = document.createElement("option");
      option.value = service.name;
      option.textContent = service.name;
      select.appendChild(option);
    });

    var other = document.createElement("option");
    other.value = "other";
    other.textContent = "Другое";
    select.appendChild(other);

    if (current) {
      select.value = current;
      if (!select.value) placeholder.selected = true;
    } else {
      placeholder.selected = true;
    }
    syncReasonOther();
  }

  function applySettings(s) {
    var name = (typeof s.name === "string" && s.name.trim()) ? s.name.trim() : DEFAULTS.name;
    var tagline = (typeof s.tagline === "string" && s.tagline.trim()) ? s.tagline.trim() : DEFAULTS.tagline;
    var phone = (typeof s.phone === "string" && s.phone.trim()) ? s.phone.trim() : DEFAULTS.phone;
    var address = (typeof s.address === "string" && s.address.trim()) ? s.address.trim() : DEFAULTS.address;
    var hours = (typeof s.hours === "string" && s.hours.trim()) ? s.hours.trim() : DEFAULTS.hours;
    var telegram = isSafeHref(s.telegram) ? s.telegram.trim() : DEFAULTS.telegram;
    var gis = isSafeHref(s.gis) ? s.gis.trim() : DEFAULTS.gis;
    var accent = isSafeColor(s.accent) ? s.accent.trim() : DEFAULTS.accent;
    var hero = isSafeImageSrc(s.hero) ? s.hero.trim() : DEFAULTS.hero;

    brand = name;
    document.title = "Запись · " + name;
    applyAccent(accent);
    if (window.GarantTheme && GarantTheme.manifest) {
      GarantTheme.manifest({ slug: SITE_SLUG, name: name, tagline: tagline, accent: accent });
    }
    applyBrandName(name);

    var hasPhone = !!phone;
    var hasAddress = !!address;
    var hasHours = !!hours;

    setText("hero-tagline", tagline);
    toggle("hero-tagline", !!tagline);
    setText("footer-tagline", tagline);
    toggle("footer-tagline", !!tagline);
    setText("footer-copyright-name", name);

    var heroImg = $("hero-photo");
    if (heroImg) {
      if (hero) heroImg.src = imageHref(hero);
      else heroImg.removeAttribute("src");
    }
    toggle("hero-media", !!hero);

    setText("hero-address", address);
    setText("hero-hours", hours);
    setText("contact-address", address);
    setText("contact-hours", hours);
    setText("contact-phone", phone);
    setText("footer-address", address);
    setText("footer-hours", hours);
    setText("footer-phone", phone);
    toggle("hero-address-fact", hasAddress);
    toggle("hero-hours-fact", hasHours);
    toggle("contact-call-btn", hasPhone);
    toggle("contact-gis", hasAddress || !!gis);
    toggle("contact-hours-row", hasHours);
    toggle("footer-address", hasAddress);
    toggle("footer-hours", hasHours);
    toggle("footer-phone", hasPhone);
    toggle("header-phone", hasPhone);
    toggle("open-status", hasHours);
    if (hasHours) applyOpenStatus(hours);

    var tel = telHref(phone);
    setHref("header-phone", tel);
    setHref("contact-call-btn", tel);
    setHref("footer-phone", tel);

    var gisEl = $("contact-gis");
    if (gisEl) {
      if (gis) {
        gisEl.setAttribute("href", gis);
        gisEl.setAttribute("target", "_blank");
        gisEl.setAttribute("rel", "noopener noreferrer");
      } else {
        gisEl.removeAttribute("href");
        gisEl.removeAttribute("target");
        gisEl.removeAttribute("rel");
      }
    }

    ["contact-telegram", "contact-telegram-btn"].forEach(function (id) {
      var el = $(id);
      if (!el) return;
      if (telegram) {
        el.setAttribute("href", telegram);
        el.setAttribute("target", "_blank");
        el.setAttribute("rel", "noopener noreferrer");
        el.hidden = false;
      } else {
        el.removeAttribute("href");
        el.removeAttribute("target");
        el.removeAttribute("rel");
        el.hidden = true;
      }
    });

    var services = Array.isArray(s.services) ? s.services : DEFAULTS.services;
    renderServices(services);
    renderReasonOptions(services);
    toggle("services-grid", services.length > 0);
    toggle("services-note", services.length > 0);
    if (loaded) document.title = SCREEN_TITLES[currentScreenName()] + " · " + brand;
  }

  /* ---------- Телефон ---------- */
  var phoneInput = $("phone");

  function formatPhone(value) {
    var digits = String(value || "").replace(/\D/g, "");
    if (!digits) return "";
    if (digits.charAt(0) === "8") digits = "7" + digits.slice(1);
    if (digits.charAt(0) !== "7") digits = "7" + digits;
    digits = digits.slice(0, 11);
    var out = "+7";
    if (digits.length > 1) out += " (" + digits.slice(1, 4);
    if (digits.length >= 5) out += ") " + digits.slice(4, 7);
    if (digits.length >= 8) out += "-" + digits.slice(7, 9);
    if (digits.length >= 10) out += "-" + digits.slice(9, 11);
    return out;
  }

  function isValidPhone(value) {
    var digits = String(value || "").replace(/\D/g, "");
    if (digits.length && digits[0] === "8") digits = "7" + digits.slice(1);
    return /^7\d{10}$/.test(digits);
  }

  function caretAfterDigits(formatted, target) {
    if (target <= 0) return 0;
    var seen = 0;
    for (var i = 0; i < formatted.length; i++) {
      if (/\d/.test(formatted.charAt(i))) {
        seen++;
        if (seen === target) return i + 1;
      }
    }
    return formatted.length;
  }

  if (phoneInput) {
    phoneInput.addEventListener("input", function () {
      var raw = phoneInput.value;
      var caret = phoneInput.selectionStart == null ? raw.length : phoneInput.selectionStart;
      var rawDigits = raw.replace(/\D/g, "");
      var digitsBefore = raw.slice(0, caret).replace(/\D/g, "").length;
      var prepended = rawDigits.length > 0 && rawDigits.charAt(0) !== "7" && rawDigits.charAt(0) !== "8";

      var formatted = formatPhone(raw);
      phoneInput.value = formatted;
      var pos = caretAfterDigits(formatted, digitsBefore + (prepended ? 1 : 0));
      try { phoneInput.setSelectionRange(pos, pos); } catch (e) {}

      var ok = isValidPhone(formatted) || formatted.replace(/\D/g, "").length === 0;
      phoneInput.setAttribute("aria-invalid", String(!ok));
      var err = $("phone-error");
      if (err) err.hidden = ok;
      phoneInput.classList.toggle("is-invalid", !ok);
    });
  }

  /* ---------- Мои записи ---------- */
  function formatCreated(value) {
    var d = new Date(value);
    if (isNaN(d.getTime())) return "";
    var pad = function (n) { return String(n).padStart(2, "0"); };
    return pad(d.getDate()) + "." + pad(d.getMonth() + 1) + "." + d.getFullYear() + ", " + pad(d.getHours()) + ":" + pad(d.getMinutes());
  }

  function updateBadge() {
    var badge = $("tab-badge");
    if (!badge) return;
    var n = myBookings.length;
    badge.textContent = String(n);
    badge.hidden = n === 0;
  }

  function renderBookings() {
    var wrap = $("my-bookings");
    var empty = $("bookings-empty");
    var listEl = $("booking-list");
    var countEl = $("bookings-count");
    if (!wrap || !listEl) return;

    var list = myBookings.slice().sort(function (a, b) {
      return String(a.iso || "").localeCompare(String(b.iso || ""));
    });

    listEl.textContent = "";

    if (!list.length) {
      wrap.hidden = true;
      if (empty) empty.hidden = false;
      updateBadge();
      return;
    }

    wrap.hidden = false;
    if (empty) empty.hidden = true;
    if (countEl) countEl.textContent = "Записей: " + list.length;

    list.forEach(function (b) {
      var li = document.createElement("li");
      li.className = "booking-item";

      var main = document.createElement("div");
      main.className = "booking-item-main";

      var date = document.createElement("div");
      date.className = "booking-item-date";
      date.textContent = b.label || b.iso || "";

      var meta = document.createElement("div");
      meta.className = "booking-item-meta";
      var reason = document.createElement("span");
      reason.textContent = b.reason || "Заявка";
      meta.appendChild(reason);
      if (b.createdAt) meta.appendChild(document.createTextNode(" · " + formatCreated(b.createdAt)));

      main.appendChild(date);
      main.appendChild(meta);
      li.appendChild(main);

      var del = document.createElement("button");
      del.type = "button";
      del.className = "cancel-btn";
      del.textContent = "Отменить";
      del.addEventListener("click", function () {
        if (!confirm("Удалить заявку на " + (b.label || b.iso) + "?")) return;
        del.disabled = true;
        del.textContent = "Отменяем…";
        Backend.cancelBooking(b.id, clientId()).then(function (res) {
          if (res.ok || res.status === 404) {
            myBookings = myBookings.filter(function (x) { return x.id !== b.id; });
            state.taken = state.taken.filter(function (iso) { return iso !== b.iso; });
            renderBookings();
            buildDays();
            /* Сверяемся с сервером: пока шёл DELETE, мог прийти старый список,
               а занятость дней могла измениться с другого устройства. */
            loadConfig();
            loadMyBookings();
            return;
          }
          del.disabled = false;
          del.textContent = "Отменить";
          alert(res.data && res.data.message ? res.data.message : "Не удалось отменить запись. Попробуйте позже.");
        }).catch(function () {
          del.disabled = false;
          del.textContent = "Отменить";
          alert("Нет связи с сервером. Проверьте интернет и попробуйте снова.");
        });
      });
      li.appendChild(del);

      listEl.appendChild(li);
    });

    updateBadge();
  }

  /* ---------- День-пикер ---------- */
  var WEEKDAYS = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
  var MONTHS = ["янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
  var DAYS_COUNT = 14;

  var daysWrap = $("days");
  var selectedDate = null;

  function isoDate(d) {
    var y = d.getFullYear();
    var m = String(d.getMonth() + 1).padStart(2, "0");
    var day = String(d.getDate()).padStart(2, "0");
    return y + "-" + m + "-" + day;
  }

  function parseIsoDate(iso) {
    var parts = String(iso || "").split("-");
    if (parts.length !== 3) return new Date();
    return new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  }

  function buildDays() {
    if (!daysWrap) return;
    daysWrap.textContent = "";
    selectedDate = null;

    var taken = state.taken || [];
    var frag = document.createDocumentFragment();
    var today = state.today ? parseIsoDate(state.today) : new Date();
    var count = state.days || DAYS_COUNT;

    for (var i = 0; i < count; i++) {
      var d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i);
      var iso = isoDate(d);
      var label = WEEKDAYS[d.getDay()] + ", " + d.getDate() + " " + MONTHS[d.getMonth()];
      var isTaken = taken.indexOf(iso) !== -1;

      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "day" + (i === 0 ? " is-today" : "");
      btn.setAttribute("aria-pressed", "false");
      btn.disabled = isTaken;
      btn.setAttribute("aria-label", label + (isTaken ? ", занят" : ""));
      btn.dataset.iso = iso;
      btn.dataset.label = label;

      var wd = document.createElement("span");
      wd.className = "dow";
      wd.textContent = WEEKDAYS[d.getDay()];
      var num = document.createElement("span");
      num.className = "num";
      num.textContent = String(d.getDate());

      btn.appendChild(wd);
      btn.appendChild(num);

      if (!isTaken) {
        btn.addEventListener("click", function () {
          var active = daysWrap.querySelector('.day[aria-pressed="true"]');
          if (active) active.setAttribute("aria-pressed", "false");
          this.setAttribute("aria-pressed", "true");
          selectedDate = { iso: this.dataset.iso, label: this.dataset.label };
          var err = $("day-error");
          if (err) err.hidden = true;
        });
      }

      frag.appendChild(btn);
    }

    daysWrap.appendChild(frag);
  }

  /* ---------- Отправка формы ---------- */
  var form = $("booking-form");
  var reasonInput = $("reason");
  var reasonOtherField = $("reason-other-field");
  var reasonOtherInput = $("reason-other");

  function showFieldError(id, show) {
    var err = $(id);
    if (err) err.hidden = !show;
  }

  /* Пункт «Другое» — единственный, где нужен текст от клиента. */
  function otherReasonSelected() {
    return !!(reasonInput && reasonInput.value === "other");
  }

  function syncReasonOther() {
    if (!reasonOtherField) return;
    reasonOtherField.hidden = !otherReasonSelected();
    if (!otherReasonSelected()) {
      showFieldError("reason-other-error", false);
      if (reasonOtherInput) reasonOtherInput.classList.remove("is-invalid");
    }
  }

  if (reasonInput) {
    reasonInput.addEventListener("change", function () {
      var ok = !!reasonInput.value;
      reasonInput.classList.toggle("is-invalid", !ok);
      showFieldError("reason-error", !ok);
      syncReasonOther();
    });
  }

  if (form) {
    form.addEventListener("submit", function (e) {
      e.preventDefault();

      var ok = true;
      if (!selectedDate) { showFieldError("day-error", true); ok = false; }
      else showFieldError("day-error", false);

      if (!isValidPhone(phoneInput ? phoneInput.value : "")) {
        showFieldError("phone-error", true);
        if (phoneInput) phoneInput.classList.add("is-invalid");
        ok = false;
      } else {
        showFieldError("phone-error", false);
        if (phoneInput) phoneInput.classList.remove("is-invalid");
      }

      if (!reasonInput || !reasonInput.value) {
        showFieldError("reason-error", true);
        if (reasonInput) reasonInput.classList.add("is-invalid");
        ok = false;
      } else {
        showFieldError("reason-error", false);
        if (reasonInput) reasonInput.classList.remove("is-invalid");
      }

      var otherText = reasonOtherInput ? reasonOtherInput.value.trim() : "";
      if (otherReasonSelected() && otherText.length < 3) {
        showFieldError("reason-other-error", true);
        if (reasonOtherInput) reasonOtherInput.classList.add("is-invalid");
        ok = false;
      } else if (otherReasonSelected()) {
        showFieldError("reason-other-error", false);
        if (reasonOtherInput) reasonOtherInput.classList.remove("is-invalid");
      }

      if (!ok) {
        if (!selectedDate && daysWrap) {
          window.scrollTo({ top: daysWrap.getBoundingClientRect().top + window.scrollY - 90, behavior: "smooth" });
        } else if (phoneInput && !isValidPhone(phoneInput.value)) {
          phoneInput.focus();
        } else if (otherReasonSelected() && reasonOtherInput && otherText.length < 3) {
          reasonOtherInput.focus();
        } else if (reasonInput) {
          reasonInput.focus();
        }
        return;
      }

      if (bookingBusy) return;
      bookingBusy = true;

      var submitBtn = form.querySelector('button[type="submit"]');
      var submitLabel = submitBtn ? submitBtn.textContent : "Записаться";
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "Отправляем…";
      }

      function finishSubmit() {
        bookingBusy = false;
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = submitLabel;
        }
      }

      function showSubmitError(message) {
        var err = $("day-error");
        if (!err) return;
        err.textContent = message;
        err.hidden = false;
      }

      var selectedReason = reasonInput && reasonInput.selectedIndex >= 0
        ? reasonInput.options[reasonInput.selectedIndex].textContent
        : "";
      if (otherReasonSelected()) selectedReason = ("Другое: " + otherText).slice(0, 120);

      Backend.createBooking({
        slug: SITE_SLUG,
        iso: selectedDate.iso,
        phone: formatPhone(phoneInput.value),
        reason: selectedReason,
        clientId: clientId()
      }).then(function (res) {
        if (res.status === 201 && res.data && res.data.booking) {
          var booking = res.data.booking;
          booking.label = Backend.labelOf(booking.iso);
          myBookings = myBookings.concat([booking]);
          if (booking.iso && state.taken.indexOf(booking.iso) === -1) state.taken.push(booking.iso);

          var confirmBox = $("confirm");
          var confirmText = $("confirm-text");
          if (confirmText) {
            confirmText.textContent = "Ждём вас " + booking.label + ". Перезвоним на " + booking.phone + ", чтобы подтвердить время. Услуги оплачиваете на месте.";
          }
          form.hidden = true;
          if (confirmBox) confirmBox.hidden = false;
          var confirmTitle = $("confirm-title");
          if (confirmTitle) confirmTitle.focus({ preventScroll: true });

          form.reset();
          if (phoneInput) {
            phoneInput.classList.remove("is-invalid");
            phoneInput.setAttribute("aria-invalid", "false");
          }
          if (reasonInput) reasonInput.classList.remove("is-invalid");
          if (reasonOtherInput) reasonOtherInput.classList.remove("is-invalid");
          syncReasonOther();

          finishSubmit();
          renderBookings();
          buildDays();
          return;
        }

        if (res.status === 409) {
          showSubmitError("Этот день уже занят. Выберите другой.");
          finishSubmit();
          loadConfig();
          return;
        }
        if (res.status === 0 && !Backend.configured()) {
          showSubmitError("Онлайн-запись пока не подключена. Позвоните нам — номер в разделе «Контакты».");
          finishSubmit();
          return;
        }
        showSubmitError(res.data && res.data.message ? res.data.message : "Не удалось отправить заявку. Попробуйте ещё раз.");
        finishSubmit();
      }).catch(function () {
        showSubmitError("Нет связи с сервером. Проверьте интернет и попробуйте снова.");
        finishSubmit();
      });
    });
  }

  var confirmAgain = $("confirm-again");
  if (confirmAgain) {
    confirmAgain.addEventListener("click", function () {
      var confirmBox = $("confirm");
      var err = $("day-error");
      if (err) { err.hidden = true; err.textContent = "Выберите день."; }
      if (confirmBox) confirmBox.hidden = true;
      if (form) form.hidden = false;
      buildDays();
      showScreen("zapis", { focus: false });
      if (daysWrap) daysWrap.scrollIntoView({ block: "center", behavior: "smooth" });
    });
  }

  /* ---------- Установка PWA ---------- */
  var deferredPrompt = null;
  var installBtn = $("install-btn");

  window.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault();
    deferredPrompt = e;
    if (installBtn) installBtn.hidden = false;
  });

  window.addEventListener("appinstalled", function () {
    deferredPrompt = null;
    if (installBtn) installBtn.hidden = true;
  });

  if (installBtn) {
    installBtn.addEventListener("click", function () {
      if (!deferredPrompt) return;
      deferredPrompt.prompt();
      deferredPrompt.userChoice.then(function () {
        deferredPrompt = null;
        installBtn.hidden = true;
      });
    });
  }

  /* ---------- Офлайн ---------- */
  function updateOnline() {
    var chip = $("offline-chip");
    if (chip) chip.hidden = navigator.onLine;
  }
  window.addEventListener("online", updateOnline);
  window.addEventListener("offline", updateOnline);
  updateOnline();

  /* ---------- Инициализация ---------- */
  /* В старых версиях заявки и настройки лежали только в этом браузере.
     Переносить их на сервер некуда, поэтому чистим, чтобы не путались. */
  LEGACY_KEYS.forEach(function (key) {
    try { localStorage.removeItem(key); } catch (e) {}
  });

  applySettings(DEFAULTS);
  buildDays();
  renderBookings();
  showScreen(currentScreenName(), { hash: false });
  booted = true;

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(function () {});
    });
  }

  /* Ссылка подтверждения email может вернуть на любую страницу: Supabase
     подставляет Site URL, если redirect_to не разрешён. Токен во фрагменте
     забираем в сессию и уводим человека туда, где его ждут. */
  Backend.auth.adoptFromUrl().then(function (adopted) {
    if (adopted) {
      location.replace("/claim.html");
      return;
    }
    if (SITE_SLUG) {
      loadConfig();
      loadMyBookings();
    } else {
      /* Корень домена — не сайт. */
      document.documentElement.setAttribute("data-config", "ready");
      showPlainStub();
    }
  });
})();
