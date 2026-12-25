begin;
do $$ begin if (select array_agg(version order by version) from schema_version) is distinct from array[1,2,3,4] then raise exception 'expected v4'; end if; end $$;
insert into schema_version values(5);
alter table record drop constraint record_kind_check;
alter table record add constraint record_kind_check check(kind in ('piece','entry','test','clay','glaze','task','profile','preset'));
create table billing(
 owner uuid primary key references account on delete cascade,
 customer uuid unique not null default gen_random_uuid(),
 scope text not null check(length(scope) between 1 and 128),
 state text not null default 'pending' check(state in ('pending','active','nonrenewing','grace','ended')),
 product text not null default '' check(length(product)<=100),
 valid_until timestamptz, checked timestamptz,
 generation bigint not null default 1, lease timestamptz, due timestamptz not null default now(),
 failures int not null default 0, hold boolean not null default false,
 constraint valid_period check(state in ('pending','ended') or (valid_until is not null and checked is not null and product<>''))
);
create index billing_due on billing(due) where not hold;
create table lookup_budget(day date primary key default (now() at time zone 'UTC')::date,n int not null default 1 check(n between 1 and 1500));
create table billing_hint(digest bytea primary key check(length(digest)=32), received timestamptz not null default now());
create table sandbox_purchase(owner uuid primary key references billing on delete cascade, ends timestamptz, renew boolean not null);
create table provider_cleanup(customer uuid primary key, scope text not null, requested timestamptz not null default now());
create table preference(owner uuid primary key references account on delete cascade, rev int not null default 1, consent boolean not null);
create table milestone(owner uuid references preference on delete cascade, day date default (now() at time zone 'UTC')::date, event text check(event in ('piece','stage','experiment','work','paid','ended')), primary key(owner,day,event));
create index milestone_age on milestone(day);
-- Fixed population and windows. No parameters or dimensions available to readers.
create view studio_report with (security_barrier=true) as
with days as (
 select m.owner,day,event from milestone m join preference p using(owner)
 join account a on a.id=m.owner
 where a.state='active' and consent and day>=current_date-90
), cohort as (
 select owner,min(day) filter(where event='piece') activated,
 min(day) filter(where event='paid') paid,
 min(day) filter(where event='experiment') experimented
 from days group by owner
), observations as (
 select c.owner, activated,paid,experimented,
 bool_or(event='stage' and day>=activated) advanced,
 bool_or(event='experiment' and day>experimented) revisited,
 bool_or(event='ended' and day>=paid) churn,
 array_agg(day-activated) filter(where event in ('piece','stage','work','experiment')) activity
 from cohort c join days using(owner) group by c.owner,activated,paid,experimented
), counts as (
 select metric,count(*) filter(where eligible) denominator,count(*) filter(where eligible and hit) numerator
 from observations cross join lateral (values
 ('day 1',activated<=current_date-1,1=any(activity)),
 ('week 1',activated<=current_date-7,activity && array[1,2,3,4,5,6,7]),
 ('day 30',activated<=current_date-30,30=any(activity)),
 ('day 60',activated<=current_date-60,60=any(activity)),
 ('day 90',activated<=current_date-90,90=any(activity)),
 ('later stage',activated is not null,advanced),
 ('experiment return',experimented<current_date,revisited),
 ('verified conversion',activated is not null,paid>=activated),
 ('observed end',paid is not null,churn)
 ) x(metric,eligible,hit) group by metric
)
select metric,case when denominator>=5 then denominator end eligible,
case when denominator>=5 and (numerator=0 or numerator>=5)
 and (denominator=numerator or denominator-numerator>=5) then numerator end observed from counts;

create view service_health with (security_barrier=true) as
select (select count(*) from account) seats,(select count(*) from account where state='active') active_accounts,
(select coalesce(sum(bytes),0) from asset) reserved_bytes,
(select count(*) from provider_cleanup) cleanup_pending,
 (select coalesce(max(n),0) from lookup_budget where day=current_date) lookups,
(select coalesce(jsonb_object_agg(bucket,n),'{}') from counter where period=current_date and bucket in
 ('billingHints','unknownBilling','downloadKB','socialKB','stories','socialReads')) budgets,
 count(*) filter(where due<=now() and not hold) due,
 max(now()-due) filter(where due<=now() and not hold) oldest,
 count(*) filter(where failures>0) retries,count(*) filter(where hold) held,
 count(*) filter(where checked<now()-interval '24 hours' and valid_until>now()) stale
 from billing b join account a on a.id=b.owner and a.state='active';
commit;
