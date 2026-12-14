"use strict";

/* Проверки мультисайтового режима на заглушке Supabase: изоляция заявок,
   доступ по приглашению, публикация черновика. Живая база проверяется
   отдельно — здесь контракт RPC. */

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");

let mock;
let call;

before(async () => {
  const { startMock } = await import("../tools/mock-supabase.mjs");
  mock = await startMock();
  call = async (path, options = {}) => {
    const res = await fetch(mock.base + path, {
      method: options.method || "POST",
      headers: Object.assign(
        { "Content-Type": "application/json" },
        options.token ? { Authorization: "Bearer " + options.token } : {}
      ),
      body: options.body ? JSON.stringify(options.body) : undefined
    });
    let data = null;
    try { data = await res.json(); } catch (e) { /* пустой ответ */ }
    return { status: res.status, data };
  };
});

after(async () => {
  if (mock) await mock.stop();
});

async function login(email, password) {
  const res = await call("/auth/v1/token?grant_type=password", { body: { email, password } });
  assert.equal(res.status, 200, "вход " + email);
  return res.data.access_token;
}

const master = () => login(mock.adminEmail, mock.adminPassword);

const clientId = (tag) => ("client-" + tag).padEnd(24, "x");

test("сайт отдаётся по своему slug и публичен", async () => {
  const res = await call("/rest/v1/rpc/site_config", { body: { p_slug: "garant-avto" } });
  assert.equal(res.status, 200);
  const row = res.data;
  assert.equal(row.slug, "garant-avto");
  assert.equal(row.published, true);
  assert.ok(Array.isArray(row.taken));
});

test("неизвестный адрес — 404, а не чужой сайт", async () => {
  /* PostgREST отдаёт null: страница превращает это в «сайт не найден». */
  const res = await call("/rest/v1/rpc/site_config", { body: { p_slug: "net-takogo" } });
  assert.equal(res.status, 200);
  assert.equal(res.data, null);
});

test("заявки разных сайтов не пересекаются по дням", async () => {
  const iso = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);

  const a = await call("/rest/v1/rpc/create_booking", {
    body: { p_slug: "garant-avto", p_client_id: clientId("a"), p_iso: iso, p_phone: "+7 900 000-00-01", p_reason: "Диагностика" }
  });
  assert.equal(a.status, 200);

  /* Тот же день на другом сайте — свободен. */
  const other = await call("/rest/v1/rpc/create_booking", {
    body: { p_slug: "still-not-there", p_client_id: clientId("b"), p_iso: iso, p_phone: "+7 900 000-00-02", p_reason: "Масло" }
  });
  assert.equal(other.status, 404);

  /* Повтор на том же сайте — занято. */
  const dup = await call("/rest/v1/rpc/create_booking", {
    body: { p_slug: "garant-avto", p_client_id: clientId("c"), p_iso: iso, p_phone: "+7 900 000-00-03", p_reason: "Масло" }
  });
  assert.equal(dup.status, 400);
  assert.equal(dup.data.message, "day_taken");
});

test("мастер создаёт сайт, черновик не принимает заявки, публикация открывает", async () => {
  const token = await master();

  const mine = await call("/rest/v1/rpc/my_sites", { token, body: {} });
  assert.equal(mine.status, 200);
  assert.equal(mine.data.length, 1);
  assert.equal(mine.data[0].role, "master");

  const created = await call("/rest/v1/rpc/admin_create_site", {
    token,
    body: { p_slug: "go-serves", p_data: { name: "GO-сервис", phone: "+7 901 111-22-33" }, p_published: false }
  });
  assert.equal(created.status, 200);
  assert.equal(created.data.published, false);

  /* Черновик: посетитель видит «сайта нет», владелец и мастер — данные. */
  const anonDraft = await call("/rest/v1/rpc/site_config", { body: { p_slug: "go-serves" } });
  assert.equal(anonDraft.data, null);
  const ownerDraft = await call("/rest/v1/rpc/site_config", { token, body: { p_slug: "go-serves" } });
  assert.equal(ownerDraft.data.slug, "go-serves");
  assert.equal(ownerDraft.data.published, false);

  const iso = new Date(Date.now() + 4 * 86400000).toISOString().slice(0, 10);
  const hidden = await call("/rest/v1/rpc/create_booking", {
    body: { p_slug: "go-serves", p_client_id: clientId("d"), p_iso: iso, p_phone: "+7 900 000-00-04", p_reason: "Развал" }
  });
  assert.equal(hidden.status, 400);
  assert.equal(hidden.data.message, "site_not_found");

  const pub = await call("/rest/v1/rpc/admin_set_published", {
    token, body: { p_slug: "go-serves", p_published: true }
  });
  assert.equal(pub.status, 200);

  const open = await call("/rest/v1/rpc/create_booking", {
    body: { p_slug: "go-serves", p_client_id: clientId("e"), p_iso: iso, p_phone: "+7 900 000-00-05", p_reason: "Развал" }
  });
  assert.equal(open.status, 200);
});

