-- Run ONCE via psql as administrator connected to a new dedicated database.
-- Roles have no passwords in source: use psql \password for each login.
-- No SUPERUSER role is required for application migrations.
BEGIN;
CREATE ROLE lego_migrate LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
CREATE ROLE lego_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
CREATE ROLE lego_auth_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
CREATE ROLE lego_modal_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
CREATE ROLE lego_dispatch_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
REVOKE ALL ON DATABASE :"DBNAME" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"DBNAME" TO lego_migrate,lego_runtime,lego_auth_runtime,lego_modal_runtime,lego_dispatch_runtime;
GRANT CREATE ON DATABASE :"DBNAME" TO lego_migrate;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
-- Owner-scoped FORCE RLS policy also applies to the non-superuser SECURITY DEFINER cancellation function owner.
COMMIT;
