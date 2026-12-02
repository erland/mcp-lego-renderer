import pg from 'pg';
const p=new pg.Pool({connectionString:process.env.TEST_MIGRATION_DATABASE_URL});
if(!process.env.TEST_MIGRATION_DATABASE_URL)throw Error('Disposable test database required');
try{
  await p.query("CREATE ROLE lego_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS PASSWORD 'local-ci-runtime-only'");
  await p.query("CREATE ROLE lego_auth_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS PASSWORD 'local-ci-auth-only'");
  await p.query("CREATE ROLE lego_modal_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS PASSWORD 'local-ci-modal-only'");
  await p.query("CREATE ROLE lego_dispatch_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS PASSWORD 'local-ci-dispatch-only'");
  await p.query("GRANT CONNECT ON DATABASE lego_test TO lego_dispatch_runtime");
  await p.query("GRANT CONNECT ON DATABASE lego_test TO lego_modal_runtime");
  await p.query("GRANT CONNECT ON DATABASE lego_test TO lego_auth_runtime");
  await p.query("REVOKE CREATE ON SCHEMA public FROM PUBLIC");
  await p.query("GRANT CONNECT ON DATABASE lego_test TO lego_runtime");
  console.log("PostgreSQL", (await p.query('SHOW server_version')).rows[0].server_version);
}finally{await p.end();}
