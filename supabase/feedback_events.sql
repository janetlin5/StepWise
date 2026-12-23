create table if not exists public.feedback_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  category text not null default 'Other',
  message text not null,
  page_url text default '',
  context jsonb not null default '{}'::jsonb,
  browser jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.feedback_events enable row level security;

-- Feedback is written by the server after validation and identity attribution.
-- Keep direct client access disabled, including on existing installations.
drop policy if exists "Anyone can send feedback" on public.feedback_events;
revoke all privileges on table public.feedback_events from public, anon, authenticated;
grant select, insert, update, delete, truncate, references, trigger on table public.feedback_events to service_role;
