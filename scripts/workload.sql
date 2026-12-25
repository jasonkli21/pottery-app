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
reset role;
update preference set consent=false;
insert into account(subject) select 'metrics-'||n from generate_series(1,10)n;
insert into preference(owner,consent) select id,true from account where subject like 'metrics-%';
insert into milestone(owner,day,event) select owner,current_date-30,'piece' from preference where consent;
insert into milestone(owner,day,event) select owner,current_date,'work' from preference where consent limit 5;
insert into billing(owner,scope) select owner,'local' from preference where consent;
insert into record(owner,id,kind,body) select a.id,gen_random_uuid(),'piece','{"title":"catalog","stage":"Forming"}'
 from account a cross join generate_series(1,950) where a.subject='metrics-1';
analyze record;
do $$ begin
 if (select observed from studio_report where metric='day 30') is distinct from 5 or
 (select eligible from studio_report where metric='day 30') is distinct from 10 then raise exception 'cohort math'; end if;
 delete from milestone where event='work' and owner=(select owner from milestone join preference using(owner) where consent and event='work' limit 1);
 if (select observed from studio_report where metric='day 30') is not null then raise exception 'small sample'; end if;
end $$;
set local role clayday_report;
explain (analyze,buffers,costs off) select * from studio_report;
set local role clayday_worker;
explain (analyze,buffers,costs off) select owner from billing b join account a on a.id=b.owner where a.state='active' and not hold and scope='local' and due<=clock_timestamp() and (lease is null or lease<clock_timestamp()) order by due limit 1 for update of b skip locked;
set local role clayday_api;
explain (analyze,buffers,costs off) select id,rev,kind,body,created from record where owner=(select id from account where subject='metrics-1') order by id limit 100;
rollback;
