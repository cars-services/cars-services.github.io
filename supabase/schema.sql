-- Гарант авто: схема для Supabase (Postgres).
-- Выполните этот файл целиком в Supabase → SQL Editor → New query → Run.
-- Он создаёт таблицы, правила доступа (RLS) и функции, через которые сайт
-- работает без собственного сервера: заявки, занятые дни, панель владельца.

create extension if not exists pgcrypto with schema extensions;

-- ---------- Настройки сайта ----------
-- Одна строка: услуги, телефон, адрес, акцент, фото. Читают все, меняет владелец.
create table if not exists public.settings (
  id smallint primary key default 1 check (id = 1),
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

insert into public.settings (id, data) values (1, '{}'::jsonb)
on conflict (id) do nothing;

-- ---------- Заявки ----------
create table if not exists public.bookings (
  id uuid primary key default gen_random_uuid(),
  iso date not null unique,
  phone text not null check (char_length(phone) between 5 and 32),
  reason text not null check (char_length(reason) between 3 and 120),
  client_hash text not null,
  created_at timestamptz not null default now()
);

create index if not exists bookings_client_hash_idx on public.bookings (client_hash);

-- ---------- Доступ ----------
alter table public.settings enable row level security;
alter table public.bookings enable row level security;

drop policy if exists settings_read on public.settings;
create policy settings_read on public.settings
  for select using (true);

drop policy if exists settings_write on public.settings;
create policy settings_write on public.settings
  for update to authenticated using (true) with check (true);

drop policy if exists bookings_admin_read on public.bookings;
create policy bookings_admin_read on public.bookings
  for select to authenticated using (true);

drop policy if exists bookings_admin_delete on public.bookings;
create policy bookings_admin_delete on public.bookings
  for delete to authenticated using (true);

-- Прямая запись в bookings запрещена: только через функции ниже.

-- Права на таблицы: RLS фильтрует строки, но роль ещё должна иметь доступ
-- к самой таблице. В новых проектах Supabase эти grant'ы не выдаются
-- автоматически, поэтому выписываем их явно.
grant usage on schema public to anon, authenticated;
grant select on public.settings to anon, authenticated;
grant update on public.settings to authenticated;
grant select, delete on public.bookings to authenticated;
-- insert в bookings не выдаём: заявки создаёт только create_booking.

-- ---------- Функции ----------
-- Кто угодно: список занятых дней (без телефонов и причин).
create or replace function public.public_taken_days()
returns table (iso date)
language sql
security definer
set search_path = public
stable
as $$
  select b.iso from public.bookings b where b.iso >= current_date
$$;

-- Кто угодно: создать заявку. День уникален, дата — в пределах двух недель.
create or replace function public.create_booking(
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
  b public.bookings;
begin
  if p_client_id is null or char_length(p_client_id) < 20 then
    raise exception 'client_required';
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

  insert into public.bookings (iso, phone, reason, client_hash)
  values (p_iso, trim(p_phone), trim(p_reason), encode(digest(p_client_id, 'sha256'), 'hex'))
  returning * into b;

  return jsonb_build_object(
    'id', b.id, 'iso', b.iso, 'phone', b.phone, 'reason', b.reason,
    'createdAt', b.created_at
  );
exception
  when unique_violation then raise exception 'day_taken';
end $$;

-- Ключ устройства: свои заявки. Хеш не даёт узнать чужие по номеру телефона.
create or replace function public.my_bookings(p_client_id text)
returns setof public.bookings
language sql
security definer
set search_path = public, extensions
stable
as $$
  select b.* from public.bookings b
  where b.client_hash = encode(digest(coalesce(p_client_id, ''), 'sha256'), 'hex')
  order by b.iso
$$;

-- Ключ устройства: отменить только свою заявку.
create or replace function public.cancel_booking(p_id uuid, p_client_id text)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  removed int;
begin
  delete from public.bookings b
  where b.id = p_id
    and b.client_hash = encode(digest(coalesce(p_client_id, ''), 'sha256'), 'hex');
  get diagnostics removed = row_count;
  return removed > 0;
end $$;

-- ---------- Права вызова ----------
revoke all on function public.public_taken_days() from public;
revoke all on function public.create_booking(date, text, text, text) from public;
revoke all on function public.my_bookings(text) from public;
revoke all on function public.cancel_booking(uuid, text) from public;

grant execute on function public.public_taken_days() to anon, authenticated;
grant execute on function public.create_booking(date, text, text, text) to anon, authenticated;
grant execute on function public.my_bookings(text) to anon, authenticated;
grant execute on function public.cancel_booking(uuid, text) to anon, authenticated;

-- ---------- Фото услуг ----------
-- Публичный бакет: читают все, загружает только владелец после входа.
insert into storage.buckets (id, name, public)
values ('photos', 'photos', true)
on conflict (id) do nothing;

drop policy if exists photos_read on storage.objects;
create policy photos_read on storage.objects
  for select using (bucket_id = 'photos');

drop policy if exists photos_write on storage.objects;
create policy photos_write on storage.objects
  for insert to authenticated with check (bucket_id = 'photos');

drop policy if exists photos_update on storage.objects;
create policy photos_update on storage.objects
  for update to authenticated using (bucket_id = 'photos') with check (bucket_id = 'photos');

drop policy if exists photos_delete on storage.objects;
create policy photos_delete on storage.objects
  for delete to authenticated using (bucket_id = 'photos');