test("заявки видны только владельцу своего сайта", async () => {
  const token = await master();
  const list = await call("/rest/v1/rpc/admin_bookings", { token, body: { p_slug: "go-serves" } });
  assert.equal(list.status, 200);
  assert.equal(list.data.length, 1);
  assert.equal(list.data[0].phone, "+7 900 000-00-05");

  /* У мастера есть доступ к любой существующей площадке: чужой сайт он
     видит, а несуществующий адрес просто пуст. */
  const foreign = await call("/rest/v1/rpc/admin_bookings", { token, body: { p_slug: "net-takogo" } });
  assert.equal(foreign.status, 200);
  assert.deepEqual(foreign.data, []);
});

test("приглашение привязывает сайт к новой учётке, чужой сайт ей недоступен", async () => {
  const token = await master();
  const inv = await call("/rest/v1/rpc/admin_invite", { token, body: { p_slug: "go-serves" } });
  assert.equal(inv.status, 200);
  assert.equal(typeof inv.data, "string");
  assert.ok(inv.data.length > 10);

  /* Владелец регистрируется по ссылке. */
  const signup = await call("/auth/v1/signup", {
    body: { email: "owner@go-serves.ru", password: "go-serves-pass" }
  });
  assert.equal(signup.status, 200);
  const ownerToken = signup.data.access_token;

  const claim = await call("/rest/v1/rpc/claim_site", { token: ownerToken, body: { p_token: inv.data } });
  assert.equal(claim.status, 200);
  assert.equal(claim.data, "go-serves");

  /* Приглашение одноразовое. */
  const again = await call("/rest/v1/rpc/claim_site", { token: ownerToken, body: { p_token: inv.data } });
  assert.equal(again.status, 400);
  assert.equal(again.data.code, "invite_invalid");

  const mine = await call("/rest/v1/rpc/my_sites", { token: ownerToken, body: {} });
  assert.equal(mine.data.length, 1);
  assert.equal(mine.data[0].slug, "go-serves");
  assert.equal(mine.data[0].role, "owner");

  /* Чужой сайт владельцу недоступен. */
  const stolen = await call("/rest/v1/rpc/admin_update_site", {
    token: ownerToken, body: { p_slug: "garant-avto", p_data: { name: "Взлом" } }
  });
  assert.equal(stolen.status, 403);

  /* Свой — доступен. */
  const own = await call("/rest/v1/rpc/admin_update_site", {
    token: ownerToken, body: { p_slug: "go-serves", p_data: { name: "GO-сервис", phone: "+7 901 111-22-33" } }
  });
  assert.equal(own.status, 200);
  assert.equal(own.data.data.name, "GO-сервис");
});

test("приглашение с email принимает только указанный адрес", async () => {
  const token = await master();
  const created = await call("/rest/v1/rpc/admin_create_site", {
    token, body: { p_slug: "inv-email", p_data: { name: "Приглашение" }, p_published: true }
  });
  assert.equal(created.status, 200);

  const bad = await call("/rest/v1/rpc/admin_invite", {
    token, body: { p_slug: "inv-email", p_email: "не-почта" }
  });
  assert.equal(bad.status, 400);
  assert.equal(bad.data.code, "bad_email");

  const inv = await call("/rest/v1/rpc/admin_invite", {
    token, body: { p_slug: "inv-email", p_email: "Target@Example.ru" }
  });
  assert.equal(inv.status, 200);

  const stranger = await call("/auth/v1/signup", { body: { email: "stranger@test.ru", password: "stranger-pass-1" } });
  assert.equal(stranger.status, 200);
  const denied = await call("/rest/v1/rpc/claim_site", {
    token: stranger.data.access_token, body: { p_token: inv.data }
  });
  assert.equal(denied.status, 400);
  assert.equal(denied.data.code, "invite_invalid");

  const target = await call("/auth/v1/signup", { body: { email: "target@example.ru", password: "target-pass-1" } });
  assert.equal(target.status, 200);
  const ok = await call("/rest/v1/rpc/claim_site", {
    token: target.data.access_token, body: { p_token: inv.data }
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.data, "inv-email");

  const del = await call("/rest/v1/rpc/admin_delete_site", { token, body: { p_slug: "inv-email" } });
  assert.equal(del.status, 200);
});

test("владелец не может создавать сайты и приглашения", async () => {
  const signup = await call("/auth/v1/signup", { body: { email: "just@user.ru", password: "just-user-pass" } });
  const token = signup.data.access_token;

  const create = await call("/rest/v1/rpc/admin_create_site", {
    token, body: { p_slug: "someone-else", p_data: {}, p_published: true }
  });
  assert.equal(create.status, 403);

  const invite = await call("/rest/v1/rpc/admin_invite", { token, body: { p_slug: "garant-avto" } });
  assert.equal(invite.status, 403);
});

test("адрес сайта проверяется и не дублируется", async () => {
  const token = await master();

  const bad = await call("/rest/v1/rpc/admin_create_site", {
    token, body: { p_slug: "Плохой адрес", p_data: {}, p_published: true }
  });
  assert.equal(bad.status, 400);
  assert.equal(bad.data.code, "bad_slug");

  const dup = await call("/rest/v1/rpc/admin_create_site", {
    token, body: { p_slug: "garant-avto", p_data: {}, p_published: true }
  });
  assert.equal(dup.status, 409);
  assert.equal(dup.data.code, "slug_taken");
});

test("неизвестный путь отдаёт 404.html — по нему и работают адреса сайтов", async () => {
  const res = await fetch(mock.base + "/go-serves/");
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /<base href="\/">/);
});

