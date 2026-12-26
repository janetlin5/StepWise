-- Preserve existing FK and feedback rows. On approved future account deletion, the
-- existing ON DELETE SET NULL update removes the linked feedback content as well.
-- Legacy already-unlinked rows cannot be attributed and need a separate retention review.
create function stepwise_usage.scrub_unlinked_feedback() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if old.user_id is not null and new.user_id is null then
  new.message:='[removed following account unlink]';
  new.category:='Other';
  new.page_url:='';
  new.context:='{}'::jsonb;
  new.browser:='{}'::jsonb;
 end if;
 return new;
end $$;
revoke all on function stepwise_usage.scrub_unlinked_feedback() from public,anon,authenticated,service_role;
create trigger scrub_unlinked_feedback before update of user_id on public.feedback_events for each row execute function stepwise_usage.scrub_unlinked_feedback();
