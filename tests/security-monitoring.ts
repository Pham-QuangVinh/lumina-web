// TEST ONLY. Loaded by embedded.ts against disposable PGlite, never .env or hosted DB.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { generateKeyPair, SignJWT } from 'jose';
const testUrl=new URL(process.env.TEST_DATABASE_URL||'http://invalid');
if(!['127.0.0.1','localhost'].includes(testUrl.hostname)||!/^lumina_test(?:_[a-z0-9]+)?$/.test(testUrl.pathname.slice(1)))throw new Error('Disposable loopback test database required');
Object.assign(process.env,{DATABASE_URL:process.env.TEST_DATABASE_URL,NODE_ENV:'test',APP_ORIGIN:'https://lumina.test',DEMO_MODE:'false',INIT_ADMIN_EMAIL:'admin@monitoring.test',INIT_ADMIN_PASSWORD:'TestOnly!Monitoring123',ZERO_TRUST_ENABLED:'true',CF_ACCESS_TEAM_DOMAIN:'https://monitoring-test.cloudflareaccess.com',CF_ACCESS_AUD:'monitoring-test-aud',SECURITY_MONITORING_ENABLED:'true',SECURITY_MONITORING_CAPTURE_ENABLED:'true',SECURITY_MONITORING_HMAC_KEY:Buffer.alloc(32,13).toString('base64url')});
const {pool,run,one,all,transaction,requestDatabase}=await import('../backend/src/models/database');
const {migrate}=await import('../backend/src/models/migrate');
const {initialize}=await import('../backend/src/services/initializeService');
const {hashPassword,currentUser,monitoringCurrentUser}=await import('../backend/src/middleware/security');
const {monitoringQuotaIncrement}=await import('../backend/src/models/securityModel');
const {createDispatcher}=await import('../backend/src/app');
const {observeRequest}=await import('../backend/src/middleware/securityObservation');
const {flushObservation}=await import('../backend/src/services/securityEventService');
const {eventByKey,telemetryTransaction}=await import('../backend/src/models/securityMonitoringModel');
const {evaluateCandidates}=await import('../backend/src/services/securityAlertService');
const {retentionPlan,applyRetentionBatch}=await import('../backend/scripts/security-monitoring-retention');
const {vercelRequest}=await import('../backend/src/config/vercelRequest');
const keys=await generateKeyPair('RS256');
const dispatch=createDispatcher({keyResolver:async()=>keys.publicKey});
const canary='TEST_ONLY_DO_NOT_LOG_PASSWORD_JWT_COOKIE';
let checks=0;
const check=(condition:unknown,message:string)=>{assert.ok(condition,message);checks++;};
const equal=(actual:unknown,expected:unknown,message?:string)=>{assert.deepEqual(actual,expected,message);checks++;};
interface Session {id:number;email:string;cookie:string;csrf:string;jwt:string;}
async function token(email:string){return new SignJWT({email}).setProtectedHeader({alg:'RS256'}).setIssuer(process.env.CF_ACCESS_TEAM_DOMAIN!).setAudience(process.env.CF_ACCESS_AUD!).setSubject('test-only-user').setIssuedAt().setExpirationTime('10m').sign(keys.privateKey);}
async function call(path:string,method='GET',session?:Session,body?:unknown,options:{jwt?:string|null;flush?:boolean;csrf?:string}={}){
  const jwt=options.jwt===null?undefined:options.jwt||session?.jwt;
  const request=new Request('https://lumina.test'+(path.startsWith('/')?path:'/api/'+path),{method,headers:{Origin:'https://lumina.test','Content-Type':'application/json',...(session?{Cookie:session.cookie,'X-CSRF-Token':options.csrf??session.csrf}:{}),...(jwt?{'Cf-Access-Jwt-Assertion':jwt}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{})});
  const observed=await observeRequest(()=>dispatch(vercelRequest(request),'203.0.113.42'));
  if(options.flush!==false&&observed.observation)await flushObservation(observed.observation);
  return {response:observed.result,observation:observed.observation,request};
}
async function login(username:string,password='TestOnly!Monitoring123'):Promise<Session>{
  const result=await call('auth/login','POST',undefined,{login:username,password});equal(result.response.status,200,'fixture login');
  const cookie=result.response.headers.get('Set-Cookie')!.split(';')[0];
  const boot=await call('bootstrap','GET',{cookie} as Session);equal(boot.response.status,200);
  const user=(await boot.response.json()).user;
  return {id:user.id,email:user.email,cookie,csrf:user.csrf,jwt:await token(user.email)};
}
async function measuredDatabaseCalls<T>(fn:()=>Promise<T>){
  const connect=pool.connect;let queries=0,acquisitions=0;
  (pool as any).connect=async()=>{
    const client=await connect.call(pool),query=client.query,release=client.release;acquisitions++;
    (client as any).query=(...args:any[])=>{queries++;return (query as any).apply(client,args);};
    client.release=(error?:Error|boolean)=>{client.query=query;client.release=release;release.call(client,error);};return client;
  };
  try{return {result:await fn(),counts:()=>({queries,acquisitions})};}
  finally{pool.connect=connect;}
}
try{
  await migrate();await initialize();
  const password=await hashPassword('TestOnly!Monitoring123');
  for(const [username,role] of [['employee-test',2],['guest-test',3]] as const){const result=await run("INSERT INTO users(name,username,email,phone,password_hash,status) VALUES(?,?,?,?,?,'Active')",username,username,username+'@monitoring.test','',password);await run('INSERT INTO user_roles(user_id,role_id) VALUES(?,?)',result.meta.last_row_id,role);}
  const admin=await login('admin'),employee=await login('employee-test'),guest=await login('guest-test');
  // The optimized lookup preserves the full live session and permissions for
  // every role; it never substitutes the gate's earlier session projection.
  for(const session of [admin,employee,guest]){
    const request=new Request('https://lumina.test/api/security-monitoring/rules',{headers:{Cookie:session.cookie}});
    equal(await monitoringCurrentUser(request),await currentUser(request));
  }
  const authRequest=new Request('https://lumina.test/api/security-monitoring/rules',{headers:{Cookie:admin.cookie}});
  const oldAuth=await measuredDatabaseCalls(()=>currentUser(authRequest));
  const newAuth=await measuredDatabaseCalls(()=>monitoringCurrentUser(authRequest));
  equal(oldAuth.result,newAuth.result);
  equal(oldAuth.counts(),{queries:10,acquisitions:2});equal(newAuth.counts(),{queries:5,acquisitions:1});
  const measuredRules=await measuredDatabaseCalls(()=>call('security-monitoring/rules','GET',admin,undefined,{flush:false}));
  equal(measuredRules.result.response.status,200);
  equal(measuredRules.counts(),{queries:15,acquisitions:4});
  console.log(JSON.stringify({suite:'Monitoring SQL round trips',oldApplicationAuth:oldAuth.counts(),newApplicationAuth:newAuth.counts(),optimizedRules:measuredRules.counts(),scope:'TEST ONLY isolated PGlite; counts, not Production latency'}));
  const atomicKey='TEST_ONLY_MONITORING_RETURNING',atomicWindow=Math.floor(Date.now()/900000);
  equal(await transaction(()=>monitoringQuotaIncrement(requestDatabase(),atomicKey,atomicWindow)),1);
  equal(await transaction(()=>monitoringQuotaIncrement(requestDatabase(),atomicKey,atomicWindow)),2);
  equal(await transaction(()=>monitoringQuotaIncrement(requestDatabase(),atomicKey,atomicWindow+1)),1);
  equal((await one('SELECT count,rate_window FROM rate_limits WHERE key=?',atomicKey)),{count:1,rate_window:atomicWindow+1});
  const loginRow=await one("SELECT id,request_id,security_context FROM activity_logs WHERE action='LOGIN' AND user_id=? ORDER BY id DESC LIMIT 1",admin.id);
  check(loginRow.request_id,'login correlation persisted');equal(loginRow.security_context.actorUserId,admin.id);
  const projection=await transaction(()=>eventByKey(requestDatabase(),'a.'+loginRow.id));equal(projection!.eventType,'LOGIN_SUCCESS');equal(projection!.recordedAt,null);
  // Old Activity API shape is preserved despite new nullable columns.
  const activity=await call('activity','GET',admin);equal(activity.response.status,200);const activityRows=await activity.response.json();check(!Object.hasOwn(activityRows[0],'security_context')&&!Object.hasOwn(activityRows[0],'request_id'),'legacy activity columns preserved');
  // Five failures into an existing account produce exactly one account alert.
  for(let index=0;index<5;index++){const failed=await call('auth/login','POST',undefined,{login:'guest-test',password:canary});equal(failed.response.status,401);}
  let accountAlert=await one("SELECT * FROM security_alerts WHERE rule_id='R01' AND subject_key=?",'target:'+guest.id);
  check(accountAlert,'five failures trigger R01');equal(accountAlert.trigger_count,5);
  const failedAudit=await one("SELECT security_context FROM activity_logs WHERE action='LOGIN_FAILED' AND user_id=? ORDER BY id DESC LIMIT 1",guest.id);equal(failedAudit.security_context.actorUserId,null);equal(failedAudit.security_context.targetUserId,guest.id);
  for(let index=0;index<5;index++){const failed=await call('auth/login','POST',undefined,{login:'unknown-test-only-account',password:canary});equal(failed.response.status,401);}
  equal((await one("SELECT count(*) n FROM security_alerts WHERE rule_id='R01B'")).n,1);
  const usersPaths=['/api/users','/workspace/api/users','/api/index?path=workspace/api/users','/workspace/api/users?path=workspace/api/users','/workspace/api/users?token='+canary];
  for(const path of usersPaths){
    const denied=await call(path,'GET',employee);equal(denied.response.status,403);
    equal(denied.observation!.routeTemplate,'/api/users');
    equal(denied.observation!.requestId,denied.response.headers.get('X-Request-ID'));
    equal(await one('SELECT route_template,event_type,severity,decision,reason_code,actor_role,actor_assurance,actor_user_id,status_code,method,request_id FROM security_events WHERE request_id=?',denied.observation!.requestId),{
      route_template:'/api/users',event_type:'AUTHORIZATION_DENIED',severity:'MEDIUM',decision:'DENY',reason_code:'PERMISSION_DENIED',
      actor_role:'Employee',actor_assurance:'IAP_SESSION',actor_user_id:employee.id,status_code:403,method:'GET',request_id:denied.response.headers.get('X-Request-ID')
    });
  }
  equal((await one("SELECT count(*) n FROM security_events WHERE event_type='AUTHORIZATION_DENIED' AND actor_user_id=?",employee.id)).n,5);
  equal((await one("SELECT count(*) n FROM security_alerts WHERE rule_id='R02'")).n,1);
  for(const prefix of ['/api/','/workspace/api/']){
    const allowed=await call(prefix+'users','GET',admin);
    equal(allowed.response.status,200);equal(allowed.observation!.routeTemplate,'/api/users');equal(allowed.observation!.actorAssurance,'IAP_SESSION');
    equal(allowed.observation!.requestId,allowed.response.headers.get('X-Request-ID'));
    const guestDenied=await call(prefix+'users','GET',guest);
    equal(guestDenied.response.status,403);equal(guestDenied.observation!.routeTemplate,'/api/users');
    // Binding precedes the gate: even denials before a session lookup have a
    // sanitized route template and the same response/observation correlation ID.
    const early=await call(prefix+'users?token='+canary,'GET',undefined,undefined,{jwt:null});
    equal(early.response.status,403);equal((await early.response.json()).code,'IAP_REQUIRED');
    equal(early.observation!.routeTemplate,'/api/users');equal(early.observation!.requestId,early.response.headers.get('X-Request-ID'));
  }
  for(let index=0;index<3;index++){const denied=await call('/workspace/api/inventory','GET',employee,undefined,{jwt:await token('different-identity@monitoring.test')});equal(denied.response.status,403);equal((await denied.response.json()).code,'IAP_IDENTITY_MISMATCH');}
  equal((await one("SELECT count(*) n FROM security_alerts WHERE rule_id='R03'")).n,1);
  // Before the explicit flush, gate rejection has no DB access/body read/controller call.
  const originalQuery=pool.query,originalConnect=pool.connect;let forbiddenQueries=0;
  (pool as any).query=()=>{forbiddenQueries++;throw new Error('Gate must not query');};
  (pool as any).connect=()=>{forbiddenQueries++;throw new Error('Gate must not connect');};
  let blocked:Awaited<ReturnType<typeof call>>,missingInventory:Awaited<ReturnType<typeof call>>;
  try{
    blocked=await call('/workspace/api/users','POST',undefined,{password:canary},{jwt:null,flush:false});equal(blocked.response.status,403);equal(blocked.request.bodyUsed,false);equal(forbiddenQueries,0);
    missingInventory=await call('/api/inventory','GET',undefined,undefined,{jwt:null,flush:false});equal(missingInventory.response.status,403);
    const body=await missingInventory.response.clone().json();equal(body.code,'IAP_REQUIRED');equal(body.requestId,missingInventory.observation!.requestId);equal(missingInventory.response.headers.get('X-Request-ID'),body.requestId);equal(forbiddenQueries,0);
  }
  finally{pool.query=originalQuery;pool.connect=originalConnect;}
  await flushObservation(blocked!.observation!);equal((await one("SELECT count(*) n FROM security_events WHERE event_type='ACCESS_JWT_MISSING' AND request_id=?",blocked!.observation!.requestId)).n,1);
  // Cold telemetry acquisition is delayed beyond the old 200ms cap. The 403
  // already exists; no session query or business work ran before rejection.
  let cold=true;const coldConnect=pool.connect;
  (pool as any).connect=async()=>{if(cold){cold=false;await new Promise(resolve=>setTimeout(resolve,300));}return coldConnect.call(pool);};
  try{await flushObservation(missingInventory!.observation!);}finally{pool.connect=coldConnect;}
  equal(await one('SELECT event_type,reason_code,source,decision,status_code,actor_user_id,actor_assurance FROM security_events WHERE request_id=?',missingInventory!.observation!.requestId),{event_type:'ACCESS_JWT_MISSING',reason_code:'JWT_MISSING',source:'BACKEND_GATE',decision:'DENY',status_code:403,actor_user_id:null,actor_assurance:'UNKNOWN'});
  equal((await one('SELECT count(*) n FROM security_event_feed WHERE request_id=?',missingInventory!.observation!.requestId)).n,1);
  equal((await one("SELECT count(*) n FROM security_events WHERE event_type='LOGIN_FAILED'")).n,0,'LOGIN_FAILED remains an ACTIVITY_LOG projection');
  // Replaying the same envelope does not duplicate events/alerts/history.
  const beforeReplay=await one('SELECT (SELECT count(*) FROM security_events) events,(SELECT count(*) FROM security_alerts) alerts,(SELECT count(*) FROM security_alert_history) history');
  await flushObservation(blocked!.observation!);
  equal(await one('SELECT (SELECT count(*) FROM security_events) events,(SELECT count(*) FROM security_alerts) alerts,(SELECT count(*) FROM security_alert_history) history'),beforeReplay);
  // TEST ONLY source fixtures: all five facts exist before concurrent detectors race to create a new alert.
  let lastRaceAudit=0;
  for(let index=0;index<5;index++){const inserted=await run("INSERT INTO activity_logs(user_id,action,resource,ip,request_id,security_context) VALUES(?,'LOGIN_FAILED','Session','test-only',?,?)",employee.id,randomUUID(),JSON.stringify({schemaVersion:1,eventType:'LOGIN_FAILED',actorUserId:null,targetUserId:employee.id,actorAssurance:'UNKNOWN',method:'POST',routeTemplate:'/api/auth/login'}));lastRaceAudit=inserted.meta.last_row_id;}
  const replayEvent=(await transaction(()=>eventByKey(requestDatabase(),'a.'+lastRaceAudit)))!;
  await Promise.all(Array.from({length:8},()=>telemetryTransaction(Date.now()+10000,client=>evaluateCandidates(client,[replayEvent],Date.now()+10000))));
  equal((await one("SELECT count(*) n FROM security_alerts WHERE rule_id='R01' AND subject_key=?",'target:'+employee.id)).n,1);
  equal((await one("SELECT trigger_count FROM security_alerts WHERE rule_id='R01' AND subject_key=?",'target:'+employee.id)).trigger_count,5);
  // Status commands are optimistic, idempotent and append their audit atomically.
  const firstCommand={operationId:randomUUID(),expectedVersion:1,toStatus:'ACKNOWLEDGED',reasonCode:'ACK_ACCEPTED'};
  let statusResult=await call('security-monitoring/alerts/'+accountAlert.id,'PUT',admin,firstCommand);equal(statusResult.response.status,200);
  equal((await statusResult.response.json()).alert.statusVersion,2);
  statusResult=await call('security-monitoring/alerts/'+accountAlert.id,'PUT',admin,firstCommand);equal(statusResult.response.status,200);check((await statusResult.response.json()).operation.alreadyApplied,'idempotent command replay');
  equal((await call('security-monitoring/alerts/'+accountAlert.id,'PUT',admin,{...firstCommand,reasonCode:'TRIAGE_STARTED'})).response.status,409);
  equal((await call('security-monitoring/alerts/'+accountAlert.id,'PUT',admin,{operationId:randomUUID(),expectedVersion:1,toStatus:'INVESTIGATING',reasonCode:'TRIAGE_STARTED'})).response.status,409);
  equal((await call('security-monitoring/alerts/'+accountAlert.id,'PUT',admin,{operationId:randomUUID(),expectedVersion:2,toStatus:'INVESTIGATING',reasonCode:'TRIAGE_STARTED'})).response.status,200);
  equal((await call('security-monitoring/alerts/'+accountAlert.id,'PUT',admin,{operationId:randomUUID(),expectedVersion:3,toStatus:'RESOLVED',reasonCode:'REMEDIATED'})).response.status,200);
  equal((await one('SELECT count(*) n FROM security_alert_history WHERE alert_id=?',accountAlert.id)).n,4);
  // Inject a history-write failure in the disposable owner DB: status must roll back too.
  const atomicAlert=await one("SELECT * FROM security_alerts WHERE rule_id='R02' LIMIT 1");
  await run("CREATE FUNCTION test_only_reject_history() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'TEST_ONLY_HISTORY_UNAVAILABLE'; END $$");
  await run('CREATE TRIGGER test_only_history_failure BEFORE INSERT ON security_alert_history FOR EACH ROW EXECUTE FUNCTION test_only_reject_history()');
  try{
    equal((await call('security-monitoring/alerts/'+atomicAlert.id,'PUT',admin,{operationId:randomUUID(),expectedVersion:1,toStatus:'ACKNOWLEDGED',reasonCode:'ACK_ACCEPTED'})).response.status,503);
    equal((await one('SELECT status,status_version FROM security_alerts WHERE id=?',atomicAlert.id)),{status:'OPEN',status_version:1});
    equal((await one('SELECT count(*) n FROM security_alert_history WHERE alert_id=?',atomicAlert.id)).n,1);
  }finally{await run('DROP TRIGGER test_only_history_failure ON security_alert_history');await run('DROP FUNCTION test_only_reject_history()');}
  // Every protected read is tested on canonical and workspace aliases.
  for(const prefix of ['/api/','/workspace/api/'])for(const path of ['overview','events','events/a.'+loginRow.id,'alerts','alerts/'+accountAlert.id,'rules']){
    equal((await call(prefix+'security-monitoring/'+path,'GET',admin)).response.status,200);
    for(const user of [employee,guest])equal((await call(prefix+'security-monitoring/'+path,'GET',user)).response.status,403);
  }
  for(const user of [employee,guest])for(const [path,method,body] of [['export','POST',{}],['reconcile','POST',{}],['alerts/'+accountAlert.id,'PUT',firstCommand]] as const)equal((await call('security-monitoring/'+path,method,user,body)).response.status,403);
  equal((await call('security-monitoring/alerts/'+accountAlert.id,'PUT',admin,firstCommand,{csrf:'wrong'})).response.status,403);
  // Filters, cursor replay, malformed IDs and exports are bounded and metadata-safe.
  const page=await call('security-monitoring/events?limit=2','GET',admin);equal(page.response.status,200);const pageData=await page.response.json();equal(pageData.items.length,2);check(pageData.page.hasMore&&pageData.page.nextCursor,'cursor pagination');
  const second=await call('security-monitoring/events?limit=2&cursor='+pageData.page.nextCursor,'GET',admin);equal(second.response.status,200);const secondData=await second.response.json();check(secondData.items.every((row:any)=>!pageData.items.some((prior:any)=>prior.eventKey===row.eventKey)),'cursor does not repeat rows');
  equal((await call('security-monitoring/events?cursor='+pageData.page.nextCursor+'&severity=HIGH','GET',admin)).response.status,400);
  equal((await call('security-monitoring/events?limit=101','GET',admin)).response.status,400);
  const exported=await call('security-monitoring/export','POST',admin,{});equal(exported.response.status,200);const exportedData=await exported.response.json();check(exportedData.rows.length>0,'export contains actual persisted fixtures');check(!Object.keys(exportedData.rows[0]).includes('metadata'),'export scalar allowlist');
  const reconciled=await call('security-monitoring/reconcile','POST',admin,{});equal(reconciled.response.status,200);check((await reconciled.response.json()).examined>0,'reconcile evaluates persisted sources');
  // Semantic permission changes create one ROLE-scoped alert, identical saves do not.
  const originalPermissions=(await all('SELECT permission_id FROM role_permissions WHERE role_id=2')).map(row=>row.permission_id),deletePermission=(await one("SELECT id FROM permissions WHERE name='product.delete'")).id;
  const roleCommand={role_id:2,permission_ids:[...originalPermissions,deletePermission]};
  equal((await call('roles','PUT',admin,roleCommand)).response.status,200);
  equal((await one("SELECT count(*) n FROM security_alerts WHERE rule_id='R04' AND subject_key='role:2'")).n,1);
  const changesBefore=(await one("SELECT count(*) n FROM security_event_feed WHERE event_type='PERMISSION_CHANGED'")).n;
  equal((await call('roles','PUT',admin,roleCommand)).response.status,200);
  equal((await one("SELECT count(*) n FROM security_event_feed WHERE event_type='PERMISSION_CHANGED'")).n,changesBefore);
  const allLogs=await one("SELECT (SELECT coalesce(string_agg(metadata::text,''),'') FROM security_events)||(SELECT coalesce(string_agg(security_context::text,''),'') FROM activity_logs) text");
  check(!allLogs.text.includes(canary),'no password/token/cookie canary in persisted logs');check(!allLogs.text.includes('different-identity@monitoring.test'),'no raw Access email logged');
  const roleRunner=()=>new Promise<void>((resolve,reject)=>{const child=spawn(process.execPath,['--import','tsx','backend/scripts/runtime-role.ts'],{env:{...process.env,INIT_RUNTIME_PASSWORD:'TestOnlyRuntimePassword!123'},stdio:['ignore','pipe','pipe'],windowsHide:true});let output='';child.stdout.on('data',value=>output+=value);child.stderr.on('data',value=>output+=value);child.on('error',reject);child.on('exit',code=>code===0?resolve():reject(new Error('Test role setup failed: '+output)));});
  await roleRunner();await roleRunner();
  const client=await pool.connect();
  try{
    await client.query('SET ROLE lumina_app');
    equal((await client.query('SELECT count(*)::integer n FROM lumina.security_event_feed')).rows[0].n>0,true);
    for(const sql of ['UPDATE lumina.security_events SET reason_code=reason_code','DELETE FROM lumina.security_events','TRUNCATE lumina.security_events','DELETE FROM lumina.security_alert_history','UPDATE lumina.security_alerts SET severity=severity']){await assert.rejects(()=>client.query(sql),/permission/);checks++;}
    await client.query('RESET ROLE');
  }finally{try{await client.query('RESET ROLE');}finally{client.release();}}
  const plan=await transaction(()=>retentionPlan(requestDatabase()));equal(plan.events,0);check(plan.active_alerts_retained>0,'active alerts retained');
  const retained=await transaction(()=>applyRetentionBatch(requestDatabase()));equal(retained.deletedEvents,0);equal(retained.deletedTerminalAlerts,0);
  // Expiry applies to decisions and terminal alerts only, including history; active alerts survive.
  const expiredId=randomUUID();
  await run("INSERT INTO security_events SELECT (jsonb_populate_record(NULL::security_events,to_jsonb(e)||jsonb_build_object('id',?::text,'dedup_key','TEST_ONLY_EXPIRED','occurred_at',(clock_timestamp()-interval '91 days')::text))).* FROM security_events e LIMIT 1",expiredId);
  await run("UPDATE security_alerts SET closed_at=clock_timestamp()-interval '181 days' WHERE id=?",accountAlert.id);
  const purged=await transaction(()=>applyRetentionBatch(requestDatabase()));equal(purged.deletedEvents,1);equal(purged.deletedTerminalAlerts,1);
  equal((await one('SELECT count(*) n FROM security_alert_history WHERE alert_id=?',accountAlert.id)).n,0);
  equal((await one('SELECT status FROM security_alerts WHERE id=?',atomicAlert.id)).status,'OPEN');
  // Additive audit context is optional: a missing new column preserves the canonical audit/login.
  await run('ALTER TABLE activity_logs RENAME COLUMN security_context TO test_only_security_context');
  try{equal((await call('auth/login','POST',undefined,{login:'employee-test',password:'TestOnly!Monitoring123'},{flush:false})).response.status,200);}
  finally{await run('ALTER TABLE activity_logs RENAME COLUMN test_only_security_context TO security_context');}
  equal((await one("SELECT security_context FROM activity_logs WHERE action='LOGIN' AND user_id=? ORDER BY id DESC LIMIT 1",employee.id)).security_context,null);
  // Real PostgreSQL semantics: COMMIT of a swallowed SQL failure reports ROLLBACK.
  // The wrapper must reject it and preserve the old quota, never report success.
  const beforeAborted=await one('SELECT count FROM rate_limits WHERE key=?','monitoring-read:'+admin.id);
  await assert.rejects(()=>transaction(async()=>{
    await requestDatabase().query('UPDATE rate_limits SET count=count+1 WHERE key=$1',['monitoring-read:'+admin.id]);
    try{await requestDatabase().query('SELECT 1/0');}catch(error:any){equal(error.code,'22012');}
  }),(error:any)=>error.code==='25P02');checks++;
  equal(await one('SELECT count FROM rate_limits WHERE key=?','monitoring-read:'+admin.id),beforeAborted);
  // The telemetry wrapper must also reject PostgreSQL's ROLLBACK command tag
  // after a swallowed SQL error; the request's quota row remains unchanged.
  await assert.rejects(()=>telemetryTransaction(Date.now()+4000,async client=>{
    await client.query('UPDATE rate_limits SET count=count+1 WHERE key=$1',['monitoring-read:'+admin.id]);
    try{await client.query('SELECT 1/0');}catch(error:any){equal(error.sqlstate,'22012');}
  }),(error:any)=>error.code==='MONITORING_TRANSACTION_ABORTED'&&error.outcome==='ROLLED_BACK');checks++;
  equal(await one('SELECT count FROM rate_limits WHERE key=?','monitoring-read:'+admin.id),beforeAborted);
  equal((await one('SELECT 1 n')).n,1,'pool remains usable after aborted transaction');
  // Exercise both Vercel runtime shapes through authentication and real SQL.
  for(const resource of ['overview','events','alerts','rules']){
    const selector='workspace/api/security-monitoring/'+resource;
    equal((await call('/workspace/api/security-monitoring/'+resource+'?path='+selector,'GET',admin)).response.status,200);
    equal((await call('/api/index?path='+selector,'GET',admin)).response.status,200);
  }
  const concurrentReads=await Promise.all(['overview','events','alerts','rules'].map(resource=>call('security-monitoring/'+resource,'GET',admin)));
  equal(concurrentReads.map(result=>result.response.status),[200,200,200,200]);
  // Invalid filters and denied requests consume the same durable quota.
  await run('UPDATE rate_limits SET count=119,rate_window=? WHERE key=?',Math.floor(Date.now()/900000),'monitoring-read:'+admin.id);
  equal((await call('security-monitoring/events?limit=101','GET',admin)).response.status,400);
  equal((await call('security-monitoring/events','GET',admin)).response.status,429);
  equal((await one('SELECT count FROM rate_limits WHERE key=?','monitoring-read:'+admin.id)).count,121);
  await run('UPDATE rate_limits SET count=120,rate_window=? WHERE key=?',Math.floor(Date.now()/900000)-1,'monitoring-read:'+admin.id);
  equal((await call('security-monitoring/rules','GET',admin)).response.status,200);
  equal((await one('SELECT count FROM rate_limits WHERE key=?','monitoring-read:'+admin.id)).count,1,'new quota window resets the existing shared counter');
  await run('UPDATE rate_limits SET count=0 WHERE key=?','monitoring-read:'+admin.id);
  // Capture off keeps queries available; module off has an explicit error and old DB paths.
  process.env.SECURITY_MONITORING_CAPTURE_ENABLED='false';equal((await call('security-monitoring/overview','GET',admin)).response.status,200);
  process.env.SECURITY_MONITORING_ENABLED='false';equal((await call('security-monitoring/overview','GET',admin)).response.status,503);
  equal((await call('inventory','GET',employee)).response.status,200);
  console.log(JSON.stringify({suite:'Security Monitoring implementation smoke',checks,passed:true,scope:'Disposable PGlite TEST ONLY; no cloud'}));
}finally{await pool.end();}
