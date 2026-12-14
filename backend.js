/* Сайты автосервисов: слой данных для статического сайта.
   Своего сервера нет: GitHub Pages отдаёт файлы, данные живут в Supabase.
   Один код обслуживает много сайтов — сайт определяется slug из адреса,
   данные и заявки разделены по тенантам в базе (см. supabase/schema.sql).
   Ключ anon публичный по замыслу Supabase — доступ ограничивают правила
   RLS и функции. */
window.GarantBackend = (function () {
  "use strict";

  var cfg = window.GARANT_BACKEND || {};
  var BASE = String(cfg.url || "").replace(/\/+$/, "");
  var ANON = String(cfg.anonKey || "");
  var SESSION_KEY = "garant:session";
  var WEEKDAYS = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
  var MONTHS = ["янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];

  function configured() {
    return /^https?:\/\//i.test(BASE) && ANON.length > 20;
  }

  function parseJson(text) {
    try { return text ? JSON.parse(text) : null; } catch (e) { return null; }
  }

  function errorText(data) {
    if (!data) return "";
    return String(data.message || data.error_description || data.msg || data.error || "");
  }

  /* Сайт из адреса: /go-serves/ → go-serves, корень и служебные
     страницы (/admin.html, /claim.html) → сайт по умолчанию. */
  function slugFromPath(pathname) {
    var path = String(pathname || (typeof location !== "undefined" ? location.pathname : "/"));
    var parts = path.split("/").filter(Boolean);
    /* Голый домен — не сайт: там заглушка «Такого сайта нет».
       Сайт открывается только по /<slug>/ (см. 404.html). */
    if (!parts.length) return "";
    var last = parts[parts.length - 1];
    /* Файл вместо адреса сайта: сайт не угадываем, показываем заглушку. */
    if (/\.(html?|css|js|png|jpe?g|webp|svg|ico|json|webmanifest|txt)$/i.test(last)) return "";
    return decodeURIComponent(last).toLowerCase();
  }

  function slug() {
    return slugFromPath();
  }

  /* Один запрос к Supabase. apikey — всегда публичный ключ проекта;
     Authorization — только когда есть сессия пользователя. */
  function req(path, opts) {
    var o = opts || {};
    if (!configured()) {
      return Promise.resolve({ ok: false, status: 0, data: { message: "backend_not_configured" } });
    }
    var headers = { apikey: ANON };
    if (o.token) headers.Authorization = "Bearer " + o.token;
    var body;
    if (o.json !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(o.json);
    }
    if (o.headers) {
      for (var k in o.headers) if (Object.prototype.hasOwnProperty.call(o.headers, k)) headers[k] = o.headers[k];
    }
    return fetch(BASE + path, {
      method: o.method || "GET",
      headers: headers,
      body: body,
      cache: "no-store"
    }).then(function (res) {
      return res.text().then(function (text) {
        return { ok: res.ok, status: res.status, data: parseJson(text) };
      });
    }).catch(function () {
      return { ok: false, status: 0, data: { message: "network" } };
    });
  }

  /* ---------- Сессия ---------- */
  function loadSession() {
    try {
      var raw = localStorage.getItem(SESSION_KEY);
      var s = raw ? JSON.parse(raw) : null;
      return s && s.access_token ? s : null;
    } catch (e) { return null; }
  }

  function saveSession(data, email) {
    var s = {
      access_token: data.access_token,
      refresh_token: data.refresh_token || "",
      expires_at: Date.now() + (Number(data.expires_in) || 3600) * 1000,
      email: email || (loadSession() || {}).email || ""
    };
    try { localStorage.setItem(SESSION_KEY, JSON.stringify(s)); } catch (e) {}
    return s;
  }

  function clearSession() {
    try { localStorage.removeItem(SESSION_KEY); } catch (e) {}
  }

  function fresh(s) {
    return !!s && s.expires_at - Date.now() > 60000;
  }

  function refresh() {
    var s = loadSession();
    if (!s || !s.refresh_token) return Promise.resolve(false);
    return req("/auth/v1/token?grant_type=refresh_token", {
      method: "POST",
      json: { refresh_token: s.refresh_token }
    }).then(function (res) {
      if (!res.ok) { clearSession(); return false; }
      saveSession(res.data, s.email);
      return true;
    });
  }

  /* Вызов с токеном: если протух — один раз обновляем и повторяем. */
  function authed(path, opts) {
    var s = loadSession();
    if (!s) return Promise.resolve({ ok: false, status: 401, data: { message: "unauthorized" } });
    var run = function () {
      var cur = loadSession();
      var o = {};
      for (var k in opts) if (Object.prototype.hasOwnProperty.call(opts, k)) o[k] = opts[k];
      o.token = cur.access_token;
      return req(path, o);
    };
    if (fresh(s)) return run();
    return refresh().then(function (ok) {
      return ok ? run() : { ok: false, status: 401, data: { message: "unauthorized" } };
    });
  }

  /* Сегодняшняя дата по Москве: сайт живёт в этом часовом поясе. */
  function moscowToday() {
    try {
      return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Europe/Moscow", year: "numeric", month: "2-digit", day: "2-digit"
      }).format(new Date());
    } catch (e) {
      var d = new Date();
      return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
    }
  }

  /* Сколько дней вперёд можно записаться: столько же показывает форма. */
  var BOOKING_DAYS = 14;

  function labelOf(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
    if (!m) return String(iso || "");
    var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return WEEKDAYS[d.getDay()] + ", " + d.getDate() + " " + MONTHS[d.getMonth()];
  }

  /* Тексты ошибок из SQL-функций → человеческие фразы. */
  var MESSAGES = {
    day_taken: "Этот день уже занят. Выберите другой.",
    date_out_of_range: "Выберите дату в ближайшие две недели.",
    client_required: "Не удалось определить устройство. Обновите страницу.",
    bad_phone: "Проверьте номер телефона.",
    bad_reason: "Выберите, что нужно сделать.",
    site_not_found: "Сайт не найден или ещё не опубликован.",
    bad_slug: "Адрес сайта: латиница, цифры и дефис, 2–39 символов.",
    reserved_slug: "Этот адрес занят служебной страницей. Выберите другой.",
    slug_taken: "Такой адрес уже занят другим сайтом.",
    rate_limited: "Слишком много заявок. Попробуйте позже или позвоните нам.",
    bad_data: "Некорректные данные сайта. Обновите страницу и попробуйте снова.",
    data_too_large: "Данные сайта слишком большие. Сократите тексты или число услуг.",
    bad_email: "Проверьте email.",
    forbidden: "Недостаточно прав.",
    auth_required: "Войдите в панель.",
    invite_invalid: "Ссылка-приглашение недействительна или уже использована.",
    invite_expired: "Срок действия ссылки-приглашения истёк. Попросите новую.",
    account_blocked: "Учётная запись отключена. Обратитесь к владельцу платформы.",
    user_not_found: "Пользователя с таким email нет. Сначала зарегистрируйте его.",
    email_mismatch: "Назначить мастером можно только себя.",
    cannot_modify_self: "Нельзя изменить собственную учётку.",
    cannot_modify_master: "Учётку главного администратора изменить нельзя.",
    delete_failed: "Не удалось удалить аккаунт. Попробуйте ещё раз.",
    network: "Нет связи с сервером. Проверьте интернет."
  };

  function rpcError(data, fallback) {
    var text = errorText(data);
    if (MESSAGES[text]) return { ok: false, status: 400, data: { message: MESSAGES[text], code: text } };
    return { ok: false, status: 400, data: { message: text || fallback, code: text } };
  }

  function rpc(name, args, opts) {
    var call = opts && opts.auth ? authed : req;
    return call("/rest/v1/rpc/" + name, { method: "POST", json: args || {} });
  }

  /* ---------- Публичная часть ---------- */
  function config(siteSlug) {
    var s = siteSlug || slug();
    /* Со входом в панель посетитель видит и свой черновик: сервер проверяет
       участника по токену. Без сессии запрос анонимный. */
    var call = loadSession() ? authed : req;
    return call("/rest/v1/rpc/site_config", { method: "POST", json: { p_slug: s } }).then(function (res) {
      if (!res.ok) {
        var text = errorText(res.data);
        if (res.status === 0) return { ok: false, status: 0, data: { message: MESSAGES.network } };
        return { ok: false, status: res.status, data: { message: text || "Не удалось загрузить сайт." } };
      }
      var row = res.data && typeof res.data === "object" ? res.data : null;
      if (!row) {
        return { ok: false, status: 404, data: { message: MESSAGES.site_not_found, code: "site_not_found" } };
      }
      var taken = Array.isArray(row.taken) ? row.taken.filter(Boolean) : [];
      return {
        ok: true,
        status: 200,
        data: {
          slug: row.slug,
          published: !!row.published,
          settings: row.data || {},
          taken: taken,
          today: moscowToday(),
          days: BOOKING_DAYS
        }
      };
    });
  }

  function createBooking(input) {
    var body = {
      p_slug: input.slug || slug(),
      p_iso: input.iso,
      p_phone: input.phone,
      p_reason: input.reason,
      p_client_id: input.clientId
    };
    return rpc("create_booking", body).then(function (res) {
      if (res.ok) return { ok: true, status: 201, data: { booking: res.data } };
      return rpcError(res.data, "Не удалось создать заявку.");
    });
  }

  function myBookings(siteSlug, clientId) {
    return rpc("my_bookings", { p_slug: siteSlug || slug(), p_client_id: clientId }).then(function (res) {
      var list = Array.isArray(res.data) ? res.data : [];
      return {
        ok: res.ok,
        status: res.status,
        data: {
          bookings: list.map(function (b) {
            return {
              id: b.id,
              iso: b.iso,
              label: labelOf(b.iso),
              phone: b.phone,
              reason: b.reason,
              createdAt: b.created_at
            };
          })
        }
      };
    });
  }

  function cancelBooking(id, clientId) {
    return rpc("cancel_booking", { p_id: id, p_client_id: clientId }).then(function (res) {
      if (res.ok && res.data === false) {
        return { ok: false, status: 404, data: { message: "Заявка не найдена." } };
      }
      return { ok: res.ok, status: res.status, data: res.data };
    });
  }

  /* ---------- Вход ---------- */
  function authError(res) {
    var text = errorText(res.data);
    if (/invalid login credentials|invalid_grant/i.test(text)) return "Неверный email или пароль.";
    if (/email not confirmed/i.test(text)) return "Email не подтверждён. Подтвердите почту по письму.";
    if (/network/i.test(text) || res.status === 0) return MESSAGES.network;
    return text || "Не удалось войти.";
  }

  function signIn(email, password) {
    return req("/auth/v1/token?grant_type=password", {
      method: "POST",
      json: { email: email, password: password }
    }).then(function (res) {
      if (!res.ok) return { ok: false, status: res.status || 401, data: { message: authError(res) } };
      saveSession(res.data, email);
      return { ok: true, status: 200, data: { email: email } };
    });
  }

  /* Регистрация по приглашению. redirectTo нужен, если в проекте включено
     подтверждение email: человек вернётся на ту же страницу с токеном. */
  function signUp(email, password, redirectTo) {
    var path = "/auth/v1/signup" + (redirectTo ? "?redirect_to=" + encodeURIComponent(redirectTo) : "");
    return req(path, { method: "POST", json: { email: email, password: password } }).then(function (res) {
      if (!res.ok) {
        var text = errorText(res.data);
        if (/already registered|already exists/i.test(text)) {
          return { ok: false, status: 409, data: { message: "Такой email уже зарегистрирован. Войдите с паролем." } };
        }
        if (/at least 6/i.test(text)) {
          return { ok: false, status: 422, data: { message: "Пароль должен быть не короче 8 символов." } };
        }
        if (/signups not allowed|signup is disabled/i.test(text)) {
          return { ok: false, status: 403, data: { message: "Создание аккаунтов сейчас закрыто. Воспользуйтесь ссылкой-приглашением." } };
        }
        return { ok: false, status: res.status, data: { message: text || "Не удалось создать учётку." } };
      }
      var hasSession = res.data && res.data.access_token;
      if (hasSession) saveSession(res.data, email);
      return { ok: true, status: 200, data: { needsConfirm: !hasSession, email: email } };
    });
  }

  /* Токены из ссылки подтверждения email (?/#access_token=...). */
  function adopt(data) {
    if (!data || !data.access_token) {
      return Promise.resolve({ ok: false, status: 400, data: { message: "В ссылке нет токена входа." } });
    }
    saveSession(data, data.email || "");
    return me().then(function (res) {
      if (res.ok && res.data && res.data.email) saveSession(loadSession(), res.data.email);
      return res;
    });
  }

  /* Supabase возвращает токены подтверждения email во фрагменте адреса
     (#access_token=...). Забираем их в сессию и убираем из строки, чтобы
     токен не остался в истории браузера. Возвращает true, если вход был. */
  function adoptFromUrl() {
    var raw = String(typeof location !== "undefined" ? location.hash : "").replace(/^#/, "");
    if (!raw) return Promise.resolve(false);
    var params = new URLSearchParams(raw);
    var access = params.get("access_token");
    if (!access) return Promise.resolve(false);
    var data = {
      access_token: access,
      refresh_token: params.get("refresh_token") || "",
      expires_in: Number(params.get("expires_in")) || 3600
    };
    try { history.replaceState(null, "", location.pathname + location.search); } catch (e) {}
    return adopt(data).then(function (res) { return !!(res && res.ok); });
  }

  function signOut() {
    var s = loadSession();
    var done = s
      ? req("/auth/v1/logout?scope=global", { method: "POST", token: s.access_token })
      : Promise.resolve(null);
    return done.then(function () {
      clearSession();
      return { ok: true, status: 204, data: null };
    });
  }

  function me() {
    var s = loadSession();
    if (!s) return Promise.resolve({ ok: true, status: 200, data: { authenticated: false } });
    return authed("/auth/v1/user").then(function (res) {
      if (res.ok) {
        return { ok: true, status: 200, data: { authenticated: true, email: (res.data && res.data.email) || s.email } };
      }
      if (res.status === 401) return { ok: true, status: 200, data: { authenticated: false } };
      return { ok: true, status: 200, data: { authenticated: true, email: s.email, offline: true } };
    });
  }

  /* ---------- Панель ---------- */
  function sites() {
    return rpc("my_sites", {}, { auth: true }).then(function (res) {
      if (!res.ok) return rpcError(res.data, "Не удалось загрузить список сайтов.");
      return { ok: true, status: 200, data: { sites: Array.isArray(res.data) ? res.data : [] } };
    });
  }

  function getSettings(siteSlug) {
    return config(siteSlug).then(function (res) {
      if (!res.ok) return res;
      return { ok: true, status: 200, data: { settings: res.data.settings, published: res.data.published } };
    });
  }

  function updateSite(siteSlug, settings) {
    return rpc("admin_update_site", { p_slug: siteSlug, p_data: settings }, { auth: true }).then(function (res) {
      if (!res.ok) return rpcError(res.data, "Не удалось сохранить настройки.");
      return { ok: true, status: 200, data: { settings: (res.data && res.data.data) || settings } };
    });
  }

  function createSite(input) {
    return rpc("admin_create_site", {
      p_slug: input.slug,
      p_data: input.settings || {},
      p_published: !!input.published
    }, { auth: true }).then(function (res) {
      if (!res.ok) return rpcError(res.data, "Не удалось создать сайт.");
      return { ok: true, status: 201, data: { site: res.data } };
    });
  }

  function setPublished(siteSlug, published) {
    return rpc("admin_set_published", { p_slug: siteSlug, p_published: !!published }, { auth: true }).then(function (res) {
      if (!res.ok) return rpcError(res.data, "Не удалось изменить публикацию.");
      return { ok: true, status: 200, data: res.data };
    });
  }

  function deleteSite(siteSlug) {
    return rpc("admin_delete_site", { p_slug: siteSlug }, { auth: true }).then(function (res) {
      if (!res.ok) return rpcError(res.data, "Не удалось удалить сайт.");
      return { ok: true, status: 200, data: { removed: !!res.data } };
    });
  }

  function adminBookings(siteSlug) {
    return rpc("admin_bookings", { p_slug: siteSlug }, { auth: true }).then(function (res) {
      var list = Array.isArray(res.data) ? res.data : [];
      if (!res.ok) return rpcError(res.data, "Не удалось загрузить заявки.");
      return {
        ok: true,
        status: 200,
        data: {
          bookings: list.map(function (b) {
            return {
              id: b.id,
              iso: b.iso,
              label: labelOf(b.iso),
              phone: b.phone,
              reason: b.reason,
              createdAt: b.createdAt
            };
          })
        }
      };
    });
  }

  function deleteBooking(id) {
    return rpc("admin_delete_booking", { p_id: id }, { auth: true }).then(function (res) {
      if (!res.ok) return rpcError(res.data, "Не удалось удалить заявку.");
      return { ok: true, status: 204, data: null };
    });
  }

  function invite(siteSlug, email) {
    var body = { p_slug: siteSlug };
    if (email) body.p_email = email;
    return rpc("admin_invite", body, { auth: true }).then(function (res) {
      if (!res.ok) return rpcError(res.data, "Не удалось создать приглашение.");
      return { ok: true, status: 200, data: { token: String(res.data || "") } };
    });
  }

  function claim(token) {
    return rpc("claim_site", { p_token: token }, { auth: true }).then(function (res) {
      if (!res.ok) return rpcError(res.data, "Не удалось принять приглашение.");
      return { ok: true, status: 200, data: { slug: String(res.data || "") } };
    });
  }

  function bindEmail(siteSlug, email) {
    return rpc("admin_bind_email", { p_slug: siteSlug, p_email: email }, { auth: true }).then(function (res) {
      if (!res.ok) return rpcError(res.data, "Не удалось выдать доступ.");
      return { ok: true, status: 200, data: res.data };
    });
  }

  function members(siteSlug) {
    return rpc("admin_members", { p_slug: siteSlug }, { auth: true }).then(function (res) {
      if (!res.ok) return rpcError(res.data, "Не удалось загрузить доступы.");
      return { ok: true, status: 200, data: { members: Array.isArray(res.data) ? res.data : [] } };
    });
  }

  function removeMember(siteSlug, email) {
    return rpc("admin_remove_member", { p_slug: siteSlug, p_email: email }, { auth: true }).then(function (res) {
      if (!res.ok) return rpcError(res.data, "Не удалось снять доступ.");
      return { ok: true, status: 200, data: { removed: !!res.data } };
    });
  }

  /* ---------- Главный админ: все аккаунты платформы ---------- */
  function accounts() {
    return rpc("master_accounts", {}, { auth: true }).then(function (res) {
      if (!res.ok) return rpcError(res.data, "Не удалось загрузить аккаунты.");
      return { ok: true, status: 200, data: { accounts: Array.isArray(res.data) ? res.data : [] } };
    });
  }

  function blockAccount(email, blocked) {
    return rpc("master_block_account", { p_email: email, p_blocked: !!blocked }, { auth: true }).then(function (res) {
      if (!res.ok) return rpcError(res.data, blocked ? "Не удалось отключить доступ." : "Не удалось включить доступ.");
      return { ok: true, status: 200, data: { blocked: !!blocked } };
    });
  }

  function revokeSiteAccess(email, siteSlug) {
    return rpc("master_revoke_site_access", { p_email: email, p_slug: siteSlug || null }, { auth: true }).then(function (res) {
      if (!res.ok) return rpcError(res.data, "Не удалось отозвать доступ к сайту.");
      return { ok: true, status: 200, data: { removed: Number(res.data) || 0 } };
    });
  }

  function deleteAccount(email) {
    return rpc("master_delete_account", { p_email: email }, { auth: true }).then(function (res) {
      if (!res.ok) return rpcError(res.data, "Не удалось удалить аккаунт.");
      return { ok: true, status: 200, data: { deleted: true } };
    });
  }

  /* Смена пароля: сначала проверяем текущий входом, потом меняем и
     разлогиниваем остальные сессии (scope=global). */
  function changePassword(current, next, email) {
    return signIn(email, current).then(function (check) {
      if (!check.ok) {
        return { ok: false, status: 401, data: { message: "Текущий пароль неверен." } };
      }
      var token = loadSession().access_token;
      return req("/auth/v1/user", { method: "PUT", token: token, json: { password: next } }).then(function (res) {
        if (!res.ok) {
          var text = errorText(res.data);
          if (/should be different/i.test(text)) text = "Новый пароль совпадает с текущим.";
          if (/at least 6/i.test(text)) text = "Пароль должен быть не короче 8 символов.";
          return { ok: false, status: res.status, data: { message: text || "Не удалось сменить пароль." } };
        }
        return req("/auth/v1/logout?scope=global", { method: "POST", token: token }).then(function () {
          clearSession();
          return signIn(email, next);
        });
      });
    });
  }

  /* Восстановление пароля: письмо со ссылкой, затем установка нового
     пароля по сессии из ссылки — текущий пароль не нужен. */
  function requestPasswordReset(email, redirectTo) {
    var path = "/auth/v1/recover" + (redirectTo ? "?redirect_to=" + encodeURIComponent(redirectTo) : "");
    return req(path, { method: "POST", json: { email: email } }).then(function (res) {
      if (res.ok) return { ok: true, status: 200, data: null };
      return { ok: false, status: res.status, data: { message: errorText(res.data) || "Не удалось отправить письмо." } };
    });
  }

  function setPassword(next) {
    return authed("/auth/v1/user", { method: "PUT", json: { password: next } }).then(function (res) {
      if (!res.ok) {
        var text = errorText(res.data);
        if (/should be different/i.test(text)) text = "Новый пароль совпадает с текущим.";
        if (/at least 6/i.test(text)) text = "Пароль должен быть не короче 8 символов.";
        return { ok: false, status: res.status, data: { message: text || "Не удалось сохранить пароль." } };
      }
      return { ok: true, status: 200, data: null };
    });
  }

  /* Фото кладём в папку сайта: photos/<slug>/<uuid>.jpg */
  function uploadPhoto(siteSlug, dataUrl) {
    var m = /^data:(image\/(png|jpeg|webp));base64,(.+)$/i.exec(String(dataUrl || ""));
    if (!m) return Promise.resolve({ ok: false, status: 400, data: { message: "Фото должно быть PNG, JPEG или WebP." } });
    var meta = m[1].toLowerCase();
    var ext = meta === "image/png" ? "png" : meta === "image/webp" ? "webp" : "jpg";
    var bin = atob(m[3]);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    var blob = new Blob([bytes], { type: meta });
    var file = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(36).slice(2)) + "." + ext;
    var path = (siteSlug || slug()) + "/" + file;

    var s = loadSession();
    if (!s) return Promise.resolve({ ok: false, status: 401, data: { message: "Сначала войдите." } });

    var send = function (token) {
      return fetch(BASE + "/storage/v1/object/photos/" + path, {
        method: "POST",
        headers: {
          apikey: ANON,
          Authorization: "Bearer " + token,
          "Content-Type": meta,
          "x-upsert": "false"
        },
        body: blob
      }).then(function (res) {
        return res.text().then(function (text) {
          if (!res.ok) {
            var data = parseJson(text);
            return { ok: false, status: res.status, data: { message: errorText(data) || "Не удалось загрузить фото." } };
          }
          return {
            ok: true,
            status: 201,
            data: { url: BASE + "/storage/v1/object/public/photos/" + path }
          };
        });
      });
    };

    if (fresh(s)) return send(s.access_token);
    return refresh().then(function (ok) {
      if (!ok) return { ok: false, status: 401, data: { message: "Сессия истекла. Войдите снова." } };
      return send(loadSession().access_token);
    });
  }

  return {
    configured: configured,
    url: BASE,
    slug: slug,
    config: config,
    createBooking: createBooking,
    myBookings: myBookings,
    cancelBooking: cancelBooking,
    labelOf: labelOf,
    auth: {
      signIn: signIn,
      signUp: signUp,
      adopt: adopt,
      adoptFromUrl: adoptFromUrl,
      signOut: signOut,
      me: me,
      changePassword: changePassword,
      requestPasswordReset: requestPasswordReset,
      setPassword: setPassword,
      email: function () { var s = loadSession(); return s ? s.email : ""; }
    },
    admin: {
      sites: sites,
      getSettings: getSettings,
      updateSite: updateSite,
      createSite: createSite,
      setPublished: setPublished,
      deleteSite: deleteSite,
      bookings: adminBookings,
      deleteBooking: deleteBooking,
      invite: invite,
      claim: claim,
      bindEmail: bindEmail,
      accounts: accounts,
      blockAccount: blockAccount,
      revokeSiteAccess: revokeSiteAccess,
      deleteAccount: deleteAccount,
      members: members,
      removeMember: removeMember,
      uploadPhoto: uploadPhoto
    }
  };
})();
