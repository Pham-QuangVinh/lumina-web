// TEST ONLY in-process WASM database. Does not import runtime, dotenv or pg.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
const db=await PGlite.create();let checks=0;
const eq=(a:unknown,b:unknown)=>{assert.deepEqual(a,b);checks++;};
try{
  await db.exec('CREATE SCHEMA lumina;SET search_path TO lumina;CREATE ROLE lumina_app NOLOGIN;CREATE ROLE anon NOLOGIN;CREATE ROLE authenticated NOLOGIN;');
  for(const name of ['001_initial.sql','002_customer_checkout.sql','003_media_ownership.sql','004_user_soft_delete.sql'])await db.exec(await readFile('database/migrations/'+name,'utf8'));
  await db.exec("INSERT INTO roles(id,name) VALUES(1,'Admin');INSERT INTO users(id,name,username,email,password_hash,status) VALUES(1,'TEST ONLY upgrade','upgrade','upgrade@example.invalid','TEST_ONLY_NOT_HASH','Active');INSERT INTO user_roles(user_id,role_id) VALUES(1,1);INSERT INTO categories(name,description) VALUES('TEST ONLY business row','must stay unchanged');INSERT INTO activity_logs(user_id,action,resource,ip) VALUES(1,'LOGIN','TEST ONLY legacy','TEST_ONLY');GRANT USAGE ON SCHEMA lumina TO lumina_app;GRANT SELECT,INSERT ON activity_logs TO lumina_app;");
  const beforeUsers=(await db.query('SELECT * FROM users')).rows,beforeCategory=(await db.query('SELECT * FROM categories')).rows;
  await db.exec('BEGIN');try{await db.exec(await readFile('database/migrations/005_security_monitoring.sql','utf8'));await db.exec('COMMIT');}catch(error){await db.exec('ROLLBACK');throw error;}
  eq((await db.query('SELECT * FROM users')).rows,beforeUsers);eq((await db.query('SELECT * FROM categories')).rows,beforeCategory);
  const audit=(await db.query<any>('SELECT user_id,action,resource,ip,request_id,security_context FROM activity_logs')).rows[0];eq(audit.user_id,1);eq(audit.request_id,null);eq(audit.security_context,null);eq(audit.action,'LOGIN');
  const event=(await db.query<any>('SELECT * FROM security_event_feed')).rows[0];eq(event.event_type,'LOGIN_SUCCESS');eq(event.context_quality,'LEGACY');eq(event.status_code,null);eq(event.actor_role,null);
  eq((await db.query('SELECT id,user_id,action,resource,ip,created_at,updated_at FROM activity_logs')).rows.length,1);
  eq((await db.query<any>("SELECT reloptions FROM pg_class WHERE oid='security_event_feed'::regclass")).rows[0].reloptions,['security_invoker=true']);
  await db.exec('SET ROLE lumina_app');eq((await db.query('SELECT * FROM lumina.security_event_feed')).rows.length,1);
  await assert.rejects(()=>db.exec("UPDATE lumina.security_events SET reason_code='TEST_ONLY'"),/permission/);checks++;
  await assert.rejects(()=>db.exec('DELETE FROM lumina.security_alert_history'),/permission/);checks++;
  await db.exec('RESET ROLE;SET ROLE anon');await assert.rejects(()=>db.exec('SELECT * FROM lumina.security_event_feed'),/permission/);checks++;
  await db.exec('RESET ROLE;SET ROLE authenticated');await assert.rejects(()=>db.exec('SELECT * FROM lumina.security_events'),/permission/);checks++;
  await db.exec('RESET ROLE');
  eq((await db.query<any>("SELECT count(*)::integer n FROM information_schema.columns WHERE table_schema='lumina' AND table_name='activity_logs' AND column_name IN ('request_id','security_context') AND is_nullable='YES'")).rows[0].n,2);
  console.log(JSON.stringify({suite:'Security Monitoring migration upgrade 001-004 to005',status:'PASS',checks,scope:'TEST ONLY in-process PGlite; pre-existing business/audit rows and pre-existing runtime/anon/authenticated roles'}));
}finally{await db.close();}
