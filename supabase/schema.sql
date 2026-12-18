-- SpacePilot 성수 방문 기록 (Supabase SQL Editor에 그대로 붙여 넣어 실행)
-- 브라우저(anon 키)는 기록을 "넣기"만 할 수 있고, 읽기는 운영자(대시보드·service 키)만 한다.
create table if not exists public.events (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  visitor text not null check (char_length(visitor) <= 64),
  kind text not null check (kind in ('treasure', 'enter', 'view')),
  popup_id text check (char_length(popup_id) <= 16),
  item_id text check (char_length(item_id) <= 64),
  street text check (char_length(street) <= 40),
  device text check (device in ('mobile', 'desktop'))
);
alter table public.events enable row level security;
drop policy if exists "anyone can add an event" on public.events;
create policy "anyone can add an event" on public.events for insert to anon with check (true);
-- 읽기 정책은 일부러 만들지 않는다: 방문 기록은 운영자만 본다.

-- 운영자용 요약 (대시보드 SQL Editor에서 select * from public.event_summary;)
create or replace view public.event_summary with (security_invoker = true) as
select kind, coalesce(popup_id, item_id) as target, street, count(*) as times, count(distinct visitor) as people
from public.events group by 1, 2, 3 order by times desc;
