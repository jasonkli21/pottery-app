begin;
-- Keep deleted identities unavailable for the life of the journal. This
-- prevents stale revisions and ambiguous upload retries targeting replacements.
create table retired(
 owner uuid references account on delete cascade,
 media boolean not null, id uuid,
 primary key(owner,media,id));
insert into retired select owner,true,id from asset where status='trash';
-- Legacy assets remain readable pending inventory verification.
alter table asset add column content_hash bytea, add column poster_hash bytea;
create index cleanup_due on asset(cleanup) where cleanup is not null;
insert into schema_version values(2);
commit;
