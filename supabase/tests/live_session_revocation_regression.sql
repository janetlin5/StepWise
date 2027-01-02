begin;
do $$
declare u uuid:=gen_random_uuid(); s uuid:=gen_random_uuid(); a uuid:=gen_random_uuid();
begin
 insert into auth.users(id,email) values(u,'revocation-fixture@example.invalid');
 insert into auth.sessions(id,user_id) values(s,u);
 insert into public.assignments(id,user_id,title) values(a,u,'synthetic');
 perform set_config('request.jwt.claim.sub',u::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'session_id',s,'role','authenticated')::text,true);
 execute 'set local role authenticated';
 if public.stepwise_session_active() is distinct from true or not exists(select from public.assignments where id=a) then raise exception 'positive RLS test failed';end if;
 execute 'reset role';
 delete from auth.sessions where id=s and user_id=u;
 execute 'set local role authenticated';
 if public.stepwise_session_active() is distinct from false or exists(select from public.assignments where id=a) then raise exception 'revoked session retained access';end if;
 execute 'reset role';
end $$;
rollback;
