-- Disposable database only: verify the existing relational boundary and
-- first-writer-wins conditional update without changing the schema.
begin;
insert into auth.users(id,email) values
 ('a0000000-0000-4000-8000-000000000071','check71@example.invalid'),
 ('a0000000-0000-4000-8000-000000000072','check72@example.invalid');
do $$ begin
  if has_table_privilege('authenticated','public.learning_signals','INSERT,UPDATE,DELETE')
     or has_table_privilege('anon','public.learning_signals','INSERT,UPDATE,DELETE')
  then raise exception 'browser has evidence write privileges'; end if;
end $$;
set local role service_role;
insert into public.learning_sessions(id,user_id) values
 ('e0000000-0000-4000-8000-000000000071','a0000000-0000-4000-8000-000000000071');
insert into public.learning_signals(id,user_id,session_id,signal_type,metadata) values
 ('f0000000-0000-5000-8000-000000000071','a0000000-0000-4000-8000-000000000071','e0000000-0000-4000-8000-000000000071','independent_linear_pending_v1','{"version":"linear-check-v1","questions":["Solve 2x=6.","Solve -3x=9."]}');
do $$ declare affected integer; begin
  begin
    insert into public.learning_signals(id,user_id,session_id,signal_type) values
    ('f0000000-0000-5000-8000-000000000071','a0000000-0000-4000-8000-000000000071','e0000000-0000-4000-8000-000000000071','independent_linear_pending_v1');
    raise exception 'duplicate checkpoint accepted';
  exception when unique_violation then null; end;
  begin
    insert into public.learning_signals(id,user_id,session_id,signal_type) values
    ('f0000000-0000-5000-8000-000000000072','a0000000-0000-4000-8000-000000000072','e0000000-0000-4000-8000-000000000071','independent_linear_pending_v1');
    raise exception 'cross-owner checkpoint accepted';
  exception when foreign_key_violation then null; end;
  update public.learning_signals set signal_type='independent_linear_passed_v1',metadata='{"version":"linear-check-v1","score":2}'
    where id='f0000000-0000-5000-8000-000000000071' and user_id='a0000000-0000-4000-8000-000000000071' and session_id='e0000000-0000-4000-8000-000000000071' and signal_type='independent_linear_pending_v1';
  get diagnostics affected=row_count;
  if affected<>1 then raise exception 'first submit not committed'; end if;
  update public.learning_signals set signal_type='independent_linear_review_v1',metadata='{"version":"linear-check-v1","score":0}'
    where id='f0000000-0000-5000-8000-000000000071' and user_id='a0000000-0000-4000-8000-000000000071' and session_id='e0000000-0000-4000-8000-000000000071' and signal_type='independent_linear_pending_v1';
  get diagnostics affected=row_count;
  if affected<>0 then raise exception 'replayed submission changed evidence'; end if;
  if not exists(select 1 from public.learning_signals where id='f0000000-0000-5000-8000-000000000071' and signal_type='independent_linear_passed_v1' and metadata='{"version":"linear-check-v1","score":2}'::jsonb) then raise exception 'terminal evidence incorrect'; end if;
end $$;

-- Versioned evidence is compatible with existing schema and legacy rows.
insert into public.learning_sessions(id,user_id) values
 ('e0000000-0000-4000-8000-000000000073','a0000000-0000-4000-8000-000000000071'),
 ('e0000000-0000-4000-8000-000000000074','a0000000-0000-4000-8000-000000000072');
insert into public.learning_signals(id,user_id,session_id,signal_type,metadata,created_at) values
 ('f0000000-0000-5000-8000-000000000073','a0000000-0000-4000-8000-000000000071','e0000000-0000-4000-8000-000000000073','independent_linear_review_v1',
 '{"version":"linear-check-v2","score":1,"family":"two_step","difficulty":"standard","settledAt":"2026-12-30T00:01:00Z"}','2026-12-30T00:00:00Z'),
 ('f0000000-0000-5000-8000-000000000074','a0000000-0000-4000-8000-000000000072','e0000000-0000-4000-8000-000000000074','independent_linear_pending_v1',
 '{"version":"linear-check-v2","family":"addition","difficulty":"standard","questions":["Solve x+2=3.","Solve x-5=7."]}','2026-12-30T00:00:00Z');
do $$ begin
  if (select count(*) from public.learning_signals where user_id='a0000000-0000-4000-8000-000000000071'
      and signal_type in ('independent_linear_passed_v1','independent_linear_review_v1')
      and metadata->>'version'='linear-check-v2' and created_at>='2026-12-01T00:00:00Z')<>1 then
    raise exception 'versioned owner evidence query mismatch'; end if;
  if exists(select 1 from public.learning_signals where id='f0000000-0000-5000-8000-000000000073' and (metadata ? 'questions' or metadata ? 'answers')) then
    raise exception 'terminal evidence retained answers or questions'; end if;
end $$;
-- Due reviews share the relational boundary but renew attempt tokens in place.
insert into public.learning_signals(id,user_id,session_id,signal_type,metadata,created_at) values
 ('f0000000-0000-5000-8000-000000000075','a0000000-0000-4000-8000-000000000071','e0000000-0000-4000-8000-000000000073','independent_linear_review_pending_v1','{"version":"linear-review-v1","attempt":"old","questions":["Solve 3x=9.","Solve 8 = 2y."]}','2026-12-31T00:00:00Z');
