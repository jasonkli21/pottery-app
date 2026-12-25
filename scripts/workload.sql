-- Invoked only inside the guarded disposable integration cluster. No persistent seed.
begin;
insert into publication(owner,kind,state,snapshot)
select id,'post','live',jsonb_build_object('technique','Wheel','caption','Practice bowl '||n)
from account cross join generate_series(1,150) n where subject='bob';
insert into publication(owner,kind,parent,state,snapshot)
select owner,'comment',id,'live','{"caption":"Practice"}' from publication where kind='post' and state='live';
insert into edge select a.id,p.id,'follow' from account a, publication p
 where a.subject='alice' and p.handle='bob';
analyze publication;
analyze edge;
set local role clayday_api;
explain (analyze,buffers,costs off)
select p.position from publication p join account a on a.subject='alice'
where p.kind='post' and p.state='live' and p.owner in (select owner from publication where kind='profile' and eligible(a.id,owner)) order by p.position desc limit 12;
explain (analyze,buffers,costs off)
select p.position from publication p join publication m on p.owner=m.owner and m.kind='profile'
 join edge e on e.target=m.id and e.kind='follow' join account a on a.id=e.owner
 where a.subject='alice' and p.kind='post' and p.state='live' and eligible(a.id,p.owner)
 order by p.position desc limit 12;
explain (analyze,buffers,costs off)
select c.position from publication c join account a on a.subject='alice'
 where c.parent=(select id from publication where kind='post' and state='live' order by position desc limit 1)
 and c.kind='comment' and visible_to(a.id,c) order by c.position desc limit 12;
set local role clayday_worker;
explain (analyze,buffers,costs off)
select owner from asset where cleanup<=now() order by cleanup limit 1 for update skip locked;
rollback;
