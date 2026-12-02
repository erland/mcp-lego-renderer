-- OPTIONAL example: three restricted login roles for the same dedicated database.
-- Run once as database administrator; set distinct passwords via psql \password.
-- For the single-user pilot, instead create one dedicated database owned by
-- one restricted login (NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS).
-- Names below are examples; runtime discovers actual authenticated identities.
BEGIN;
CREATE ROLE lego_migrate LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
CREATE ROLE lego_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
CREATE ROLE lego_dispatch_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
REVOKE ALL ON DATABASE :"DBNAME" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"DBNAME" TO lego_migrate,lego_runtime,lego_dispatch_runtime;
GRANT CREATE ON DATABASE :"DBNAME" TO lego_migrate;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
COMMIT;
