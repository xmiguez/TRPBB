-- TRPBB backend: fleet history, learned speeds, push alerts and user reports.
-- Apply with `supabase db push`. Scheduling of the ingest job lives in supabase/cron.sql
-- because it needs the deployed app URL and a secret.

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- ---------------------------------------------------------------------------
-- Fleet history (written by the ingest route with the service role only)
-- ---------------------------------------------------------------------------

create table public.fleet_positions (
  id bigint generated always as identity primary key,
  plate text not null,
  service_id text not null,
  lat double precision not null,
  lng double precision not null,
  along_m real,
  seen_at timestamptz not null,
  recorded_at timestamptz not null default now(),
  unique (plate, seen_at)
);

create index fleet_positions_service_idx on public.fleet_positions (service_id, plate, seen_at);
create index fleet_positions_recorded_idx on public.fleet_positions (recorded_at desc);

alter table public.fleet_positions enable row level security;

-- ---------------------------------------------------------------------------
-- Aggregates (read through the API with the service role)
-- ---------------------------------------------------------------------------

create table public.segment_speeds (
  service_id text not null,
  segment int not null,
  hour smallint not null check (hour between 0 and 23),
  day_type text not null check (day_type in ('L', 'S', 'D')),
  speed_mps real not null,
  samples int not null,
  updated_at timestamptz not null default now(),
  primary key (service_id, segment, hour, day_type)
);

create table public.line_frequency (
  service_id text not null,
  hour smallint not null check (hour between 0 and 23),
  day_type text not null check (day_type in ('L', 'S', 'D')),
  buses_per_hour real not null,
  headway_s real not null,
  days int not null,
  updated_at timestamptz not null default now(),
  primary key (service_id, hour, day_type)
);

alter table public.segment_speeds enable row level security;
alter table public.line_frequency enable row level security;

-- Speeds are measured per 250 m of route, only while moving, and blended into the
-- stored value weighted by sample count (capped so old data fades out).
-- Frequency counts how many buses cross the middle of each service per hour.
-- Only whole past hours are used so a half-recorded hour never lowers the numbers.
create or replace function public.refresh_aggregates(window_hours int default 24)
returns void
language plpgsql
as $$
declare
  window_end timestamptz := date_trunc('hour', now());
  window_start timestamptz := date_trunc('hour', now()) - make_interval(hours => window_hours);
begin
  drop table if exists tmp_moves;
  create temporary table tmp_moves on commit drop as
  select service_id, plate, prev_along, along_m, prev_seen, seen_at
  from (
    select
      service_id,
      plate,
      along_m,
      seen_at,
      lag(along_m) over w as prev_along,
      lag(seen_at) over w as prev_seen
    from public.fleet_positions
    where recorded_at >= window_start
      and recorded_at < window_end
      and along_m is not null
    window w as (partition by plate, service_id order by seen_at)
  ) fixes
  where prev_along is not null
    and extract(epoch from seen_at - prev_seen) between 20 and 300;

  insert into public.segment_speeds as s (service_id, segment, hour, day_type, speed_mps, samples)
  select
    service_id,
    segment,
    hour,
    day_type,
    percentile_cont(0.5) within group (order by mps),
    count(*)
  from (
    select
      service_id,
      floor(prev_along / 250)::int as segment,
      extract(hour from prev_seen at time zone 'America/Santiago')::smallint as hour,
      case extract(isodow from prev_seen at time zone 'America/Santiago')
        when 6 then 'S'
        when 7 then 'D'
        else 'L'
      end as day_type,
      (along_m - prev_along)::double precision
        / extract(epoch from seen_at - prev_seen)::double precision as mps
    from tmp_moves
  ) moves
  where mps between 1 and 22
  group by service_id, segment, hour, day_type
  having count(*) >= 3
  on conflict (service_id, segment, hour, day_type) do update
  set speed_mps = (s.speed_mps * least(s.samples, 500) + excluded.speed_mps * excluded.samples)
                  / (least(s.samples, 500) + excluded.samples),
      samples = least(s.samples, 500) + excluded.samples,
      updated_at = now();

  insert into public.line_frequency as f (service_id, hour, day_type, buses_per_hour, headway_s, days)
  select
    service_id,
    hour,
    day_type,
    avg(crossings),
    3600.0 / greatest(avg(crossings), 0.1),
    count(*)
  from (
    select
      m.service_id,
      (m.seen_at at time zone 'America/Santiago')::date as day,
      extract(hour from m.seen_at at time zone 'America/Santiago')::smallint as hour,
      case extract(isodow from m.seen_at at time zone 'America/Santiago')
        when 6 then 'S'
        when 7 then 'D'
        else 'L'
      end as day_type,
      count(*) as crossings
    from tmp_moves m
    join (
      select service_id, max(along_m) / 2 as ref_along
      from tmp_moves
      group by service_id
      having max(along_m) > 2000
    ) ref using (service_id)
    where m.prev_along < ref.ref_along and m.along_m >= ref.ref_along
    group by 1, 2, 3, 4
  ) per_hour
  group by service_id, hour, day_type
  on conflict (service_id, hour, day_type) do update
  set buses_per_hour = (f.buses_per_hour * least(f.days, 14) + excluded.buses_per_hour * excluded.days)
                       / (least(f.days, 14) + excluded.days),
      headway_s = 3600.0 / greatest(
        (f.buses_per_hour * least(f.days, 14) + excluded.buses_per_hour * excluded.days)
        / (least(f.days, 14) + excluded.days), 0.1),
      days = least(f.days, 14) + excluded.days,
      updated_at = now();
