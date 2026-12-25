begin;
create table schema_version(version int primary key);
insert into schema_version values(1);
create table invite(email text primary key);
create table account(
 id uuid primary key default gen_random_uuid(), subject text unique not null,
 state text not null default 'active' check(state in ('active','disabled','deleting')),
 created timestamptz default now(), retry timestamptz default now());
create table record(
 owner uuid references account on delete cascade, id uuid, kind text not null check(kind in ('piece','entry','test','clay','glaze','task','profile')),
 parent uuid, rev int not null default 1, body jsonb not null check(jsonb_typeof(body)='object' and pg_column_size(body)<=12000),
 created timestamptz not null default now(), updated timestamptz not null default now(),
 stage_since timestamptz not null default now(), due timestamptz,
 primary key(owner,id), foreign key(owner,parent) references record(owner,id) on delete restrict,
 check(parent is null or (parent<>id and kind in ('entry','test','task'))));
create index children on record(owner,parent);
create index catalog on record(owner,kind,(body->>'stage'),updated,id);
create index alarms on record(due) where due is not null;
create unique index profile on record(owner) where kind='profile';
create table operation(owner uuid references account on delete cascade, id uuid, digest bytea not null, primary key(owner,id));
create table counter(bucket text, period date default (now() at time zone 'UTC')::date, n int not null default 1,primary key(bucket,period));
create table asset(owner uuid references account, id uuid, target uuid, object_id uuid unique default gen_random_uuid(), digest bytea not null,
 bytes bigint not null check(bytes>0), video bool not null, status text not null default 'pending' check(status in ('pending','ready','trash')), created timestamptz default now(), cleanup timestamptz default now()+interval '15 minutes',
 primary key(owner,id), foreign key(owner,target) references record(owner,id));
create index attachments on asset(owner,target);
create table device(owner uuid references account on delete cascade, token text unique,primary key(owner,token));
create table delivery(owner uuid, id uuid, generation int, token text, tries int default 0, ticket text, wake timestamptz, state text default 'waiting',
 primary key(owner,id,generation,token),foreign key(owner,id) references record on delete cascade,foreign key(owner,token) references device on delete cascade);
create index wakes on delivery(wake);
commit;
