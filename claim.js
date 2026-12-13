/* Принятие приглашения: владелец регистрируется и привязывает свой сайт.
   Ссылку создаёт мастер в панели → вкладка «Сайты» → «Создать ссылку».
   Токен живёт в адресе (?t=...), учётка — в Supabase. */
(function () {
  "use strict";

  var Backend = window.GarantBackend;
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  var token = "";
  var adopted = false;

  function $(id) { return document.getElementById(id); }
  function show(id) {
    ["claim-bad", "claim-form", "claim-signed", "claim-done", "claim-confirm"].forEach(function (x) {
      var el = $(x);
      if (el) el.hidden = x !== id;
    });
  }
  function fail(id, text) {
    var el = $(id);
    el.textContent = text;
    el.hidden = !text;
  }

  /* Supabase после подтверждения email возвращает токены в #hash —
     забираем их в сессию и прячем из адресной строки. */
  function adoptHash() {
    var raw = String(location.hash || "").replace(/^#/, "");
    if (!raw) return Promise.resolve(false);
    var params = new URLSearchParams(raw);
    var access = params.get("access_token");
    if (!access) return Promise.resolve(false);
    adopted = true;
    var data = {
      access_token: access,
      refresh_token: params.get("refresh_token") || "",
      expires_in: Number(params.get("expires_in")) || 3600
    };
    try { history.replaceState(null, "", location.pathname + location.search); } catch (e) {}
    return Backend.auth.adopt(data).then(function () { return true; });
  }

  function done(slug) {
    var siteLink = slug === Backend.defaultSlug ? "/" : "/" + slug + "/";
    $("claim-open-admin").href = "/admin.html?s=" + encodeURIComponent(slug);
    $("claim-open-site").href = siteLink;
    $("claim-done-text").textContent = "Готово: сайт " + siteLink + " теперь ваш. Заявки, услуги и тексты — в панели.";
    show("claim-done");
  }

  function accept() {
    var btn = $("claim-accept");
    if (btn) { btn.disabled = true; btn.textContent = "Принимаем…"; }
    Backend.admin.claim(token).then(function (res) {
      if (btn) { btn.disabled = false; btn.textContent = "Принять приглашение"; }
      if (!res.ok) {
        if (res.data && res.data.code === "invite_invalid") { show("claim-bad"); return; }
        fail("claim-error2", (res.data && res.data.message) || "Не удалось принять приглашение.");
        return;
      }
      done(res.data.slug);
    }).catch(function () {
      if (btn) { btn.disabled = false; btn.textContent = "Принять приглашение"; }
      fail("claim-error2", "Нет связи с сервером. Попробуйте ещё раз.");
    });
  }

  $("claim-accept").addEventListener("click", accept);

  $("claim-form").addEventListener("submit", function (e) {
    e.preventDefault();
    var email = ($("claim-email").value || "").trim();
    var pass = $("claim-pass").value;
    var pass2 = $("claim-pass2").value;

    if (!EMAIL_RE.test(email)) { fail("claim-error", "Проверьте email."); return; }
    if (pass.length < 6) { fail("claim-error", "Пароль короче 6 символов."); return; }
    if (pass !== pass2) { fail("claim-error", "Пароли не совпадают."); return; }
    fail("claim-error", "");

    var btn = this.querySelector('button[type="submit"]');
    btn.disabled = true;
    btn.textContent = "Создаём…";

    var redirect = location.origin + "/claim.html?t=" + encodeURIComponent(token);
    Backend.auth.signUp(email, pass, redirect).then(function (res) {
      btn.disabled = false;
      btn.textContent = "Получить доступ";
      if (!res.ok) {
        fail("claim-error", (res.data && res.data.message) || "Не удалось создать учётку.");
        return;
      }
      if (res.data.needsConfirm) {
        $("claim-confirm-mail").textContent = email;
        show("claim-confirm");
        return;
      }
      accept();
    }).catch(function () {
      btn.disabled = false;
      btn.textContent = "Получить доступ";
      fail("claim-error", "Нет связи с сервером. Попробуйте ещё раз.");
    });
  });

  /* ---------- Старт ---------- */
  token = new URLSearchParams(location.search).get("t") || "";

  if (!Backend.configured()) {
    show("claim-bad");
    return;
  }

  adoptHash().then(function () {
    if (!token) { show("claim-bad"); return; }
    return Backend.auth.me().then(function (res) {
      var authed = res.ok && res.data && res.data.authenticated;
      if (!authed) { show("claim-form"); return; }
      /* Пришли по ссылке из письма — принимаем сразу, без лишнего клика. */
      if (adopted) { accept(); return; }
      $("claim-who").textContent = "Вы вошли как " + (res.data.email || "пользователь") + ". Принять приглашение на этот аккаунт?";
      show("claim-signed");
    });
  });
})();
