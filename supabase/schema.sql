-- «Гарант авто» и другие сайты автосервисов: схема для Supabase (Postgres).
-- Один код и одна база обслуживают много сайтов: сайт определяется slug
-- (garant-avto, go-serves, ...), данные и заявки разделены по тенантам.
--
-- Выполните файл целиком в Supabase → SQL Editor → Run. Файл идемпотентен:
-- повторный запуск не ломает данные и переносит старую установку на новую схему.

create extension if not exists pgcrypto with schema extensions;

-- ---------- Сайты ----------
-- Одна строка = один сайт. data хранит то, что раньше лежало в settings.data.
create table if not exists public.tenants (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,38}$'),
  published boolean not null default false,
  data jsonb not null default '{}'::jsonb,
  invite_token text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Приглашение живёт ограниченное время и может быть привязано к email.
alter table public.tenants add column if not exists invite_email text;
alter table public.tenants add column if not exists invite_expires_at timestamptz;

-- Перенос старой установки: одна строка settings становится сайтом.
-- Сид срабатывает только пока жива старая таблица, поэтому удалённый
-- сайт повторным запуском схемы не воскресает.
do $$
declare src jsonb;
begin
  if to_regclass('public.settings') is not null then
    select data into src from public.settings where id = 1;
    if src is not null then
      insert into public.tenants (slug, published, data)
      values ('garant-avto', true, src)
      on conflict (slug) do nothing;
    end if;
  end if;
end $$;

