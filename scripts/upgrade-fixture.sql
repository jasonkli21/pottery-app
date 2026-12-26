-- Synthetic v4 state, only inside scripts/integration's disposable cluster.
begin;
insert into account(subject,state) values ('paused','disabled'),('closing','deleting');
insert into counter(bucket,n) values ('ingress',12);
insert into record(owner,id,kind,body,due)
 select id,gen_random_uuid(),'task','{"title":"Check rim","status":"open"}',now() from account where subject='fixture-upgrade';
insert into publication(owner,kind,state,snapshot)
 select id,'post',s,'{}' from account cross join (values('pending'),('withdrawn')) v(s)
 where subject='fixture-upgrade';
insert into asset(owner,id,bytes,digest,video,status,cleanup,content_hash,poster_hash)
 select id,gen_random_uuid(),100,'fixture',false,'ready',null,sha256('fixture'),sha256('poster')
 from account where subject='fixture-upgrade';
insert into pin(owner,pub,source,slot,step)
 select p.owner,p.id,a.id,0,0 from publication p join asset a using(owner)
 where p.state='withdrawn' and a.target is null;
insert into asset(owner,id,bytes,digest,video,status)
 select id,gen_random_uuid(),100,'fixture',false,'trash' from account where subject='fixture-upgrade';
commit;
