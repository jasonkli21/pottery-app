-- Execute once as schema owner, after creating the named non-owner login roles.
begin;
revoke create on schema public from public;
grant usage on schema public to clayday_api, clayday_worker;
grant select,delete on invite to clayday_api;
grant select,insert,update on account to clayday_api;
grant select,insert,update,delete on record,device to clayday_api;
grant select,insert,update on asset,counter to clayday_api;
grant select,insert on operation,retired to clayday_api;
grant delete,select on delivery to clayday_api;
grant select,update,delete on account,record,asset,device to clayday_worker;
grant select,insert,update,delete on delivery to clayday_worker;
grant select,delete on counter to clayday_worker;
commit;