-- ---------- Люди ----------
-- is_master: владелец всей платформы (видит и создаёт все сайты).
create table if not exists public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  is_master boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.account_blocks (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.account_blocks enable row level security;
revoke all on table public.account_blocks from anon, authenticated;


create or replace function public.is_master()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce((select p.is_master from public.profiles p where p.user_id = auth.uid()), false)
$$;

-- Кого привязали к сайту, тот его и редактирует.
create table if not exists public.tenant_members (
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (tenant_id, user_id)
);

create or replace function public.is_member(p_tenant uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.tenant_members m
    where m.tenant_id = p_tenant and m.user_id = auth.uid()
  )
  and not exists (
    select 1 from public.account_blocks b where b.user_id = auth.uid()
  )
$$;

-- ---------- Заявки ----------
create table if not exists public.bookings (
  id uuid primary key default gen_random_uuid(),
  iso date not null,
  phone text not null check (char_length(phone) between 5 and 32),
  reason text not null check (char_length(reason) between 3 and 120),
  client_hash text not null,
  created_at timestamptz not null default now()
);

-- Миграция: заявки привязываем к сайту, уникальность дня становится
-- «один день на сайт», а не на всю базу. В старой установке сайт был один,
-- поэтому берём единственный существующий.
alter table public.bookings add column if not exists tenant_id uuid;

update public.bookings b
set tenant_id = (select t.id from public.tenants t order by t.created_at limit 1)
where b.tenant_id is null;

alter table public.bookings alter column tenant_id set not null;
alter table public.bookings drop constraint if exists bookings_tenant_id_fkey;
alter table public.bookings
  add constraint bookings_tenant_id_fkey
  foreign key (tenant_id) references public.tenants (id) on delete cascade;
alter table public.bookings drop constraint if exists bookings_iso_key;
alter table public.bookings drop constraint if exists bookings_tenant_iso_key;
alter table public.bookings add constraint bookings_tenant_iso_key unique (tenant_id, iso);

create index if not exists bookings_client_hash_idx on public.bookings (client_hash);
create index if not exists bookings_tenant_idx on public.bookings (tenant_id);
create index if not exists bookings_tenant_created_idx on public.bookings (tenant_id, created_at);

-- ---------- Доступ ----------
-- Прямых прав на таблицы не выдаём: читать и писать можно только через
-- функции ниже. Тогда правила проверяются в одном месте и обойти их нельзя.
alter table public.tenants enable row level security;
alter table public.tenant_members enable row level security;
alter table public.bookings enable row level security;
alter table public.profiles enable row level security;

/* Старая однотенантная установка: таблица settings есть только там, где
   схема уже применялась раньше. На чистой базе любые обращения к ней —
   ошибка, поэтому всё под проверкой to_regclass. */
do $$
begin
  if to_regclass('public.settings') is not null then
    drop policy if exists settings_read on public.settings;
    drop policy if exists settings_write on public.settings;
    revoke all on public.settings from anon, authenticated;
    drop table public.settings;
  end if;
end $$;

drop policy if exists bookings_admin_read on public.bookings;
drop policy if exists bookings_admin_delete on public.bookings;
drop policy if exists tenants_read on public.tenants;
create policy tenants_read on public.tenants
  for select using (published or public.is_master() or public.is_member(id));

revoke all on public.tenants from anon, authenticated;
revoke all on public.tenant_members from anon, authenticated;
revoke all on public.bookings from anon, authenticated;
revoke all on public.profiles from anon, authenticated;

grant usage on schema public to anon, authenticated;

-- ---------- Функции сайта ----------
-- Кто угодно: данные сайта и занятые дни одним запросом.
-- Черновик возвращает null всем, кроме участников и мастера.
create or replace function public.site_config(p_slug text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  t public.tenants;
begin
  select * into t from public.tenants where slug = lower(coalesce(p_slug, ''));
  if not found then
    return null;
  end if;
  if not (t.published or public.is_master() or public.is_member(t.id)) then
    return null;
  end if;
  return jsonb_build_object(
    'slug', t.slug,
    'published', t.published,
    'data', t.data,
    'taken', coalesce((
      select jsonb_agg(b.iso order by b.iso)
      from public.bookings b
      where b.tenant_id = t.id and b.iso >= current_date
    ), '[]'::jsonb)
  );
end $$;

-- Кто угодно: создать заявку. День уникален в пределах сайта,
-- дата — в пределах двух недель.
create or replace function public.create_booking(
  p_slug text,
  p_iso date,
  p_phone text,
  p_reason text,
  p_client_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  t public.tenants;
  b public.bookings;
  v_hash text;
begin
  if p_client_id is null or char_length(p_client_id) not between 20 and 100 then
    raise exception 'client_required';
  end if;
  v_hash := encode(digest(trim(p_client_id), 'sha256'), 'hex');

  select * into t from public.tenants where slug = lower(coalesce(p_slug, ''));
  if not found then
    raise exception 'site_not_found';
  end if;
  if not (t.published or public.is_master() or public.is_member(t.id)) then
    raise exception 'site_not_found';
  end if;

  if p_iso is null or p_iso < current_date or p_iso > current_date + 14 then
    raise exception 'date_out_of_range';
  end if;
  if p_phone is null or char_length(trim(p_phone)) not between 5 and 32 then
    raise exception 'bad_phone';
  end if;
  if p_reason is null or char_length(trim(p_reason)) not between 3 and 120 then
    raise exception 'bad_reason';
  end if;

  /* Защита от бота, который занимает все свободные дни. Порог мягкий:
     честному сервису он не мешает, а заполнить две недели за один заход
     уже не получится. */
  if (select count(*) from public.bookings
      where tenant_id = t.id and created_at > now() - interval '1 hour') >= 20 then
    raise exception 'rate_limited';
  end if;
  if (select count(*) from public.bookings
      where client_hash = v_hash and created_at > now() - interval '24 hours') >= 2 then
    raise exception 'rate_limited';
  end if;

  begin
    insert into public.bookings (tenant_id, iso, phone, reason, client_hash)
    values (t.id, p_iso, trim(p_phone), trim(p_reason), v_hash)
    returning * into b;
  exception when unique_violation then
    raise exception 'day_taken';
  end;

  return jsonb_build_object(
    'id', b.id,
    'iso', b.iso,
    'phone', b.phone,
    'reason', b.reason,
    'createdAt', b.created_at
  );
end $$;

-- Кто угодно: свои заявки по ключу устройства — только для своего сайта.
create or replace function public.my_bookings(p_slug text, p_client_id text)
returns table (id uuid, iso date, phone text, reason text, created_at timestamptz)
language sql
stable
security definer
set search_path = public, extensions
as $$
  select b.id, b.iso, b.phone, b.reason, b.created_at
  from public.bookings b
  join public.tenants t on t.id = b.tenant_id
  where t.slug = lower(coalesce(p_slug, ''))
    and b.client_hash = encode(digest(coalesce(p_client_id, ''), 'sha256'), 'hex')
  order by b.iso
$$;

-- Кто угодно: отменить свою заявку (ключ устройства совпал).
create or replace function public.cancel_booking(p_id uuid, p_client_id text)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  removed integer;
begin
  delete from public.bookings
  where id = p_id
    and client_hash = encode(digest(coalesce(p_client_id, ''), 'sha256'), 'hex');
  get diagnostics removed = row_count;
  return removed > 0;
end $$;

-- ---------- Функции панели ----------
-- Свои сайты: мастеру — все, участнику — только его.
create or replace function public.my_sites()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  result jsonb;
begin
  if auth.uid() is null then
    raise exception 'auth_required';
  end if;

  /* Заблокированный аккаунт не получает ни одного сайта в панели. */
  if not public.is_master()
     and exists (select 1 from public.account_blocks b where b.user_id = auth.uid()) then
    return '[]'::jsonb;
  end if;

  if public.is_master() then
    select coalesce(jsonb_agg(jsonb_build_object(
      'slug', t.slug,
      'published', t.published,
      'data', t.data,
      'role', 'master',
      'bookings', (select count(*) from public.bookings b where b.tenant_id = t.id)
    ) order by t.created_at), '[]'::jsonb) into result
    from public.tenants t;
  else
    select coalesce(jsonb_agg(jsonb_build_object(
      'slug', t.slug,
      'published', t.published,
      'data', t.data,
      'role', 'owner',
      'bookings', (select count(*) from public.bookings b where b.tenant_id = t.id)
    ) order by t.created_at), '[]'::jsonb) into result
    from public.tenants t
    join public.tenant_members m on m.tenant_id = t.id
    where m.user_id = auth.uid();
  end if;

  return result;
end $$;

-- Данные сайта приходят из браузера: оставляем только известные поля,
-- ограничиваем размеры и типы (те же лимиты, что в server/validate.js).
-- Клиент тоже проверяет, но RPC можно вызвать напрямую.
create or replace function public.sanitize_site_data(p_data jsonb)
returns jsonb
language plpgsql
immutable
set search_path = public, pg_temp
as $$
declare
  cleaned jsonb;
  limits jsonb := '{
    "name": 60, "tagline": 140, "phone": 40, "address": 200, "hours": 120,
    "telegram": 500, "gis": 500, "accent": 9, "hero": 300
  }'::jsonb;
  svc_limits jsonb := '{"id": 40, "name": 120, "desc": 400, "price": 60, "photo": 400}'::jsonb;
begin
  if p_data is null then
    return '{}'::jsonb;
  end if;
  if jsonb_typeof(p_data) <> 'object' then
    raise exception 'bad_data';
  end if;
  if octet_length(p_data::text) > 65536 then
    raise exception 'data_too_large';
  end if;

  select coalesce(jsonb_object_agg(kv.key, kv.value), '{}'::jsonb) into cleaned
  from jsonb_each(p_data) as kv
  where (limits ? kv.key) or kv.key = 'services';

  if exists (
    select 1 from jsonb_each(cleaned) as kv
    where kv.key <> 'services'
      and (jsonb_typeof(kv.value) <> 'string'
       or char_length(kv.value #>> '{}') > (limits ->> kv.key)::int)
  ) then
    raise exception 'bad_data';
  end if;
  if cleaned ? 'accent'
     and (cleaned ->> 'accent') !~ '^#([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$' then
    raise exception 'bad_data';
  end if;

  if cleaned ? 'services' then
    if jsonb_typeof(cleaned -> 'services') <> 'array' then
      raise exception 'bad_data';
    end if;
    if jsonb_array_length(cleaned -> 'services') > 60 then
      raise exception 'data_too_large';
    end if;
    if exists (
      select 1 from jsonb_array_elements(cleaned -> 'services') as svc
      where jsonb_typeof(svc) <> 'object'
    ) then
      raise exception 'bad_data';
    end if;
    if exists (
      select 1
      from jsonb_array_elements(cleaned -> 'services') as svc,
           jsonb_each(svc) as kv
      where not (svc_limits ? kv.key)
         or jsonb_typeof(kv.value) <> 'string'
         or char_length(kv.value #>> '{}') > (svc_limits ->> kv.key)::int
    ) then
      raise exception 'bad_data';
    end if;
  end if;

  return cleaned;
end $$;

create or replace function public.admin_create_site(p_slug text, p_data jsonb, p_published boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  s text := lower(trim(coalesce(p_slug, '')));
  t public.tenants;
begin
  if not public.is_master() then
    raise exception 'forbidden';
  end if;
  if s !~ '^[a-z0-9][a-z0-9-]{1,38}$' then
    raise exception 'bad_slug';
  end if;
  if s in ('admin', 'www', 'api', 'claim', 'master', 'assets', 'icons') then
    raise exception 'reserved_slug';
  end if;
  if exists (select 1 from public.tenants where slug = s) then
    raise exception 'slug_taken';
  end if;

  insert into public.tenants (slug, published, data)
  values (s, coalesce(p_published, false), public.sanitize_site_data(p_data))
  returning * into t;

  return jsonb_build_object('slug', t.slug, 'published', t.published, 'data', t.data);
end $$;

create or replace function public.admin_update_site(p_slug text, p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  t public.tenants;
begin
  select * into t from public.tenants where slug = lower(coalesce(p_slug, ''));
  if not found then
    raise exception 'site_not_found';
  end if;
  if not (public.is_master() or public.is_member(t.id)) then
    raise exception 'forbidden';
  end if;

  update public.tenants
  set data = public.sanitize_site_data(p_data), updated_at = now()
  where id = t.id
  returning * into t;

  return jsonb_build_object('slug', t.slug, 'published', t.published, 'data', t.data);
end $$;

create or replace function public.admin_set_published(p_slug text, p_published boolean)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  t public.tenants;
begin
  if not public.is_master() then
    raise exception 'forbidden';
  end if;
  update public.tenants
  set published = coalesce(p_published, false), updated_at = now()
  where slug = lower(coalesce(p_slug, ''))
  returning * into t;
  if not found then
    raise exception 'site_not_found';
  end if;
  return jsonb_build_object('slug', t.slug, 'published', t.published);
end $$;

create or replace function public.admin_delete_site(p_slug text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  removed integer;
  s text := lower(coalesce(p_slug, ''));
begin
  if not public.is_master() then
    raise exception 'forbidden';
  end if;
  /* Фото сайта лежат в публичном bucket: удаляем их вместе с сайтом.
     Если у роли нет прав на storage.objects — не ломаем удаление сайта. */
  begin
    delete from storage.objects
    where bucket_id = 'photos' and split_part(name, '/', 1) = s;
  exception when insufficient_privilege then
    null;
  end;
  /* Основного сайта нет: мастер удаляет любой, заявки уходят каскадом. */
  delete from public.tenants where slug = s;
  get diagnostics removed = row_count;
  return removed > 0;
end $$;

-- Приглашение: одноразовая ссылка на регистрацию владельца.
-- Живёт 7 дней; если указан email, принять его сможет только этот адрес.
drop function if exists public.admin_invite(text);
create or replace function public.admin_invite(p_slug text, p_email text default null)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  token text := encode(gen_random_bytes(16), 'hex');
  email text := nullif(lower(trim(coalesce(p_email, ''))), '');
begin
  if not public.is_master() then
    raise exception 'forbidden';
  end if;
  if email is not null and email !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' then
    raise exception 'bad_email';
  end if;
  update public.tenants
  set invite_token = token,
      invite_email = email,
      invite_expires_at = now() + interval '7 days',
      updated_at = now()
  where slug = lower(coalesce(p_slug, ''));
  if not found then
    raise exception 'site_not_found';
  end if;
  return token;
end $$;

create or replace function public.claim_site(p_token text)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  t public.tenants;
  user_email text;
begin
  if auth.uid() is null then
    raise exception 'auth_required';
  end if;
  if exists (select 1 from public.account_blocks b where b.user_id = auth.uid()) then
    raise exception 'account_blocked';
  end if;
  select * into t
  from public.tenants
  where invite_token = coalesce(p_token, '')
  for update;
  if not found then
    raise exception 'invite_invalid';
  end if;
  if t.invite_expires_at is null or t.invite_expires_at <= now() then
    raise exception 'invite_expired';
  end if;
  if t.invite_email is not null then
    select lower(u.email) into user_email from auth.users u where u.id = auth.uid();
    if user_email is null or user_email <> t.invite_email then
      raise exception 'invite_invalid';
    end if;
  end if;

  insert into public.tenant_members (tenant_id, user_id)
  values (t.id, auth.uid())
  on conflict do nothing;

  update public.tenants
  set invite_token = null, invite_email = null, invite_expires_at = null
  where id = t.id;
  return t.slug;
end $$;

-- Привязка существующего пользователя по email: мастер создаёт учётку
-- в Supabase, панель связывает её с сайтом.
create or replace function public.admin_bind_email(p_slug text, p_email text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  t public.tenants;
  uid uuid;
begin
  if not public.is_master() then
    raise exception 'forbidden';
  end if;
  select * into t from public.tenants where slug = lower(coalesce(p_slug, ''));
  if not found then
    raise exception 'site_not_found';
  end if;

  select u.id into uid from auth.users u where lower(u.email) = lower(trim(coalesce(p_email, '')));
  if uid is null then
    raise exception 'user_not_found';
  end if;

  insert into public.tenant_members (tenant_id, user_id)
  values (t.id, uid)
  on conflict do nothing;

  return jsonb_build_object('slug', t.slug, 'email', lower(trim(p_email)));
end $$;

create or replace function public.admin_members(p_slug text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  t public.tenants;
  result jsonb;
begin
  select * into t from public.tenants where slug = lower(coalesce(p_slug, ''));
  if not found then
    raise exception 'site_not_found';
  end if;
  if not (public.is_master() or public.is_member(t.id)) then
    raise exception 'forbidden';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'email', coalesce(u.email, ''),
    'userId', m.user_id
  ) order by u.email), '[]'::jsonb) into result
  from public.tenant_members m
  join auth.users u on u.id = m.user_id
  where m.tenant_id = t.id;

  return result;
end $$;

create or replace function public.admin_remove_member(p_slug text, p_email text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  t public.tenants;
  removed integer;
begin
  if not public.is_master() then
    raise exception 'forbidden';
  end if;
  select * into t from public.tenants where slug = lower(coalesce(p_slug, ''));
  if not found then
    raise exception 'site_not_found';
  end if;

  delete from public.tenant_members m
  using auth.users u
  where m.user_id = u.id
    and m.tenant_id = t.id
    and lower(u.email) = lower(trim(coalesce(p_email, '')));
  get diagnostics removed = row_count;
  return removed > 0;
end $$;

create or replace function public.admin_bookings(p_slug text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  t public.tenants;
  result jsonb;
begin
  select * into t from public.tenants where slug = lower(coalesce(p_slug, ''));
  if not found then
    raise exception 'site_not_found';
  end if;
  if not (public.is_master() or public.is_member(t.id)) then
    raise exception 'forbidden';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', b.id,
    'iso', b.iso,
    'phone', b.phone,
    'reason', b.reason,
    'createdAt', b.created_at
  ) order by b.iso), '[]'::jsonb) into result
  from public.bookings b
  where b.tenant_id = t.id;

  return result;
end $$;

create or replace function public.admin_delete_booking(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  t_id uuid;
  removed integer;
begin
  select tenant_id into t_id from public.bookings where id = p_id;
  if t_id is null then
    return false;
  end if;
  if not (public.is_master() or public.is_member(t_id)) then
    raise exception 'forbidden';
  end if;

  delete from public.bookings where id = p_id;
  get diagnostics removed = row_count;
  return removed > 0;
end $$;

-- Назначение мастера. Первого мастера задают вручную в SQL Editor
-- (см. README): вызывать функцию до его появления больше нельзя, иначе
-- любой зарегистрированный пользователь мог бы забрать платформу.
create or replace function public.grant_master(p_email text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  uid uuid;
begin
  if not public.is_master() then
    raise exception 'forbidden';
  end if;

  select u.id into uid from auth.users u where lower(u.email) = lower(trim(coalesce(p_email, '')));
  if uid is null then
    raise exception 'user_not_found';
  end if;

  insert into public.profiles (user_id, is_master) values (uid, true)
  on conflict (user_id) do update set is_master = true;

  return jsonb_build_object('email', lower(trim(p_email)), 'master', true);
end $$;

-- Старые сигнатуры (однотенантная версия) больше не нужны.
-- cancel_booking(uuid, text) сюда не входит: у новой версии та же сигнатура,
-- и drop удалил бы только что созданную функцию.
drop function if exists public.public_taken_days();
drop function if exists public.create_booking(date, text, text, text);
drop function if exists public.my_bookings(text);

-- ---------- Аккаунты: блокировка, отзыв доступа, удаление ----------
-- Управлять может только главный админ (is_master). Свою учётку и других
-- мастеров трогать нельзя: платформа не остаётся без владельца.
create or replace function public.master_accounts()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  result jsonb;
begin
  if not public.is_master() then
    raise exception 'forbidden';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'email', coalesce(u.email, ''),
    'userId', u.id,
    'master', coalesce(p.is_master, false),
    'blocked', (b.user_id is not null),
    'lastSignIn', u.last_sign_in_at,
    'sites', coalesce((
      select jsonb_agg(t.slug order by t.slug)
      from public.tenant_members m
      join public.tenants t on t.id = m.tenant_id
      where m.user_id = u.id
    ), '[]'::jsonb)
  ) order by coalesce(u.email, '')), '[]'::jsonb) into result
  from auth.users u
  left join public.profiles p on p.user_id = u.id
  left join public.account_blocks b on b.user_id = u.id;

  return result;
end $$;

create or replace function public.master_block_account(p_email text, p_blocked boolean default true)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  uid uuid;
  target_master boolean;
begin
  if not public.is_master() then
    raise exception 'forbidden';
  end if;

  select u.id, coalesce(p.is_master, false)
    into uid, target_master
  from auth.users u
  left join public.profiles p on p.user_id = u.id
  where lower(u.email) = lower(trim(coalesce(p_email, '')));

  if uid is null then
    raise exception 'user_not_found';
  end if;
  if uid = auth.uid() then
    raise exception 'cannot_modify_self';
  end if;
  if target_master then
    raise exception 'cannot_modify_master';
  end if;

  if coalesce(p_blocked, true) then
    insert into public.account_blocks (user_id) values (uid)
    on conflict (user_id) do nothing;
  else
    delete from public.account_blocks where user_id = uid;
  end if;
  return true;
end $$;

create or replace function public.master_revoke_site_access(p_email text, p_slug text default null)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  uid uuid;
  target_master boolean;
  removed integer;
  slug text := nullif(lower(trim(coalesce(p_slug, ''))), '');
begin
  if not public.is_master() then
    raise exception 'forbidden';
  end if;

  select u.id, coalesce(p.is_master, false)
    into uid, target_master
  from auth.users u
  left join public.profiles p on p.user_id = u.id
  where lower(u.email) = lower(trim(coalesce(p_email, '')));

  if uid is null then
    raise exception 'user_not_found';
  end if;
  if uid = auth.uid() or target_master then
    raise exception 'cannot_modify_master';
  end if;

  delete from public.tenant_members m
  using public.tenants t
  where t.id = m.tenant_id
    and m.user_id = uid
    and (slug is null or t.slug = slug);
  get diagnostics removed = row_count;
  return removed;
end $$;

create or replace function public.master_delete_account(p_email text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  uid uuid;
  target_master boolean;
  removed integer;
begin
  if not public.is_master() then
    raise exception 'forbidden';
  end if;

  select u.id, coalesce(p.is_master, false)
    into uid, target_master
  from auth.users u
  left join public.profiles p on p.user_id = u.id
  where lower(u.email) = lower(trim(coalesce(p_email, '')));

  if uid is null then
    raise exception 'user_not_found';
  end if;
  if uid = auth.uid() or target_master then
    raise exception 'cannot_modify_master';
  end if;

  /* Профиль, участия и блокировка уходят каскадом. */
  delete from auth.users where id = uid;
  get diagnostics removed = row_count;
  if removed = 0 then
    raise exception 'delete_failed';
  end if;
  return true;
end $$;

-- ---------- Права на функции ----------
-- Только после того, как все функции созданы: revoke/grant на
-- несуществующую функцию — ошибка, и скрипт обрывается на ней.

revoke all on function public.site_config(text) from public;
revoke all on function public.create_booking(text, date, text, text, text) from public;
revoke all on function public.my_bookings(text, text) from public;
revoke all on function public.cancel_booking(uuid, text) from public;
revoke all on function public.my_sites() from public;
revoke all on function public.sanitize_site_data(jsonb) from public;
revoke all on function public.admin_create_site(text, jsonb, boolean) from public;
revoke all on function public.admin_update_site(text, jsonb) from public;
revoke all on function public.admin_set_published(text, boolean) from public;
revoke all on function public.admin_delete_site(text) from public;
revoke all on function public.admin_invite(text, text) from public;
revoke all on function public.claim_site(text) from public;
revoke all on function public.admin_bind_email(text, text) from public;
revoke all on function public.admin_members(text) from public;
revoke all on function public.admin_remove_member(text, text) from public;
revoke all on function public.admin_bookings(text) from public;
revoke all on function public.admin_delete_booking(uuid) from public;
revoke all on function public.grant_master(text) from public;
revoke all on function public.master_accounts() from public;
revoke all on function public.master_block_account(text, boolean) from public;
revoke all on function public.master_revoke_site_access(text, text) from public;
revoke all on function public.master_delete_account(text) from public;

grant execute on function public.site_config(text) to anon, authenticated;
grant execute on function public.create_booking(text, date, text, text, text) to anon, authenticated;
grant execute on function public.my_bookings(text, text) to anon, authenticated;
grant execute on function public.cancel_booking(uuid, text) to anon, authenticated;
grant execute on function public.my_sites() to authenticated;
grant execute on function public.admin_create_site(text, jsonb, boolean) to authenticated;
grant execute on function public.admin_update_site(text, jsonb) to authenticated;
grant execute on function public.admin_set_published(text, boolean) to authenticated;
grant execute on function public.admin_delete_site(text) to authenticated;
grant execute on function public.admin_invite(text, text) to authenticated;
grant execute on function public.claim_site(text) to authenticated;
grant execute on function public.admin_bind_email(text, text) to authenticated;
grant execute on function public.admin_members(text) to authenticated;
grant execute on function public.admin_remove_member(text, text) to authenticated;
grant execute on function public.admin_bookings(text) to authenticated;
grant execute on function public.admin_delete_booking(uuid) to authenticated;
grant execute on function public.grant_master(text) to authenticated;
grant execute on function public.master_accounts() to authenticated;
grant execute on function public.master_block_account(text, boolean) to authenticated;
grant execute on function public.master_revoke_site_access(text, text) to authenticated;
grant execute on function public.master_delete_account(text) to authenticated;

-- ---------- Фото ----------
-- Публичный bucket; путь объекта начинается со slug сайта: go-serves/hero.jpg.
-- Разрешены только картинки до 2 МБ: через Storage API можно загрузить
-- что угодно, если не ограничить bucket, и получить публичную ссылку.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists photos_read on storage.objects;
create policy photos_read on storage.objects
  for select using (bucket_id = 'photos');

drop policy if exists photos_insert on storage.objects;
create policy photos_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'photos'
    and (
      public.is_master()
      or exists (
        select 1 from public.tenants t
        where t.slug = split_part(name, '/', 1)
          and name ~ ('^' || t.slug || '/[A-Za-z0-9-]+[.](jpg|png|webp)$')
          and public.is_member(t.id)
      )
    )
  );

drop policy if exists photos_update on storage.objects;
create policy photos_update on storage.objects
  for update to authenticated
  using (
    bucket_id = 'photos'
    and (
      public.is_master()
      or exists (
        select 1 from public.tenants t
        where t.slug = split_part(name, '/', 1)
          and name ~ ('^' || t.slug || '/[A-Za-z0-9-]+[.](jpg|png|webp)$')
          and public.is_member(t.id)
      )
    )
  )
  with check (
    bucket_id = 'photos'
    and (
      public.is_master()
      or exists (
        select 1 from public.tenants t
        where t.slug = split_part(name, '/', 1)
          and name ~ ('^' || t.slug || '/[A-Za-z0-9-]+[.](jpg|png|webp)$')
          and public.is_member(t.id)
      )
    )
  );

drop policy if exists photos_delete on storage.objects;
create policy photos_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'photos'
    and (
      public.is_master()
      or exists (
        select 1 from public.tenants t
        where t.slug = split_part(name, '/', 1)
          and name ~ ('^' || t.slug || '/[A-Za-z0-9-]+[.](jpg|png|webp)$')
          and public.is_member(t.id)
      )
    )
  );

-- PostgREST держит схему в кэше: после DDL просим перечитать, иначе
-- новые функции отвечают «Could not find the function ... in the schema cache».
notify pgrst, 'reload schema';
