begin;
do $$ begin if (select max(version) from schema_version) is distinct from 3 then raise exception 'expected v3'; end if; end $$;

-- Do not let removing a thread erase unresolved abuse reports. Retain
-- only the public maker and target references until resolution or expiry.
alter table complaint add column maker uuid, add column reported_id uuid;
update complaint c set maker=m.id, reported_id=c.target from publication p
 join publication m on m.owner=p.owner and m.kind='profile' where p.id=c.target;
alter table complaint alter column maker set not null, alter column reported_id set not null,
 drop constraint complaint_target_fkey, alter column target drop not null,
 add foreign key(target) references publication(id) on delete set null;
create function bind_report() returns trigger language plpgsql as $$
begin
 select m.id into strict new.maker from publication p join publication m on m.owner=p.owner and m.kind='profile'
 where p.id=new.target and p.rev=new.rev and p.owner<>new.owner;
 new.reported_id:=new.target;
 return new;
end $$;
create trigger report_subject before insert on complaint for each row execute function bind_report();

create view review_inbox as
 select * from review_queue
 union all
 select reported_id,'removed',rev,null,'{}'::jsonb,'deleted',false,min(filed),null,
 jsonb_agg(jsonb_build_object('reason',reason,'rev',rev,'id',id)),maker
 from complaint where target is null group by maker,reported_id,rev;

-- Keep temporary relations behind trusted schemas in privileged routines.
alter function decide(uuid,uuid,int,text,text) set search_path=pg_catalog,public,pg_temp;
alter function take_preview(uuid) set search_path=pg_catalog,public,pg_temp;
alter function prune_reviews() set search_path=pg_catalog,public,pg_temp;

-- A preview checks both the normalized file and its separately served poster.
create function preview_pair(file_id uuid) returns table(object_id uuid, video boolean, bytes bigint, content_hash bytea, poster_hash bytea)
language sql security definer set search_path=pg_catalog,public,pg_temp as $$
 select f.*,s.poster_hash from take_preview(file_id) f join asset s on s.object_id=f.object_id
$$;
revoke all on function preview_pair(uuid) from public;
insert into schema_version values(4);
commit;
