/* Гарант авто — слой данных для статического сайта: Supabase через REST.
   Своего сервера нет: GitHub Pages отдаёт файлы, данные живут в Postgres.
   Ключ anon публичный по замыслу Supabase — доступ ограничивают правила RLS
   и функции из supabase/schema.sql. */
window.GarantBackend = (function () {
  "use strict";

  var cfg = window.GARANT_BACKEND || {};
  var BASE = String(cfg.url || "").replace(/\/+$/, "");
  var ANON = String(cfg.anonKey || "");
  var SESSION_KEY = "garant:session";
  var DAYS = 14;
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

  /* Один запрос к Supabase. apikey — всегда публичный ключ проекта;
     Authorization — только когда есть сессия владельца. */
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

  /* ---------- Сессия владельца ---------- */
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

  /* ---------- Публичная часть ---------- */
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

  function labelOf(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
    if (!m) return String(iso || "");
    var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return WEEKDAYS[d.getDay()] + ", " + d.getDate() + " " + MONTHS[d.getMonth()];
  }

  function config() {
    return Promise.all([
      req("/rest/v1/settings?id=eq.1&select=data"),
      req("/rest/v1/rpc/public_taken_days", { method: "POST", json: {} })
    ]).then(function (parts) {
      var settingsRes = parts[0];
      var takenRes = parts[1];
      var row = Array.isArray(settingsRes.data) ? settingsRes.data[0] : null;
      var taken = Array.isArray(takenRes.data)
        ? takenRes.data.map(function (r) { return r && r.iso; }).filter(Boolean)
        : [];
      return {
        ok: settingsRes.ok,
        status: settingsRes.status,
        data: { today: moscowToday(), days: DAYS, taken: taken, settings: (row && row.data) || {} }
      };
    });
  }

  function createBooking(input) {
    var body = {
      p_iso: input.iso,
      p_phone: input.phone,
      p_reason: input.reason,
      p_client_id: input.clientId
    };
    return req("/rest/v1/rpc/create_booking", { method: "POST", json: body }).then(function (res) {
      if (res.ok) return { ok: true, status: 201, data: { booking: res.data } };
      var text = errorText(res.data);
      if (text.indexOf("day_taken") !== -1) {
        return { ok: false, status: 409, data: { message: "Этот день уже занят. Выберите другой." } };
      }
      if (text.indexOf("date_out_of_range") !== -1) {
        return { ok: false, status: 400, data: { message: "Выберите дату в ближайшие две недели." } };
      }
      if (text.indexOf("client_required") !== -1) {
        return { ok: false, status: 400, data: { message: "Не удалось определить устройство. Обновите страницу." } };
      }
      return { ok: false, status: res.status, data: { message: text || "Не удалось создать заявку." } };
    });
  }

  function myBookings(clientId) {
    return req("/rest/v1/rpc/my_bookings", { method: "POST", json: { p_client_id: clientId } }).then(function (res) {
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
    return req("/rest/v1/rpc/cancel_booking", {
      method: "POST",
      json: { p_id: id, p_client_id: clientId }
    }).then(function (res) {
      if (res.ok && res.data === false) {
        return { ok: false, status: 404, data: { message: "Заявка не найдена." } };
      }
      return { ok: res.ok, status: res.status, data: res.data };
    });
  }

  /* ---------- Владелец ---------- */
  function authError(res) {
    var text = errorText(res.data);
    if (/invalid login credentials|invalid_grant/i.test(text)) return "Неверный email или пароль.";
    if (/email not confirmed/i.test(text)) return "Email не подтверждён. Подтвердите его в Supabase.";
    if (/network/i.test(text) || res.status === 0) return "Нет связи с сервером. Проверьте интернет.";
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

  function adminBookings() {
    return authed("/rest/v1/bookings?select=id,iso,phone,reason,created_at&order=iso.asc").then(function (res) {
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

  function deleteBooking(id) {
    return authed("/rest/v1/bookings?id=eq." + encodeURIComponent(id), {
      method: "DELETE",
      headers: { Prefer: "return=minimal" }
    }).then(function (res) {
      return { ok: res.ok, status: res.status || 204, data: null };
    });
  }

  function getSettings() {
    return authed("/rest/v1/settings?id=eq.1&select=data").then(function (res) {
      var row = Array.isArray(res.data) ? res.data[0] : null;
      if (res.ok && !row) {
        return { ok: false, status: 404, data: { message: "Настройки не найдены. Запустите supabase/schema.sql." } };
      }
      return { ok: res.ok, status: res.status, data: { settings: (row && row.data) || {} } };
    });
  }

  function saveSettings(settings) {
    return authed("/rest/v1/settings?id=eq.1", {
      method: "PATCH",
      json: { data: settings },
      headers: { Prefer: "return=representation" }
    }).then(function (res) {
      var row = Array.isArray(res.data) ? res.data[0] : null;
      if (!res.ok) return { ok: false, status: res.status, data: { message: errorText(res.data) } };
      return { ok: true, status: 200, data: { settings: (row && row.data) || settings } };
    });
  }

  function uploadPhoto(dataUrl) {
    var m = /^data:(image\/(png|jpeg|webp));base64,(.+)$/i.exec(String(dataUrl || ""));
    if (!m) return Promise.resolve({ ok: false, status: 400, data: { message: "Фото должно быть PNG, JPEG или WebP." } });
    var meta = m[1].toLowerCase();
    var ext = meta === "image/png" ? "png" : meta === "image/webp" ? "webp" : "jpg";
    var bin = atob(m[3]);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    var blob = new Blob([bytes], { type: meta });
    var name = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(36).slice(2)) + "." + ext;

    var s = loadSession();
    if (!s) return Promise.resolve({ ok: false, status: 401, data: { message: "Сначала войдите." } });

    var send = function (token) {
      return fetch(BASE + "/storage/v1/object/photos/" + name, {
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
            data: { url: BASE + "/storage/v1/object/public/photos/" + name }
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
          if (/at least 6/i.test(text)) text = "Supabase требует пароль не короче 6 символов.";
          return { ok: false, status: res.status, data: { message: text || "Не удалось сменить пароль." } };
        }
        return req("/auth/v1/logout?scope=global", { method: "POST", token: token }).then(function () {
          clearSession();
          return signIn(email, next);
        });
      });
    });
  }

  return {
    configured: configured,
    url: BASE,
    config: config,
    createBooking: createBooking,
    myBookings: myBookings,
    cancelBooking: cancelBooking,
    labelOf: labelOf,
    auth: {
      signIn: signIn,
      signOut: signOut,
      me: me,
      changePassword: changePassword,
      email: function () { var s = loadSession(); return s ? s.email : ""; }
    },
    admin: {
      bookings: adminBookings,
      deleteBooking: deleteBooking,
      getSettings: getSettings,
      saveSettings: saveSettings,
      uploadPhoto: uploadPhoto
    }
  };
})();