end;
$$;

create or replace function public.nightly_maintenance()
returns void
language plpgsql
as $$
begin
  perform public.refresh_aggregates(24);
  delete from public.fleet_positions where recorded_at < now() - interval '48 hours';
  delete from public.arrival_watches where expires_at < now() - interval '1 day';
end;
$$;

-- ---------------------------------------------------------------------------
-- Push alerts (each anonymous user only sees its own rows)
-- ---------------------------------------------------------------------------

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  endpoint text not null,
  p256dh text not null,
  auth_key text not null,
  created_at timestamptz not null default now(),
  unique (user_id, endpoint)
);

create table public.arrival_watches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  service_id text not null check (service_id ~ '^[A-Za-z0-9_-]{1,24}$'),
  stop_id text not null check (stop_id ~ '^[A-Za-z0-9_-]{1,24}$'),
  notify_within_s int not null default 180 check (notify_within_s between 60 and 900),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '2 hours',
  done_at timestamptz
);

create index arrival_watches_active_idx on public.arrival_watches (expires_at) where done_at is null;

alter table public.push_subscriptions enable row level security;
alter table public.arrival_watches enable row level security;

create policy "own subscriptions" on public.push_subscriptions
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "own watches" on public.arrival_watches
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create or replace function public.limit_active_watches()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (
    select count(*) from public.arrival_watches
    where user_id = new.user_id and done_at is null and expires_at > now()
  ) >= 20 then
    raise exception 'too many active watches';
  end if;
  return new;
end;
$$;

create trigger arrival_watches_limit
  before insert on public.arrival_watches
  for each row execute function public.limit_active_watches();

-- ---------------------------------------------------------------------------
-- User reports
-- ---------------------------------------------------------------------------

create table public.reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind text not null check (kind in ('stop_wrong', 'bus_missing', 'schedule_wrong', 'address_wrong', 'other')),
  service_id text check (service_id ~ '^[A-Za-z0-9_-]{1,24}$'),
  stop_id text check (stop_id ~ '^[A-Za-z0-9_-]{1,24}$'),
  lat double precision check (lat between -90 and 90),
  lng double precision check (lng between -180 and 180),
  note text check (char_length(note) <= 500),
  status text not null default 'open' check (status in ('open', 'reviewed', 'closed')),
  created_at timestamptz not null default now()
);

create index reports_status_idx on public.reports (status, created_at desc);

alter table public.reports enable row level security;

-- Counted in a security definer function so the policy does not read the table it guards.
create or replace function public.reports_last_hour()
returns int
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::int from public.reports
  where user_id = auth.uid() and created_at > now() - interval '1 hour'
$$;

create policy "insert own reports" on public.reports
  for insert to authenticated
  with check (user_id = (select auth.uid()) and public.reports_last_hour() < 10);

create policy "read own reports" on public.reports
  for select to authenticated
  using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Nightly maintenance: 07:00 UTC is 03:00-04:00 in Concepcion.
-- ---------------------------------------------------------------------------

select cron.schedule('trpbb-nightly', '0 7 * * *', 'select public.nightly_maintenance()');
