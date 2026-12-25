begin;
do $$ begin if (select max(version) from schema_version)<>2 then raise exception 'expected v2'; end if; end $$;
alter table account add column suspended boolean not null default false, add column terms int, add column accepted timestamptz;
alter table asset add column staged boolean not null default false;
create table handle_hold(digest bytea primary key,until_at timestamptz not null default now()+interval '90 days');
create sequence review_order;
create table publication(
 id uuid primary key default gen_random_uuid(), owner uuid not null references account on delete cascade,
 kind text not null check(kind in ('profile','post','comment')), parent uuid references publication on delete cascade,
 handle text unique, snapshot jsonb not null check(jsonb_typeof(snapshot)='object' and pg_column_size(snapshot)<=14000),
 rev int not null default 1, state text not null default 'pending' check(state in ('pending','live','hidden','withdrawn')),
 changed timestamptz not null default now(), position bigint unique not null default nextval('review_order'),
 unique(owner,id), check((kind='comment')=(parent is not null)), check((kind='profile')=(handle is not null)));
-- Only decide(), running as schema owner, can make an item visible.
create function member_transition() returns trigger language plpgsql as $$
begin
 if current_user='clayday_api' and new.state not in ('pending','withdrawn') then
   raise exception 'review required';
 end if;
 return new;
end $$;
create trigger review_required before insert or update on publication for each row execute function member_transition();
create unique index maker on publication(owner) where kind='profile';
create index discovery on publication(kind,state,position desc);
create index own_work on publication(owner,position desc);
create index thread on publication(parent,position desc);
create index queue_age on publication(changed) where state='pending';
create index filter_type on publication(lower(snapshot->>'type'),position desc) where kind='post' and state='live';
create index filter_technique on publication(lower(snapshot->>'technique'),position desc) where kind='post' and state='live';
create index filter_clay on publication(lower(snapshot->>'clay'),position desc) where kind='post' and state='live';
create index filter_glaze on publication(lower(snapshot->>'glaze'),position desc) where kind='post' and state='live';
create index filter_cone on publication(lower(snapshot->>'cone'),position desc) where kind='post' and state='live';
create index filter_outcome on publication(lower(snapshot->>'outcome'),position desc) where kind='post' and state='live';
create index words on publication using gin(to_tsvector('simple',snapshot));
create table pin(
 owner uuid, pub uuid, source uuid, id uuid unique not null default gen_random_uuid(), slot int not null check(slot between 0 and 9), step int not null check(step between 0 and 6),
 primary key(owner,pub,source), unique(pub,slot),
 foreign key(owner,pub) references publication(owner,id) on delete cascade,
 foreign key(owner,source) references asset(owner,id));
create index pinned on pin(owner,source);
create table edge(
 owner uuid references account on delete cascade, target uuid references publication on delete cascade,
 kind text check(kind in ('like','save','follow','block')), primary key(owner,target,kind));
create index incoming on edge(target,kind,owner);
create table complaint(
 id uuid primary key default gen_random_uuid(), owner uuid not null references account on delete cascade,
 target uuid not null references publication on delete cascade, rev int not null, reason text not null,
 filed timestamptz default now(), unique(owner,target,rev));
create index open_cases on complaint(filed);
create index reported on complaint(target);
create table review_log(
 op uuid primary key, actor text not null, target uuid not null, rev int not null, action text not null,
 reason text not null, previous text not null, stamp timestamptz default now());
create index audit_age on review_log(stamp);

-- Member projections never include private record data. Both ends of an edge
-- must pass this policy, including the author of a comment's parent.
create function eligible(viewer uuid, maker uuid) returns boolean language sql stable as $$
 select exists(select from publication p join account a on a.id=p.owner
 where p.owner=maker and p.kind='profile' and p.state='live' and a.state='active' and not a.suspended)
 and not exists(select from edge b join publication t on t.id=b.target
 where b.kind='block' and ((b.owner=viewer and t.owner=maker) or (b.owner=maker and t.owner=viewer)))
$$;
create function visible_to(viewer uuid, item publication) returns boolean language sql stable as $$
 select item.state='live' and eligible(viewer,item.owner) and
 (item.parent is null or exists(select from publication p where p.id=item.parent and p.kind='post' and p.state='live'
 and eligible(viewer,p.owner) and eligible(item.owner,p.owner)))
