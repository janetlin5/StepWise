-- Check both independently reconstructed databases. No synthetic writes.
begin;
set local enable_seqscan = off;
set local enable_bitmapscan = off;
do $$
declare
  plan json;
begin
  if to_regclass('stepwise_usage.usage_recovery_candidates') is not null
    or not exists (select 1 from pg_index where indexrelid = to_regclass('stepwise_usage.usage_events_unsettled_idx')
      and indrelid = 'stepwise_usage.usage_events'::regclass and indisvalid and indisready and indislive) then
    raise exception 'recovery index consolidation incorrect';
  end if;
  execute $sql$explain (format json, costs off)
    select id from stepwise_usage.usage_events
    where status in ('reserved','processing','uncertain') and created_at < now() - interval '15 minutes'
    order by created_at limit 25$sql$ into plan;
  if plan::text not like '%"Index Name": "usage_events_unsettled_idx"%' then
    raise exception 'retained index cannot serve ordered recovery query: %', plan;
  end if;
  if not exists (select 1 from pg_index where indexrelid = to_regclass('stepwise_usage.usage_events_active_dispatch_slot_unique')
    and indisunique and indisvalid and indisready) then
    raise exception 'dispatch concurrency index lost';
  end if;
end $$;
rollback;
\echo PASS: duplicate recovery index removed; retained index eligible for ordered unsettled query; unique dispatch index intact
