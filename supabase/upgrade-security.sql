-- Догоняющая миграция к схеме безопасности сайта.
-- Применить в Supabase → SQL Editor, если база создавалась раньше.
-- Повторный запуск безопасен: функции пересоздаются, колонки и индексы
-- добавляются только при отсутствии.

-- Приглашение живёт ограниченное время и может быть привязано к email.
alter table public.tenants add column if not exists invite_email text;
alter table public.tenants add column if not exists invite_expires_at timestamptz;

create index if not exists bookings_tenant_created_idx on public.bookings (tenant_id, created_at);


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

-- ---------- Права на функции ----------
revoke all on function public.sanitize_site_data(jsonb) from public;
revoke all on function public.admin_invite(text, text) from public;
grant execute on function public.admin_invite(text, text) to authenticated;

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
