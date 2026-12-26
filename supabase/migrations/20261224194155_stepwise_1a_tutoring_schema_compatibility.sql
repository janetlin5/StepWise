alter table public.learning_sessions add column last_message_at timestamptz, add column pinned_problem text, add column uploaded_assets jsonb not null default '[]'::jsonb, add column tutor_thread jsonb not null default '{}'::jsonb, add column completed_at timestamptz;
alter table public.tutoring_summaries add column structured_summary jsonb not null default '{}'::jsonb;
alter table public.profiles add column updated_at timestamptz not null default now();
