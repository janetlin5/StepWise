-- Phase 1B.6F: remove one redundant, non-constraint index only.
-- Keep the original recovery index and abort on any catalog drift.
begin;
set local lock_timeout = '5s';
lock table stepwise_usage.usage_events in share mode;
do $$
declare
  keep_oid oid := to_regclass('stepwise_usage.usage_events_unsettled_idx');
  drop_oid oid := to_regclass('stepwise_usage.usage_recovery_candidates');
begin
  if keep_oid is null or drop_oid is null or not exists (
    select 1
    from pg_index k join pg_index d on d.indrelid = k.indrelid
    join pg_class kc on kc.oid = k.indexrelid
    join pg_class dc on dc.oid = d.indexrelid
    where k.indexrelid = keep_oid and d.indexrelid = drop_oid
      and k.indrelid = 'stepwise_usage.usage_events'::regclass
      and kc.relam = dc.relam and kc.reltablespace = dc.reltablespace
      and kc.reloptions is not distinct from dc.reloptions
      and k.indnatts = d.indnatts and k.indnkeyatts = d.indnkeyatts
      and k.indkey = d.indkey and k.indclass = d.indclass
      and k.indcollation = d.indcollation and k.indoption = d.indoption
      and pg_get_expr(k.indpred,k.indrelid) is not distinct from pg_get_expr(d.indpred,d.indrelid)
      and pg_get_expr(k.indexprs,k.indrelid) is not distinct from pg_get_expr(d.indexprs,d.indrelid)
      and k.indisvalid and k.indisready and k.indislive
      and d.indisvalid and d.indisready and d.indislive
      and not (k.indisunique or k.indisprimary or k.indisexclusion or k.indisreplident or k.indisclustered)
      and not (d.indisunique or d.indisprimary or d.indisexclusion or d.indisreplident or d.indisclustered)
      and not exists (select 1 from pg_constraint where conindid in (keep_oid,drop_oid))
      and not exists (select 1 from pg_depend where refclassid = 'pg_class'::regclass and refobjid = drop_oid)
      and not exists (select 1 from pg_depend where classid = 'pg_class'::regclass and objid = drop_oid and deptype in ('e','i','P','S'))
  ) then
    raise exception '1B6F index equivalence or dependency check failed; no index removed';
  end if;
end $$;
drop index stepwise_usage.usage_recovery_candidates restrict;
commit;
