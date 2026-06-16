-- P110 SmoothRide V1 Supabase schema
-- 建議先在 Supabase SQL Editor 執行本檔案。
-- V1 策略：雲端只保存行程摘要與事件紀錄，不保存全程高頻原始感測資料。

create table if not exists public.p110_trips (
  trip_id text primary key,
  project text default 'P110 SmoothRide',
  driver_code text,
  vehicle_code text,
  mission_type text,
  mount_mode text,
  start_time timestamptz not null,
  end_time timestamptz,
  duration_seconds integer,
  sample_count integer default 0,
  comfort_score integer,
  avg_speed_kmh numeric,
  max_speed_kmh numeric,
  max_jerk numeric,
  harsh_accel_count integer default 0,
  harsh_brake_count integer default 0,
  sharp_turn_count integer default 0,
  bump_count integer default 0,
  driver_event_count integer default 0,
  road_event_count integer default 0,
  mixed_event_count integer default 0,
  created_at timestamptz default now()
);

create table if not exists public.p110_events (
  id text primary key,
  trip_id text references public.p110_trips(trip_id) on delete cascade,
  timestamp timestamptz not null,
  event_type text not null,
  event_source text check (event_source in ('driver','road','mixed','unknown')) default 'unknown',
  title text,
  severity text check (severity in ('low','medium','high')) default 'low',
  reason text,
  speed_kmh numeric,
  longitudinal_accel numeric,
  lateral_accel numeric,
  vertical_accel numeric,
  jerk numeric,
  latitude numeric,
  longitude numeric,
  created_at timestamptz default now()
);

create index if not exists idx_p110_events_trip_id on public.p110_events(trip_id);
create index if not exists idx_p110_events_timestamp on public.p110_events(timestamp);
create index if not exists idx_p110_events_type_source on public.p110_events(event_type, event_source);

alter table public.p110_trips enable row level security;
alter table public.p110_events enable row level security;

-- Prototype policy: allow anonymous insert and read.
-- 正式派車版應改為 authenticated users + unit/driver 權限控管。
drop policy if exists "p110_trips_select_all" on public.p110_trips;
drop policy if exists "p110_trips_insert_all" on public.p110_trips;
drop policy if exists "p110_events_select_all" on public.p110_events;
drop policy if exists "p110_events_insert_all" on public.p110_events;

create policy "p110_trips_select_all" on public.p110_trips for select using (true);
create policy "p110_trips_insert_all" on public.p110_trips for insert with check (true);
create policy "p110_events_select_all" on public.p110_events for select using (true);
create policy "p110_events_insert_all" on public.p110_events for insert with check (true);
