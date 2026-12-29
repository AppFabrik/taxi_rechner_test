-- Taxi Pfeiffer backend replacement.
-- The old Bewerbungen tables were empty when this migration was applied.
drop table if exists public.application_files cascade;
drop table if exists public.applications cascade;
drop table if exists public.application_intake_limits cascade;

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;

create table public.taxi_settings (
  id boolean primary key default true check (id = true),
  company_name text not null default 'Taxi Pfeiffer Blankenburg',
  phone_display text not null default '03944-35 32 91',
  phone_e164 text not null default '+493944353291',
  whatsapp_phone text not null default '4939443687740',
  depot_name text not null default 'Betriebshof Taxi Pfeiffer',
  depot_address text not null default 'Westerhäuser Landstraße 17, 38889 Blankenburg',
  depot_lat double precision not null default 51.7952,
  depot_lon double precision not null default 10.9829,
  base_fare numeric(8,2) not null default 4.70,
  km_rate_first numeric(8,2) not null default 3.90,
  km_rate_middle numeric(8,2) not null default 2.90,
  km_rate_long numeric(8,2) not null default 2.70,
  wait_rate_hour numeric(8,2) not null default 50.00,
  night_start_hour smallint not null default 22 check (night_start_hour between 0 and 23),
  night_end_hour smallint not null default 6 check (night_end_hour between 0 and 23),
  surcharge_base numeric(8,2) not null default 1.00,
  surcharge_per_km numeric(8,2) not null default 0.20,
  tariff_status text not null default 'vorläufig' check (tariff_status in ('vorläufig','amtlich geprüft')),
  tariff_note text not null default 'Kilometerstaffel gemäß Tarifstand ab 15.02.2026; Grundgebühr, Wartepreis und Zuschläge müssen noch mit der aktuellen amtlichen Lesefassung abgeglichen werden.',
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);
insert into public.taxi_settings(id) values(true);

create table public.taxi_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'admin' check (role='admin'),
  created_at timestamptz not null default now()
);
create table public.taxi_request_limits (
  id bigint generated always as identity primary key,
  ip_hash text not null,
  created_at timestamptz not null default now()
);
create index taxi_request_limits_ip_created_idx on public.taxi_request_limits(ip_hash,created_at desc);
create table public.taxi_settings_audit (
  id bigint generated always as identity primary key,
  changed_by uuid references auth.users(id) on delete set null,
  changed_at timestamptz not null default now(),
  old_values jsonb not null,
  new_values jsonb not null
);

alter table public.taxi_settings enable row level security;
alter table public.taxi_admins enable row level security;
alter table public.taxi_request_limits enable row level security;
alter table public.taxi_settings_audit enable row level security;

create or replace function private.is_taxi_admin()
returns boolean language sql stable security definer set search_path=''
as $$ select exists(select 1 from public.taxi_admins a where a.user_id=(select auth.uid()) and a.role='admin'); $$;
revoke all on function private.is_taxi_admin() from public,anon;
grant execute on function private.is_taxi_admin() to authenticated,service_role;

create policy "Taxi admins can read settings" on public.taxi_settings for select to authenticated using(private.is_taxi_admin());
create policy "Taxi admins can update settings" on public.taxi_settings for update to authenticated using(private.is_taxi_admin()) with check(private.is_taxi_admin());
create policy "Taxi admins can read own admin record" on public.taxi_admins for select to authenticated using(user_id=(select auth.uid()));
create policy "Taxi admins can read audit log" on public.taxi_settings_audit for select to authenticated using(private.is_taxi_admin());
create policy "No client access to rate limits" on public.taxi_request_limits for all to anon,authenticated using(false) with check(false);

revoke all on public.taxi_settings from anon,authenticated;
grant select,update on public.taxi_settings to authenticated;
revoke all on public.taxi_admins from anon,authenticated;
grant select on public.taxi_admins to authenticated;
revoke all on public.taxi_request_limits from anon,authenticated;
revoke all on public.taxi_settings_audit from anon,authenticated;
grant select on public.taxi_settings_audit to authenticated;
grant all on public.taxi_settings,public.taxi_admins,public.taxi_request_limits,public.taxi_settings_audit to service_role;

create or replace function public.consume_taxi_request(p_ip_hash text,p_limit integer default 30,p_window_seconds integer default 60)
returns boolean language plpgsql security definer set search_path=''
as $$
declare request_count integer;
begin
  perform pg_advisory_xact_lock(hashtext(coalesce(p_ip_hash,'unknown')));
  select count(*) into request_count from public.taxi_request_limits
  where ip_hash=p_ip_hash and created_at>now()-make_interval(secs=>greatest(1,least(p_window_seconds,3600)));
  if request_count>=greatest(1,least(p_limit,300)) then return false; end if;
  insert into public.taxi_request_limits(ip_hash) values(p_ip_hash);
  delete from public.taxi_request_limits where created_at<now()-interval '2 days';
  return true;
end;
$$;
revoke all on function public.consume_taxi_request(text,integer,integer) from public;
grant execute on function public.consume_taxi_request(text,integer,integer) to service_role;

create or replace function private.audit_taxi_settings_update()
returns trigger language plpgsql security definer set search_path=''
as $$
begin
  insert into public.taxi_settings_audit(changed_by,old_values,new_values)
  values(auth.uid(),to_jsonb(old),to_jsonb(new));
  new.updated_at:=now();
  new.updated_by:=auth.uid();
  return new;
end;
$$;
revoke all on function private.audit_taxi_settings_update() from public,anon,authenticated;
create trigger taxi_settings_audit_update before update on public.taxi_settings
for each row execute function private.audit_taxi_settings_update();

create index if not exists taxi_settings_updated_by_idx on public.taxi_settings(updated_by);
create index if not exists taxi_settings_audit_changed_by_idx on public.taxi_settings_audit(changed_by);