$$;
-- Detach the private reference while keeping verified bytes charged exactly
-- once until the last independent snapshot releases them.
create function retain_pin() returns trigger language plpgsql as $$
begin
 if new.status='trash' and exists(select from pin where owner=new.owner and source=new.id) then
 new.status:='ready'; new.target:=null; new.cleanup:=null;
 end if;
 return new;
end $$;
create trigger preserve_snapshot before update on asset for each row execute function retain_pin();

create view review_queue as
 select p.id,p.kind,p.rev,p.handle,p.snapshot,p.state,a.suspended,p.changed,
 (select jsonb_agg(jsonb_build_object('id',f.id,'video',s.video,'step',f.step) order by slot)
 from pin f join asset s on (s.owner,s.id)=(f.owner,f.source) where (f.owner,f.pub)=(p.owner,p.id)) media,
 (select jsonb_agg(jsonb_build_object('reason',c.reason,'rev',c.rev,'id',c.id)) from complaint c where c.target=p.id) reports,
 (select m.id from publication m where m.kind='profile' and m.owner=p.owner) maker
 from publication p join account a on a.id=p.owner where a.state='active';
create view review_files as
 select f.id,s.object_id,s.video,s.bytes,s.content_hash from pin f
 join asset s on (s.owner,s.id)=(f.owner,f.source)
 join review_queue p on p.id=f.pub where s.status='ready' and (p.state in ('pending','hidden') or p.reports is not null);
create function decide(token uuid, subject_id uuid, version int, decision text, why text) returns void
language plpgsql security definer set search_path=pg_catalog,public as $$
declare item publication; prior text;
begin
 perform pg_advisory_xact_lock(403);
 if token is null or why is null or why !~ '^[a-z_]{2,40}$' then raise exception 'invalid reason'; end if;
 if exists(select from review_log where op=token and target=subject_id and rev=version and action=decision and reason=why and actor=session_user) then return; end if;
 if decision='resolve' then
   delete from complaint where id=subject_id and rev=version;
   if not found then raise exception 'case unavailable'; end if;
   prior:='open';
 else
   select p.* into strict item from publication p join account a on a.id=p.owner
    where p.id=subject_id and p.rev=version and a.state='active' for update of p,a;
   prior:=item.state;
   if decision in ('suspend','reinstate') and item.kind='profile' then
     update account set suspended=decision='suspend' where id=item.owner and suspended<>(decision='suspend');
     if not found then raise exception 'unchanged'; end if;
     update publication set rev=rev+1 where id=item.id;
   elsif (decision='approve' and prior='pending') or (decision='restore' and prior='hidden') then
     if exists(select from account where id=item.owner and suspended)
       or (item.kind<>'profile' and not eligible(item.owner,item.owner))
       or (item.parent is not null and not exists(select from publication p where p.id=item.parent and visible_to(item.owner,p)))
       then raise exception 'ineligible'; end if;
     update publication set state='live',rev=rev+1,position=nextval('review_order'),changed=now() where id=item.id;
   elsif decision='hide' and prior in ('pending','live') then
     update publication set state='hidden',rev=rev+1,changed=now() where id=item.id;
   else raise exception 'invalid transition'; end if;
 end if;
 insert into review_log(op,actor,target,rev,action,reason,previous) values(token,session_user,subject_id,version,decision,why,prior);
end $$;
revoke all on function decide(uuid,uuid,int,text,text) from public;
create function take_preview(file_id uuid) returns table(object_id uuid, video boolean, bytes bigint, content_hash bytea)
language plpgsql security definer set search_path=pg_catalog,public as $$
declare used int;
begin
 insert into counter(bucket,n) values('reviewReads',1) on conflict(bucket,period) do update set n=counter.n+1 returning n into used;
 if used>250 then raise exception 'review read limit'; end if;
 return query select f.object_id,f.video,f.bytes,f.content_hash from review_files f where f.id=file_id;
end $$;
revoke all on function take_preview(uuid) from public;
create function prune_reviews() returns void language sql security definer set search_path=pg_catalog,public as $$
 delete from handle_hold where until_at<now();
 delete from review_log where op in (select op from review_log where stamp<now()-interval '90 days' order by stamp limit 200);
 delete from complaint where id in (select id from complaint where filed<now()-interval '30 days' order by filed limit 200);
$$;
revoke all on function prune_reviews() from public;
insert into schema_version values(3);
commit;
