/* Панель владельца — Гарант авто. Данные живут в Supabase: страница
   статическая и работает на GitHub Pages. */
(function () {
  "use strict";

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
    return (res && res.data && res.data.message) ? res.data.message : fallback;
  }

  function offlineError() {
    return "Нет связи с сервером. Проверьте интернет и попробуйте снова.";
  }

  /* ---------- Состояние ---------- */
  var state = clone(DEFAULTS);

  /* ---------- Табы ---------- */
  var tabs = Array.prototype.slice.call(document.querySelectorAll(".tabs [role='tab']"));
  function activateTab(name) {
    tabs.forEach(function (t) {
      var active = t.getAttribute("data-tab") === name;
      t.setAttribute("aria-selected", String(active));
    });
    document.querySelectorAll(".tab-panel").forEach(function (p) {
      p.hidden = p.id !== "tab-" + name;
    });
  }
  tabs.forEach(function (t) {
    t.addEventListener("click", function () { activateTab(t.getAttribute("data-tab")); });
  });
  document.querySelector(".tabs").addEventListener("keydown", function (e) {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    var idx = tabs.indexOf(document.activeElement);
    if (idx === -1) return;
    var next = e.key === "ArrowRight" ? (idx + 1) % tabs.length : (idx - 1 + tabs.length) % tabs.length;
    tabs[next].focus();
    activateTab(tabs[next].getAttribute("data-tab"));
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

  function loadBookings() {
    var ul = $("bookings-list");
    if (ul) ul.setAttribute("aria-busy", "true");
    return Backend.admin.bookings().then(function (res) {
      if (ul) ul.removeAttribute("aria-busy");
      if (res.status === 401) { onUnauthorized(); return; }
      if (!res.ok || !res.data || !Array.isArray(res.data.bookings)) {
        alert(apiError(res, "Не удалось загрузить заявки."));
        return;
      }
      renderBookings(res.data.bookings);
    }).catch(function () {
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
      return Backend.admin.uploadPhoto(dataUrl);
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
    return Backend.admin.saveSettings(state).then(function (res) {
      if (res.status === 401) { onUnauthorized(); return false; }
      if (!res.ok) {
        if (errorId) showError(errorId, apiError(res, "Не удалось сохранить изменения."));
        return false;
      }
      if (res.data && res.data.settings) state = res.data.settings;
      if (errorId) showError(errorId, "");
      if (statusId) showStatus(statusId);
      return true;
    }).catch(function () {
      if (errorId) showError(errorId, offlineError());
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
    img.src = src;
    img.alt = "";
    box.appendChild(img);
  }

  function buildServiceRow(svc, i) {
    var card = el("div", "service-editor");
    var preview = el("div", "preview");

    var head = el("div", "service-editor-head");
    head.appendChild(el("span", "service-editor-num", String(i + 1).padStart(2, "0")));
    var delBtn = el("button", "btn btn-ghost btn-sm", "Удалить");
    delBtn.type = "button";
    delBtn.addEventListener("click", function () {
      var title = svc.name && svc.name.trim() ? svc.name.trim() : "услугу";
      if (!confirm("Удалить услугу «" + title + "»?")) return;
      state.services.splice(i, 1);
      renderServiceEditors();
    });
    head.appendChild(delBtn);
    card.appendChild(head);

    var nameInput = el("input", "input");
    nameInput.type = "text";
    nameInput.value = svc.name || "";
    nameInput.placeholder = "Название";
    nameInput.addEventListener("input", function () { state.services[i].name = nameInput.value; });
    card.appendChild(field("Название", nameInput));

    var priceInput = el("input", "input");
    priceInput.type = "text";
    priceInput.value = svc.price || "";
    priceInput.placeholder = "от 1 500 ₽";
    priceInput.addEventListener("input", function () { state.services[i].price = priceInput.value; });
    card.appendChild(field("Цена", priceInput));

    var descInput = el("textarea", "input textarea");
    descInput.rows = 2;
    descInput.value = svc.desc || "";
    descInput.placeholder = "Описание";
    descInput.addEventListener("input", function () { state.services[i].desc = descInput.value; });
    card.appendChild(field("Описание", descInput));

    var urlInput = el("input", "input");
    urlInput.type = "text";
    if (isSafeImage(svc.photo) && svc.photo.indexOf("data:") !== 0) urlInput.value = svc.photo || "";
    urlInput.placeholder = "URL фото";
    urlInput.addEventListener("input", function () {
      state.services[i].photo = urlInput.value.trim();
      renderPreview(preview, urlInput.value);
    });
    card.appendChild(field("Фото (URL)", urlInput));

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
        showStatus("services-status", "Фото загружено. Не забудьте сохранить услуги.", 4000);
      }).catch(function (err) {
        showStatus("services-status", err.message || "Не удалось загрузить фото.", 4000);
      }).then(function () {
        fileInput.value = "";
      });
    });
    card.appendChild(field("Или файл (до 2 MB)", fileInput));

    card.appendChild(preview);
    renderPreview(preview, svc.photo);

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

  $("save-services").addEventListener("click", function () {
    var err = "";
    for (var i = 0; i < state.services.length; i++) {
      var svc = state.services[i];
      if (!svc.name || !svc.name.trim()) { err = "У услуги " + (i + 1) + " нет названия."; break; }
      if (svc.name.trim().length > 60) { err = "Название услуги " + (i + 1) + " слишком длинное."; break; }
      if (!svc.price || !svc.price.trim()) { err = "У услуги " + (i + 1) + " нет цены."; break; }
      if (svc.photo && !isSafeImage(svc.photo)) { err = "У услуги " + (i + 1) + " недопустимый адрес фото."; break; }
    }
    if (err) { showStatus("services-status", err, 4000); return; }

    state.services = state.services.map(function (svc) {
      return {
        id: svc.id,
        name: svc.name.trim(),
        desc: (svc.desc || "").trim(),
        price: svc.price.trim(),
        photo: (svc.photo || "").trim()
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
    img.src = src;
    img.alt = "";
    box.appendChild(img);
  }

  function renderDesignForm() {
    $("f-accent").value = state.accent || DEFAULTS.accent;
    if (isSafeImage(state.hero) && state.hero.indexOf("data:") !== 0) {
      $("f-hero-url").value = state.hero || "";
    } else {
      $("f-hero-url").value = "";
    }
    pendingHero = null;
    renderHeroPreview(state.hero);
  }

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

    var btn = this.querySelector('button[type="submit"]');
    if (btn) btn.disabled = true;
    saveSettings("design-status", "design-error").then(function (ok) {
      if (btn) btn.disabled = false;
      if (ok) pendingHero = null;
    });
  });

  /* ---------- Авторизация ---------- */
  function showAuth() {
    $("admin-app").hidden = true;
    $("auth-screen").hidden = false;
    $("login-form").hidden = false;
    var target = $("login-email") || $("login-pass");
    if (target) target.focus({ preventScroll: true });
  }

  /* Настройки живут на сервере: без этой загрузки формы показали бы
     дефолты и сохранение затёрло бы реальные услуги. */
  function loadSettings() {
    return Backend.admin.getSettings().then(function (res) {
      if (res.status === 401) { onUnauthorized(); return false; }
      if (res.ok && res.data) {
        state = withDefaults(res.data.settings);
      }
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
    loadBookings();
    loadSettings().then(function (ok) {
      if (!ok) {
        showError("data-error", "Не удалось загрузить настройки. Обновите страницу.");
        return;
      }
      renderDataForm();
      renderDesignForm();
      renderServiceEditors();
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

  /* ---------- Инициализация ---------- */
  Backend.auth.me().then(function (res) {
    if (res.ok && res.data && res.data.authenticated) {
      showAdmin();
      return;
    }
    showAuth();
    if (!Backend.configured()) {
      showError("login-error", "Supabase ещё не подключён: впишите url и anonKey в backend-config.js.");
    } else if (res.data && res.data.offline) {
      showError("login-error", "Нет связи с Supabase. Проверьте интернет.");
    }
  });
})();
