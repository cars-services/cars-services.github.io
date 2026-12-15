-- Поднимает лимиты сохранения услуг.
-- Выполните этот файл один раз в Supabase → SQL Editor (для проекта сайта).
-- После этого сайт принимает до 60 услуг, названия до 120, описания до 400 символов.
-- Безопасно запускать повторно.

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
  if octet_length(p_data::text) > 131072 then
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

grant execute on function public.sanitize_site_data(jsonb) to anon, authenticated;

-- Готово. Вернитесь в админку и нажмите «Сохранить услуги» ещё раз.
