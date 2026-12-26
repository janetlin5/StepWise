-- Atomic, owner-scoped conversation status mutation. Service role only, no security definer.
create function public.stepwise_update_session_status(p_user_id uuid,p_session_id uuid,p_status text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare owner_id uuid; other_id uuid; ts timestamptz:=clock_timestamp();
begin
 if p_user_id is null or p_session_id is null or p_status is null or p_status not in ('active','completed','abandoned') then raise exception 'invalid session status' using errcode='22023';end if;
 select user_id into owner_id from public.learning_sessions where id=p_session_id for update;
 if not found or owner_id is distinct from p_user_id then return jsonb_build_object('decision','not_found');end if;
 select user_id into other_id from public.sessions where id=p_session_id for update;
 if found and other_id is distinct from p_user_id then return jsonb_build_object('decision','not_found');end if;
 update public.learning_sessions set status=p_status,ended_at=case when p_status='active' then null else ts end,completed_at=case when p_status='completed' then ts end,updated_at=ts where id=p_session_id and user_id=p_user_id;
 update public.sessions set completion_status=p_status,updated_at=ts where id=p_session_id and user_id=p_user_id;
 return jsonb_build_object('decision','updated');
end $$;
revoke all on function public.stepwise_update_session_status(uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.stepwise_update_session_status(uuid,uuid,text) to service_role;
