// Run locally with the admin DATABASE_URL after db:seed; never run on each request.
import {pool,transaction,all,run} from '../src/models/database.js';
import {config} from '../src/config/runtime.js';
const role='lumina_app';
try {
  await transaction(async()=> {
    if(!await all('SELECT 1 FROM pg_roles WHERE rolname=?',role).then(r=>r.length)) {
      const password=process.env.INIT_RUNTIME_PASSWORD || '';
      if(password.length<16 || password.startsWith('REPLACE_'))throw new Error('Set INIT_RUNTIME_PASSWORD (16+ characters) locally.');
      await run(`CREATE ROLE ${role} LOGIN PASSWORD '${password.replace(/'/g,"''")}'`);
    }
    await run(`GRANT USAGE ON SCHEMA "${config.schema}" TO ${role}`);
    await run(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA "${config.schema}" TO ${role}`);
    await run(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA "${config.schema}" TO ${role}`);
    await run(`REVOKE INSERT, UPDATE, DELETE ON "${config.schema}".schema_migrations FROM ${role}`);
    await run(`REVOKE UPDATE, DELETE ON "${config.schema}".activity_logs FROM ${role}`);
    const untrusted=await all("SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated')");
    for(const roleName of ['PUBLIC',...untrusted.map(r=>r.rolname)]) {
      await run(`REVOKE ALL ON SCHEMA "${config.schema}" FROM ${roleName}`);
      await run(`REVOKE ALL ON ALL TABLES IN SCHEMA "${config.schema}" FROM ${roleName}`);
      await run(`REVOKE ALL ON ALL SEQUENCES IN SCHEMA "${config.schema}" FROM ${roleName}`);
      await run(`ALTER DEFAULT PRIVILEGES IN SCHEMA "${config.schema}" REVOKE ALL ON TABLES FROM ${roleName}`);
    }
    const tables=await all('SELECT tablename FROM pg_tables WHERE schemaname=?',config.schema);
    for(const {tablename:table} of tables) {
      if(!/^[a-z_]+$/.test(table))throw new Error('Unexpected table');
      const target=`"${config.schema}"."${table}"`;
      await run(`ALTER TABLE ${target} ENABLE ROW LEVEL SECURITY`);
      await run(`DROP POLICY IF EXISTS server_only ON ${target}`);
      await run(`CREATE POLICY server_only ON ${target} TO ${role} USING (true) WITH CHECK (true)`);
    }
    // Keep these restrictions AFTER the blanket grant, including on repeated db:role runs.
    if (tables.some(({tablename})=>tablename==='security_events')) {
      for (const table of ['security_events','security_alerts','security_alert_history']) {
        await run(`REVOKE ALL ON "${config.schema}"."${table}" FROM ${role}`);
        await run(`GRANT SELECT,INSERT ON "${config.schema}"."${table}" TO ${role}`);
      }
      const columns=await all("SELECT column_name FROM information_schema.columns WHERE table_schema=? AND table_name='security_alerts'",config.schema);
      if(columns.some(({column_name})=>!/^[a-z_]+$/.test(column_name)))throw new Error('Unexpected column');
      await run(`REVOKE UPDATE(${columns.map(({column_name})=>'"'+column_name+'"').join(',')}) ON "${config.schema}".security_alerts FROM ${role}`);
      await run(`GRANT UPDATE(updated_at,last_matched_at,latest_window_count,last_event_key,evidence_start,evidence_end,sample_event_keys,status,status_version,last_reviewed_by,closed_at,resolution_code) ON "${config.schema}".security_alerts TO ${role}`);
      await run(`REVOKE ALL ON "${config.schema}".security_event_feed FROM ${role}`);
      await run(`GRANT SELECT ON "${config.schema}".security_event_feed TO ${role}`);
    }
  },true);
  console.log('Runtime role ready. Set Vercel DATABASE_URL username to lumina_app.<project-ref> and use its password.');
} catch(error:any) {console.error('Runtime role setup failed',{name:error.name,code:error.code});process.exitCode=1;}
finally {await pool.end();}

