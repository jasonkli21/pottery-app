begin read only;
set local timezone='UTC';
set local statement_timeout='3s';
\pset null 'insufficient'
select * from service_health;
select * from studio_report order by metric;
commit;