do $$ declare affected integer; begin
  update public.learning_signals set metadata='{"version":"linear-review-v1","attempt":"new","questions":["Solve 4x=12.","Solve 10 = 2y."]}', created_at='2026-12-31T01:00:00Z'
    where id='f0000000-0000-5000-8000-000000000075' and user_id='a0000000-0000-4000-8000-000000000071' and session_id='e0000000-0000-4000-8000-000000000073' and signal_type='independent_linear_review_pending_v1' and metadata->>'attempt'='old' and created_at='2026-12-31T00:00:00Z';
  get diagnostics affected=row_count;
  if affected<>1 then raise exception 'review renewal failed'; end if;
  update public.learning_signals set signal_type='independent_linear_review_retry_v1'
    where id='f0000000-0000-5000-8000-000000000075' and signal_type='independent_linear_review_pending_v1' and metadata->>'attempt'='old' and created_at='2026-12-31T00:00:00Z';
  get diagnostics affected=row_count;
  if affected<>0 then raise exception 'expired review attempt settled'; end if;
  update public.learning_signals set signal_type='independent_linear_review_passed_v1',metadata='{"version":"linear-review-v1","score":2}'
    where id='f0000000-0000-5000-8000-000000000075' and signal_type='independent_linear_review_pending_v1' and metadata->>'attempt'='new' and created_at='2026-12-31T01:00:00Z';
  get diagnostics affected=row_count;
  if affected<>1 then raise exception 'review settlement failed'; end if;
  update public.learning_signals set signal_type='independent_linear_review_retry_v1'
    where id='f0000000-0000-5000-8000-000000000075' and signal_type='independent_linear_review_pending_v1' and metadata->>'attempt'='new';
  get diagnostics affected=row_count;
  if affected<>0 then raise exception 'review replay changed settlement'; end if;
  if exists(select 1 from public.learning_signals where id='f0000000-0000-5000-8000-000000000075' and (metadata ? 'questions' or metadata ? 'answers' or metadata ? 'attempt')) then raise exception 'terminal review retained transient data'; end if;
end $$;
-- Applied contextual evidence uses the same owner FK and one terminal CAS.
insert into public.learning_signals(id,user_id,session_id,signal_type,metadata,created_at) values
 ('f0000000-0000-5000-8000-000000000076','a0000000-0000-4000-8000-000000000071','e0000000-0000-4000-8000-000000000073','independent_linear_transfer_pending_v1','{"version":"linear-transfer-v1","attempt":"old","variant":123}','2026-12-31T00:00:00Z');
do $$ declare affected integer; begin
  begin
    insert into public.learning_signals(id,user_id,session_id,signal_type) values
    ('f0000000-0000-5000-8000-000000000077','a0000000-0000-4000-8000-000000000072','e0000000-0000-4000-8000-000000000073','independent_linear_transfer_pending_v1');
    raise exception 'cross-owner transfer accepted';
  exception when foreign_key_violation then null; end;
  update public.learning_signals set metadata='{"version":"linear-transfer-v1","attempt":"new","variant":456}',created_at='2026-12-31T01:00:00Z'
    where id='f0000000-0000-5000-8000-000000000076' and user_id='a0000000-0000-4000-8000-000000000071' and session_id='e0000000-0000-4000-8000-000000000073' and signal_type='independent_linear_transfer_pending_v1' and metadata->>'attempt'='old' and created_at='2026-12-31T00:00:00Z';
  get diagnostics affected=row_count;
  if affected<>1 then raise exception 'applied renewal failed'; end if;
  update public.learning_signals set signal_type='independent_linear_transfer_settled_v1' where id='f0000000-0000-5000-8000-000000000076' and signal_type='independent_linear_transfer_pending_v1' and metadata->>'attempt'='old';
  get diagnostics affected=row_count;
  if affected<>0 then raise exception 'stale applied attempt settled'; end if;
  update public.learning_signals set signal_type='independent_linear_transfer_settled_v1',metadata='{"version":"linear-transfer-v1","variant":456,"results":[{"modelCorrect":true,"answerCorrect":false},{"modelCorrect":false,"answerCorrect":true}]}'
    where id='f0000000-0000-5000-8000-000000000076' and user_id='a0000000-0000-4000-8000-000000000071' and session_id='e0000000-0000-4000-8000-000000000073' and signal_type='independent_linear_transfer_pending_v1' and metadata->>'attempt'='new' and created_at='2026-12-31T01:00:00Z';
  get diagnostics affected=row_count;
  if affected<>1 then raise exception 'applied settlement failed'; end if;
  update public.learning_signals set metadata='{}' where id='f0000000-0000-5000-8000-000000000076' and signal_type='independent_linear_transfer_pending_v1' and metadata->>'attempt'='new';
  get diagnostics affected=row_count;
  if affected<>0 then raise exception 'applied replay modified terminal evidence'; end if;
  if exists(select 1 from public.learning_signals where id='f0000000-0000-5000-8000-000000000076' and (metadata ? 'questions' or metadata ? 'answers' or metadata ? 'responses' or metadata ? 'attempt')) then raise exception 'applied result retained transient inputs'; end if;
end $$;
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000072',true);
do $$ begin
  if exists(select 1 from public.learning_signals where id in ('f0000000-0000-5000-8000-000000000071','f0000000-0000-5000-8000-000000000073','f0000000-0000-5000-8000-000000000075','f0000000-0000-5000-8000-000000000076')) then raise exception 'cross-owner read'; end if;
end $$;
reset role;
rollback;
select 'independent checkpoint ownership, grants, duplicate and settlement guards passed' as result;
