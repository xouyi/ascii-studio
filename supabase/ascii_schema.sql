-- ASCII Studio: anonymous visit statistics.
--
-- Run this once in the Supabase SQL editor (it is safe to run again).
--
-- What it stores: one row per anonymous visitor (a random id made in the browser) and one row per
-- visit, with coarse, non-identifying details (referrer host, language, time zone, device class,
-- browser and OS family, screen size, country if the platform provides it). No IP address, no
-- user agent string, no file or picture data.
--
-- Security model: the browser only holds the publishable key. That key can do exactly one thing:
-- call public.ascii_track_visit(). It cannot read, update or delete anything:
--   * the tables live in the `ascii` schema, which the API roles cannot use at all;
--   * row level security is on with no policies, so even with a grant nothing would be visible;
--   * the function validates and trims every argument and throttles itself.
-- Read the data from the dashboard / SQL editor (or with the service role key on a server).

create schema if not exists ascii;

-- ------------------------------------------------------------------ tables

create table if not exists ascii.visitors (
  id             uuid primary key,
  first_seen     timestamptz not null default now(),
  last_seen      timestamptz not null default now(),
  visit_count    integer     not null default 1,
  first_referrer text,
  country        text,
  language       text,
  timezone       text,
  device         text,
  browser        text,
  os             text,
  screen_w       integer,
  screen_h       integer
);

create table if not exists ascii.visits (
  id          bigint generated always as identity primary key,
  visitor_id  uuid        not null references ascii.visitors (id) on delete cascade,
  started_at  timestamptz not null default now(),
  referrer    text,
  path        text,
  country     text,
  language    text,
  timezone    text,
  device      text,
  browser     text,
  os          text,
  screen_w    integer,
  screen_h    integer,
  app_version text
);

create index if not exists visits_started_at_idx on ascii.visits (started_at desc);
create index if not exists visits_visitor_idx    on ascii.visits (visitor_id, started_at desc);
create index if not exists visitors_first_seen_idx on ascii.visitors (first_seen desc);

-- ------------------------------------------------------------ lock it down

alter table ascii.visitors enable row level security;
alter table ascii.visits   enable row level security;
-- No policies on purpose: with RLS on and no policy, the API roles can do nothing with these tables.

revoke all on schema ascii from public, anon, authenticated;
revoke all on all tables    in schema ascii from public, anon, authenticated;
revoke all on all sequences in schema ascii from public, anon, authenticated;
alter default privileges in schema ascii revoke all on tables    from public, anon, authenticated;
alter default privileges in schema ascii revoke all on sequences from public, anon, authenticated;
alter default privileges in schema ascii revoke all on functions from public, anon, authenticated;

-- ---------------------------------------------------------------- recording

-- Trims a text argument, turns blanks into null and cuts it to a maximum length.
create or replace function ascii.clean(p_value text, p_max integer)
returns text
language sql
immutable
set search_path = ''
as $$
  select nullif(left(btrim(regexp_replace(coalesce(p_value, ''), '[[:cntrl:]]', '', 'g')), p_max), '');
$$;

