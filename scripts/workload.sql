-- Invoked only inside the guarded disposable integration cluster. No persistent seed.
begin;
insert into publication(owner,kind,state,snapshot)
select id,'post','live',jsonb_build_object('technique','Wheel','caption','Practice bowl '||n)
from account cross join generate_series(1,150) n where subject='bob';
insert into publication(owner,kind,parent,state,snapshot)
select owner,'comment',id,'live','{"caption":"Practice"}' from publication where kind='post' and state='live';
analyze publication;
set local role clayday_api;
explain (analyze,buffers,costs off)
select p.position from publication p join account a on a.subject='alice'
where p.kind='post' and p.state='live' and p.owner in (select owner from publication where kind='profile' and eligible(a.id,owner)) order by p.position desc limit 12;
rollback;