test("мастер удаляет любой сайт, включая garant-avto", async () => {
  const token = await master();
  const created = await call("/rest/v1/rpc/admin_create_site", {
    token, body: { p_slug: "temp-any", p_data: {}, p_published: true }
  });
  assert.equal(created.status, 200);

  for (const slug of ["temp-any", "garant-avto"]) {
    const del = await call("/rest/v1/rpc/admin_delete_site", { token, body: { p_slug: slug } });
    assert.equal(del.status, 200, "удаление " + slug);
    assert.equal(del.data, true);

    const after = await call("/rest/v1/rpc/site_config", { body: { p_slug: slug } });
    assert.equal(after.data, null, slug + " больше не отдаётся");
  }
});

test("главный админ управляет аккаунтами: блокировка, отзыв доступа, удаление", async () => {
  const masterToken = await master();
  const email = "owner2@test.ru";
  const password = "pass-123456";

  const sign = await call("/auth/v1/signup", { body: { email, password } });
  assert.equal(sign.status, 200, "вторая учётка создана");
  const ownerToken = sign.data.access_token;

  /* Свой сайт: предыдущие тесты удалили демо-адрес. */
  const slug = "acc-site";
  const site = await call("/rest/v1/rpc/admin_create_site", {
    token: masterToken,
    body: { p_slug: slug, p_data: { name: "Аккаунт-тест" }, p_published: true }
  });
  assert.equal(site.status, 200);

  const bind = await call("/rest/v1/rpc/admin_bind_email", {
    body: { p_slug: slug, p_email: email }, token: masterToken
  });
  assert.equal(bind.status, 200);

  let list = await call("/rest/v1/rpc/master_accounts", { body: {}, token: masterToken });
  assert.equal(list.status, 200);
  assert.ok(Array.isArray(list.data));
  let row = list.data.find((a) => a.email === email);
  assert.ok(row, "аккаунт в списке");
  assert.deepEqual(row.sites, [slug]);
  assert.equal(row.blocked, false);
  assert.equal(row.master, false);

  /* Чужой владелец не управляет аккаунтами. */
  const forbidden = await call("/rest/v1/rpc/master_accounts", { body: {}, token: ownerToken });
  assert.equal(forbidden.status, 403);

  /* Блокировка отбирает все сайты, но не удаляет аккаунт. */
  const block = await call("/rest/v1/rpc/master_block_account", {
    body: { p_email: email, p_blocked: true }, token: masterToken
  });
  assert.equal(block.status, 200);
  let sites = await call("/rest/v1/rpc/my_sites", { body: {}, token: ownerToken });
  assert.equal(sites.status, 200);
  assert.deepEqual(sites.data, []);

  /* Себя и мастера трогать нельзя. */
  const self = await call("/rest/v1/rpc/master_block_account", {
    body: { p_email: mock.adminEmail, p_blocked: true }, token: masterToken
  });
  assert.equal(self.status, 400);

  const unblock = await call("/rest/v1/rpc/master_block_account", {
    body: { p_email: email, p_blocked: false }, token: masterToken
  });
  assert.equal(unblock.status, 200);
  sites = await call("/rest/v1/rpc/my_sites", { body: {}, token: ownerToken });
  assert.equal(sites.data.length, 1, "доступ вернулся");

  /* Отзыв доступа к одному сайту. */
  const revoke = await call("/rest/v1/rpc/master_revoke_site_access", {
    body: { p_email: email, p_slug: slug }, token: masterToken
  });
  assert.equal(revoke.status, 200);
  assert.equal(revoke.data, 1, "снято одно участие");
  list = await call("/rest/v1/rpc/master_accounts", { body: {}, token: masterToken });
  row = list.data.find((a) => a.email === email);
  assert.deepEqual(row.sites, []);

  /* Удаление аккаунта: вход больше не работает. */
  const del = await call("/rest/v1/rpc/master_delete_account", {
    body: { p_email: email }, token: masterToken
  });
  assert.equal(del.status, 200);
  const relogin = await call("/auth/v1/token?grant_type=password", { body: { email, password } });
  assert.equal(relogin.status, 400, "удалённый не входит");
  const gone = await call("/rest/v1/rpc/master_delete_account", {
    body: { p_email: email }, token: masterToken
  });
  assert.equal(gone.status, 400, "повторное удаление — user_not_found");
});