create or replace function ascii.track_visit(
  p_visitor     uuid,
  p_referrer    text,
  p_path        text,
  p_language    text,
  p_timezone    text,
  p_device      text,
  p_browser     text,
  p_os          text,
  p_screen_w    integer,
  p_screen_h    integer,
  p_app_version text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now      timestamptz := now();
  v_last     timestamptz;
  v_recent   integer;
  v_country  text;
  v_referrer text := ascii.clean(p_referrer, 120);
  v_path     text := ascii.clean(p_path, 120);
  v_language text := ascii.clean(p_language, 16);
  v_timezone text := ascii.clean(p_timezone, 64);
  v_device   text := lower(ascii.clean(p_device, 16));
  v_browser  text := ascii.clean(p_browser, 24);
  v_os       text := ascii.clean(p_os, 24);
  v_version  text := ascii.clean(p_app_version, 24);
  v_w        integer := case when p_screen_w between 1 and 20000 then p_screen_w end;
  v_h        integer := case when p_screen_h between 1 and 20000 then p_screen_h end;
begin
  if p_visitor is null then
    return;
  end if;

  -- Flood guard: the endpoint is public, so cap how fast the tables can grow.
  select count(*) into v_recent from ascii.visits where started_at > v_now - interval '1 minute';
  if v_recent >= 300 then
    return;
  end if;
  -- Daily cap as well: the minute cap alone still lets a script add 430,000 rows a day.
  select count(*) into v_recent from ascii.visits where started_at > v_now - interval '1 day';
  if v_recent >= 20000 then
    return;
  end if;

  if v_device is null or v_device not in ('desktop', 'mobile', 'tablet') then
    v_device := 'other';
  end if;

  -- Country only, when the platform passes it along. The IP address is never read or stored.
  begin
    v_country := upper(ascii.clean(current_setting('request.headers', true)::json ->> 'cf-ipcountry', 2));
  exception when others then
    v_country := null;
  end;

  insert into ascii.visitors (id, first_seen, last_seen, visit_count, first_referrer, country, language, timezone, device, browser, os, screen_w, screen_h)
  values (p_visitor, v_now, v_now, 1, v_referrer, v_country, v_language, v_timezone, v_device, v_browser, v_os, v_w, v_h)
  on conflict (id) do nothing;

  if found then
    -- First time this visitor is seen.
    insert into ascii.visits (visitor_id, started_at, referrer, path, country, language, timezone, device, browser, os, screen_w, screen_h, app_version)
    values (p_visitor, v_now, v_referrer, v_path, v_country, v_language, v_timezone, v_device, v_browser, v_os, v_w, v_h, v_version);
    return;
  end if;

  select last_seen into v_last from ascii.visitors where id = p_visitor for update;

  -- Reloads and tabs within half an hour belong to the same visit.
  if v_last > v_now - interval '30 minutes' then
    update ascii.visitors set last_seen = v_now where id = p_visitor;
    return;
  end if;

  update ascii.visitors
     set last_seen   = v_now,
         visit_count = visit_count + 1,
         country     = coalesce(v_country, country),
         language    = coalesce(v_language, language),
         timezone    = coalesce(v_timezone, timezone),
         device      = v_device,
         browser     = coalesce(v_browser, browser),
         os          = coalesce(v_os, os),
         screen_w    = coalesce(v_w, screen_w),
         screen_h    = coalesce(v_h, screen_h)
   where id = p_visitor;

  insert into ascii.visits (visitor_id, started_at, referrer, path, country, language, timezone, device, browser, os, screen_w, screen_h, app_version)
  values (p_visitor, v_now, v_referrer, v_path, v_country, v_language, v_timezone, v_device, v_browser, v_os, v_w, v_h, v_version);
end;
$$;

-- The only thing the API exposes: a thin wrapper in `public`, so the `ascii` schema itself never
-- has to be added to the API's exposed schemas.
create or replace function public.ascii_track_visit(
  p_visitor     uuid,
  p_referrer    text default null,
  p_path        text default null,
  p_language    text default null,
  p_timezone    text default null,
  p_device      text default null,
  p_browser     text default null,
  p_os          text default null,
  p_screen_w    integer default null,
  p_screen_h    integer default null,
  p_app_version text default null
)
returns void
language sql
security definer
set search_path = ''
as $$
  select ascii.track_visit(p_visitor, p_referrer, p_path, p_language, p_timezone, p_device, p_browser, p_os, p_screen_w, p_screen_h, p_app_version);
$$;

revoke all on function ascii.clean(text, integer) from public, anon, authenticated;
revoke all on function ascii.track_visit(uuid, text, text, text, text, text, text, text, integer, integer, text) from public, anon, authenticated;
revoke all on function public.ascii_track_visit(uuid, text, text, text, text, text, text, text, integer, integer, text) from public;
grant execute on function public.ascii_track_visit(uuid, text, text, text, text, text, text, text, integer, integer, text) to anon, authenticated;

-- ------------------------------------------------------------------ reports
-- For you, in the SQL editor. `security_invoker` makes the views obey the caller's rights, so they
-- expose nothing to the API roles either.

create or replace view ascii.daily_stats with (security_invoker = on) as
select
  d.day,
  d.visits,
  d.visitors,
  coalesce(n.new_visitors, 0)              as new_visitors,
  d.visitors - coalesce(n.new_visitors, 0) as returning_visitors
from (
  select started_at::date as day, count(*) as visits, count(distinct visitor_id) as visitors
  from ascii.visits
  group by 1
) d
left join (
  select first_seen::date as day, count(*) as new_visitors
  from ascii.visitors
  group by 1
) n using (day)
order by d.day desc;

create or replace view ascii.top_referrers with (security_invoker = on) as
select coalesce(referrer, '(direct)') as referrer, count(*) as visits, count(distinct visitor_id) as visitors
from ascii.visits
group by 1
order by visits desc;

create or replace view ascii.by_country with (security_invoker = on) as
select coalesce(country, '(unknown)') as country, count(*) as visits, count(distinct visitor_id) as visitors
from ascii.visits
group by 1
order by visits desc;

create or replace view ascii.by_device with (security_invoker = on) as
select device, browser, os, count(*) as visits, count(distinct visitor_id) as visitors
from ascii.visits
group by 1, 2, 3
order by visits desc;

create or replace view ascii.totals with (security_invoker = on) as
select
  (select count(*) from ascii.visitors)                                          as visitors,
  (select count(*) from ascii.visits)                                            as visits,
  (select count(*) from ascii.visitors where visit_count > 1)                    as returning_visitors,
  (select count(*) from ascii.visits where started_at > now() - interval '24 hours') as visits_last_24h,
  (select count(*) from ascii.visits where started_at > now() - interval '7 days')   as visits_last_7d;

revoke all on all tables in schema ascii from public, anon, authenticated;
