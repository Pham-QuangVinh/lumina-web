// Stage 4 TEST ONLY. Refuse every hosted/non-disposable database before importing runtime.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { generateKeyPair, SignJWT } from 'jose';
import { spawn } from 'node:child_process';
const endpoint=new URL(process.env.TEST_DATABASE_URL||'http://invalid');
if(endpoint.hostname!=='127.0.0.1'||endpoint.pathname!=='/lumina_test'||process.env.DATABASE_URL!==process.env.TEST_DATABASE_URL)throw new Error('Fresh embedded loopback database required');
Object.assign(process.env,{NODE_ENV:'test',APP_ORIGIN:'https://lumina.test',INIT_ADMIN_EMAIL:'admin@stage4.test',INIT_ADMIN_PASSWORD:'TestOnly!Stage4Password123',ZERO_TRUST_ENABLED:'true',CF_ACCESS_TEAM_DOMAIN:'https://stage4.cloudflareaccess.com',CF_ACCESS_AUD:'stage4-test-only',SECURITY_MONITORING_ENABLED:'true',SECURITY_MONITORING_CAPTURE_ENABLED:'true',SECURITY_MONITORING_HMAC_KEY:Buffer.alloc(32,19).toString('base64url')});
const {pool,run,one,all,transaction,requestDatabase}=await import('../backend/src/models/database');
const {migrate}=await import('../backend/src/models/migrate');
const {initialize}=await import('../backend/src/services/initializeService');
const {hashPassword}=await import('../backend/src/middleware/security');
const {createDispatcher}=await import('../backend/src/app');
const observation=await import('../backend/src/middleware/securityObservation');
const {flushObservation}=await import('../backend/src/services/securityEventService');
const lifecycle=await import('../backend/src/services/securityMonitoringLifecycle');
const {eventByKey,telemetryTransaction,persistFacts}=await import('../backend/src/models/securityMonitoringModel');
const {evaluateCandidates,changeAlertStatus}=await import('../backend/src/services/securityAlertService');
const service=await import('../backend/src/services/securityMonitoringService');
const {allowedTransitions,transitionReasons}=await import('../shared/securityMonitoring');
const key=await generateKeyPair('RS256');const dispatcher=createDispatcher({keyResolver:async()=>key.publicKey});
const canary='TEST_ONLY_STAGE4_PASSWORD_COOKIE_API_KEY_BODY';
let checks=0;
const eq=(a:unknown,b:unknown,message?:string)=>{assert.deepEqual(a,b,message);checks++;};
const ok=(value:unknown,message?:string)=>{assert.ok(value,message);checks++;};
async function group(id:string,work:()=>Promise<void>){const before=checks;await work();console.log(JSON.stringify({group:id,checks:checks-before,status:'PASS'}));}
async function reset(){await transaction(async()=>{await run('DELETE FROM security_alert_history');await run('DELETE FROM security_alerts');await run('DELETE FROM security_events');await run("DELETE FROM activity_logs WHERE resource='TEST_ONLY_STAGE4'");});}
async function jwt(email:string,expired=false){return new SignJWT({email}).setProtectedHeader({alg:'RS256'}).setIssuer(process.env.CF_ACCESS_TEAM_DOMAIN!).setAudience(process.env.CF_ACCESS_AUD!).setSubject('TEST_ONLY').setIssuedAt().setExpirationTime(expired?Math.floor(Date.now()/1000)-120:'10m').sign(key.privateKey);}
type Session={id:number;cookie:string;csrf:string;jwt:string};
async function call(path:string,method='GET',session?:Session,body?:unknown,assertion:string|null|undefined=session?.jwt,flush=true){
  const request=new Request('https://lumina.test'+(path.startsWith('/')?path:'/api/'+path),{method,headers:{Origin:'https://lumina.test','Content-Type':'application/json',...(session?{Cookie:session.cookie,'X-CSRF-Token':session.csrf}:{}),...(assertion?{'Cf-Access-Jwt-Assertion':assertion}:{}),'X-Test-Secret':canary},...(body!==undefined?{body:JSON.stringify(body)}:{})});
  const observed=await observation.observeRequest(()=>dispatcher(request,'203.0.113.90'));
  if(flush&&observed.observation)await flushObservation(observed.observation);
  return observed;
}
async function login(login:string):Promise<Session>{const response=(await call('auth/login','POST',undefined,{login,password:'TestOnly!Stage4Password123'})).result;eq(response.status,200);const cookie=response.headers.get('Set-Cookie')!.split(';')[0];const user=(await (await call('bootstrap','GET',{cookie} as Session)).result.json()).user;return {id:user.id,cookie,csrf:user.csrf,jwt:await jwt(user.email)};}
async function fact(actor:number,time:string,event='AUTHORIZATION_DENIED'){
  const id=randomUUID(),requestId=randomUUID();
  await run("INSERT INTO security_events(id,dedup_key,occurred_at,request_id,event_type,category,severity,actor_user_id,actor_assurance,actor_role,method,route_template,status_code,source,decision,reason_code,metadata) VALUES(?,?,?,?,?,'AUTHORIZATION','MEDIUM',?,'SESSION','Admin','GET','/api/users',403,'BACKEND_AUTHORIZATION','DENY','PERMISSION_DENIED','{}')",id,'TEST_ONLY:'+id,time,requestId,event,actor);
  return (await transaction(()=>eventByKey(requestDatabase(),'s.'+id)))!;
}
async function failed(target:number|null,time:string,clientKey='a'.repeat(64),legacy=false){
  const row=await run("INSERT INTO activity_logs(user_id,action,resource,ip,created_at,request_id,security_context) VALUES(?,'LOGIN_FAILED','TEST_ONLY_STAGE4','TEST_ONLY',?,?,?)",target,time,randomUUID(),legacy?null:JSON.stringify({schemaVersion:1,eventType:'LOGIN_FAILED',actorUserId:null,targetUserId:target,actorAssurance:'UNKNOWN',clientKey,clientKeyVersion:'v1',method:'POST',routeTemplate:'/api/auth/login'}));
  return (await transaction(()=>eventByKey(requestDatabase(),'a.'+row.meta.last_row_id)))!;
}
const evaluate=(events:any[],deadline=Date.now()+15000)=>telemetryTransaction(Math.max(deadline,Date.now()+2000),client=>evaluateCandidates(client,events,deadline));
const at=(base:number,offset:number)=>new Date(base+offset).toISOString();
try{
  await pool.query('CREATE ROLE anon NOLOGIN');await pool.query('CREATE ROLE authenticated NOLOGIN');
  await migrate();await initialize();
  for(const [name,role] of [['employee',2],['guest',3]] as const){const user=await run("INSERT INTO users(name,username,email,password_hash,status) VALUES(?,?,?,?,'Active')",name,name,name+'@stage4.test',await hashPassword('TestOnly!Stage4Password123'));await run('INSERT INTO user_roles(user_id,role_id) VALUES(?,?)',user.meta.last_row_id,role);}
  const admin=await login('admin'),employee=await login('employee'),guest=await login('guest');
  await group('F05 threshold, exact lower-bound, actor/target/NAT and legacy',async()=>{
    await reset();const base=Date.now()-5000;const events=[];
    // Exactly at the lower bound is excluded; 2ms inside stays in the next window too.
    events.push(await failed(guest.id,at(base,-600000)));
    for(let n=0;n<3;n++)events.push(await failed(guest.id,at(base,-1000+n)));
    const anchor=await failed(guest.id,at(base,0));
    await evaluate([anchor]);eq((await one('SELECT count(*) n FROM security_alerts')).n,0,'Threshold minus one');
    const inside=await failed(guest.id,at(base,-599998));await evaluate([anchor]);
    let alert=await one("SELECT * FROM security_alerts WHERE rule_id='R01'");ok(alert);eq(alert.trigger_count,5);eq(alert.subject_key,'target:'+guest.id);eq(alert.severity,'HIGH');
    const next=await failed(guest.id,at(base,1));await evaluate([next]);alert=await one("SELECT * FROM security_alerts WHERE rule_id='R01'");eq(alert.latest_window_count,6);eq(alert.trigger_count,5);eq((await one('SELECT count(*) n FROM security_alert_history')).n,1);
    await reset();const unknown=[];for(let n=0;n<4;n++)unknown.push(await failed(null,at(base,n)));await evaluate(unknown);eq((await one('SELECT count(*) n FROM security_alerts')).n,0);
    const fifth=await failed(null,at(base,5));await evaluate([fifth]);alert=await one("SELECT * FROM security_alerts WHERE rule_id='R01B'");ok(alert);eq(alert.severity,'MEDIUM');eq(alert.subject_kind,'CLIENT');eq(alert.subject_user_id,null);
    // A different pseudonymous IP does not combine with the existing subject.
    await evaluate([await failed(null,at(base,6),'b'.repeat(64))]);eq((await one('SELECT count(*) n FROM security_alerts')).n,1);
    await reset();for(let n=0;n<5;n++)await evaluate([await failed(guest.id,at(base,n),'a'.repeat(64),true)]);eq((await one('SELECT count(*) n FROM security_alerts')).n,0,'Legacy is not detector evidence');
  });
  await group('F06 twenty detector tasks, replay, deadline, cooldown',async()=>{
    await reset();const base=Date.now()-60000;let latest:any;
    for(let n=0;n<5;n++)latest=await fact(employee.id,at(base,n));
    // Exercise twenty detector transactions, independently of the production telemetry
    // bounded telemetry acquire/drop policy (tested by LC01 and the burst benchmark).
    const results=await Promise.all(Array.from({length:20},()=>transaction(()=>evaluateCandidates(requestDatabase(),[latest],Date.now()+15000))));
    eq(results.reduce((sum,result)=>sum+result.opened,0),1);eq((await one('SELECT count(*) n FROM security_alerts')).n,1);eq((await one('SELECT count(*) n FROM security_alert_history')).n,1);
    let alert=await one('SELECT * FROM security_alerts LIMIT 1');eq(alert.trigger_count,5);
    const partial=await evaluate([latest],Date.now()+100);eq(partial.partial,true);eq(partial.evaluated,0);
    await transaction(()=>changeAlertStatus(requestDatabase(),alert.id,{operationId:randomUUID(),expectedVersion:1,toStatus:'FALSE_POSITIVE',reasonCode:'AUTHORIZED_TEST'},admin.id,randomUUID()));
    const newer=await fact(employee.id,at(base,10));await evaluate([newer]);eq((await one('SELECT count(*) n FROM security_alerts')).n,1,'Cooldown suppresses');
    await run("UPDATE security_alerts SET closed_at=clock_timestamp()-interval '31 minutes' WHERE id=?",alert.id);
    await evaluate([latest]);eq((await one('SELECT count(*) n FROM security_alerts')).n,1,'Old watermark does not reopen');
    await evaluate([newer]);eq((await one('SELECT count(*) n FROM security_alerts')).n,2,'New evidence after cooldown opens a new alert');
    eq((await one("SELECT count(*) n FROM security_alerts WHERE status='OPEN'")).n,1);
  });
  await group('F08 every allowed/forbidden status pair',async()=>{
    const statuses=['OPEN','ACKNOWLEDGED','INVESTIGATING','RESOLVED','FALSE_POSITIVE'];
    for(const from of statuses)for(const to of statuses){
      await reset();const base=Date.now()-10000;let source:any;for(let n=0;n<5;n++)source=await fact(employee.id,at(base,n));await evaluate([source]);const alert=await one('SELECT * FROM security_alerts');
      if(from!=='OPEN')await run("UPDATE security_alerts SET status=?,closed_at=CASE WHEN ? THEN clock_timestamp() ELSE NULL END,resolution_code=CASE WHEN ? THEN 'AUTHORIZED_TEST' ELSE NULL END WHERE id=?",from,['RESOLVED','FALSE_POSITIVE'].includes(from),['RESOLVED','FALSE_POSITIVE'].includes(from),alert.id);
      const command={operationId:randomUUID(),expectedVersion:1,toStatus:to,reasonCode:transitionReasons[to]?.[0]||'RULE_THRESHOLD_REACHED'};
      if(allowedTransitions[from].includes(to)){const result=await transaction(()=>changeAlertStatus(requestDatabase(),alert.id,command,admin.id,randomUUID()));eq(result.alert.status,to);eq(result.alert.statusVersion,2);}
      else{await assert.rejects(()=>transaction(()=>changeAlertStatus(requestDatabase(),alert.id,command,admin.id,randomUUID())),(error:any)=>error.status===409);checks++;eq((await one('SELECT status_version FROM security_alerts WHERE id=?',alert.id)).status_version,1);}
    }
  });
  await group('ZT JWT classifications, session expiry, SQL injection, sensitive input',async()=>{
    await reset();
    for(const [assertion,event,reason] of [[null,'ACCESS_JWT_MISSING','JWT_MISSING'],['TEST_ONLY_INVALID_JWT','ACCESS_JWT_INVALID','JWT_INVALID'],[await jwt('admin@stage4.test',true),'ACCESS_JWT_EXPIRED','JWT_EXPIRED']] as const){const result=await call('security-monitoring/events','GET',admin,undefined,assertion);eq(result.result.status,403);const record=await one('SELECT event_type,reason_code FROM security_events WHERE request_id=?',result.observation!.requestId);eq(record,{event_type:event,reason_code:reason});}
    const expired=await login('guest');await run('UPDATE sessions SET expires_at=0 WHERE user_id=?',guest.id);const response=await call('profile','GET',expired);eq(response.result.status,401);eq(response.observation!.facts[0].eventType,'AUTHENTICATION_REQUIRED');eq(response.observation!.facts[0].reasonCode,'SESSION_UNAVAILABLE');
    for(const query of ["q='+OR+1=1--",'actorUserId=1%20OR%201%3D1','severity=LOW&severity=HIGH','requestId='+encodeURIComponent(canary),'cursor='+encodeURIComponent('<script>')])eq((await call('security-monitoring/events?'+query,'GET',admin)).result.status,400);
    const payload=await call('security-monitoring/export','POST',admin,{password:canary,authorization:canary});eq(payload.result.status,400);
    const text=JSON.stringify(await all('SELECT metadata FROM security_events'))+JSON.stringify(await all('SELECT security_context FROM activity_logs'))+JSON.stringify(await all('SELECT * FROM security_alert_history'));
    ok(!text.includes(canary));ok(!text.includes(admin.cookie));ok(!text.includes(admin.jwt));
    const before=(await one('SELECT count(*) n FROM users')).n;ok(before>=3,'Tables still intact');
  });
  await group('F09 filters, alert pagination and out-of-range active alert',async()=>{
    await reset();const base=Date.now()-10000;let last:any;for(let n=0;n<5;n++)last=await fact(employee.id,at(base,n));await evaluate([last]);
    const filtered=await transaction(()=>service.listSecurityEvents(requestDatabase(),{actorUserId:String(employee.id),severity:'MEDIUM',category:'AUTHORIZATION',eventType:'AUTHORIZATION_DENIED',source:'BACKEND_AUTHORIZATION',q:'PERMISSION_DENIED',limit:'2'}));eq(filtered.items.length,2);ok(filtered.page.hasMore);
    const byRequest=await transaction(()=>service.listSecurityEvents(requestDatabase(),{requestId:last.requestId!}));eq(byRequest.items.length,1);
    const byUser=await transaction(()=>service.listSecurityEvents(requestDatabase(),{q:String(employee.id),eventType:'AUTHORIZATION_DENIED'}));eq(byUser.items.length,5);
    await run("UPDATE security_alerts SET created_at=clock_timestamp()-interval '60 days'");
    const active=await transaction(()=>service.listSecurityAlerts(requestDatabase(),{}));eq(active.items.length,1,'Active is not cut off at seven days');
    const bounded=await transaction(()=>service.listSecurityAlerts(requestDatabase(),{from:at(Date.now(),-86400000),to:new Date().toISOString()}));eq(bounded.items.length,0);
    const secondActor=await run("INSERT INTO users(name,username,email,password_hash,status) VALUES('TEST ONLY','pagination','pagination@stage4.test','TEST_ONLY_NOT_HASH','Active')");for(let n=0;n<5;n++)last=await fact(secondActor.meta.last_row_id,at(base,n));await evaluate([last]);
    const first=await transaction(()=>service.listSecurityAlerts(requestDatabase(),{limit:'1'}));ok(first.page.hasMore);const second=await transaction(()=>service.listSecurityAlerts(requestDatabase(),{limit:'1',cursor:first.page.nextCursor!}));ok(first.items[0].id!==second.items[0].id);eq(second.page.hasMore,false);
  });
  await group('F10 zero/exact5000/5001/2MiB export and DTO allowlist',async()=>{
    await reset();const range={from:'2001-01-01T00:00:00Z',to:'2001-01-02T00:00:00Z'};
    eq((await transaction(()=>service.exportSecurityEvents(requestDatabase(),range))).rows.length,0);
    await run("INSERT INTO security_events(id,dedup_key,occurred_at,request_id,event_type,category,severity,actor_assurance,method,route_template,status_code,source,decision,reason_code) SELECT md5('TEST_ONLY_EXPORT:'||g)::uuid,'TEST_ONLY_EXPORT:'||g,'2001-01-01T01:00:00Z'::timestamptz+g*interval '1 microsecond',md5('TEST_ONLY_REQUEST:'||g)::uuid,'ACCESS_JWT_MISSING','ZERO_TRUST','MEDIUM','UNKNOWN','GET','/x',403,'BACKEND_GATE','DENY','JWT_MISSING' FROM generate_series(1,5000) g");
    const result=await transaction(()=>service.exportSecurityEvents(requestDatabase(),range));eq(result.rows.length,5000);ok(Buffer.byteLength(JSON.stringify(result))<=2*1024*1024);ok(!Object.hasOwn(result.rows[0],'clientKey'));ok(!Object.hasOwn(result.rows[0],'metadata'));
    await run("INSERT INTO security_events SELECT (jsonb_populate_record(NULL::security_events,to_jsonb(e)||jsonb_build_object('id',?::text,'dedup_key','TEST_ONLY_EXTRA'))).* FROM security_events e LIMIT 1",randomUUID());
    await assert.rejects(()=>transaction(()=>service.exportSecurityEvents(requestDatabase(),range)),(error:any)=>error.status===413);checks++;
    await run("DELETE FROM security_events WHERE dedup_key='TEST_ONLY_EXTRA'");await run("UPDATE security_events SET route_template=repeat('x',160)");
    await assert.rejects(()=>transaction(()=>service.exportSecurityEvents(requestDatabase(),range)),(error:any)=>error.status===413);checks++;
  });
  await group('F11 reconcile missing detector, row limit, resume and missing view',async()=>{
    await reset();
    await run("INSERT INTO security_events(id,dedup_key,occurred_at,request_id,event_type,category,severity,actor_user_id,actor_assurance,actor_role,method,route_template,status_code,source,decision,reason_code) SELECT md5('TEST_ONLY_RECONCILE:'||g)::uuid,'TEST_ONLY_RECONCILE:'||g,clock_timestamp()-interval '2 minutes'+g*interval '1 microsecond',md5('TEST_ONLY_RECONCILE_REQ:'||g)::uuid,'AUTHORIZATION_DENIED','AUTHORIZATION','MEDIUM',?,'SESSION','Employee','GET','/api/users',403,'BACKEND_AUTHORIZATION','DENY','PERMISSION_DENIED' FROM generate_series(1,1001) g",employee.id);
    eq((await one('SELECT count(*) n FROM security_alerts')).n,0);
    let result=await transaction(()=>service.reconcileSecurityEvents(requestDatabase(),{}));ok(result.partial);ok(result.nextCursor);ok(result.examined<=1000);let examined=result.examined,rounds=0;
    while(result.partial&&rounds++<20){const previous=result.nextCursor;result=await transaction(()=>service.reconcileSecurityEvents(requestDatabase(),{cursor:previous!}));examined+=result.examined;ok(result.examined>0,'Resume advances');}
    eq(result.partial,false);eq(examined,1001);eq((await one('SELECT count(*) n FROM security_alerts')).n,1);eq((await one('SELECT latest_window_count FROM security_alerts')).latest_window_count,1001);
    const alert=await one('SELECT sample_event_keys FROM security_alerts');eq(alert.sample_event_keys.length,10);
    await run('ALTER VIEW security_event_feed RENAME TO test_only_missing_feed');
    try{eq((await call('security-monitoring/overview','GET',admin,undefined,admin.jwt,false)).result.status,503);}finally{await run('ALTER VIEW test_only_missing_feed RENAME TO security_event_feed');}
  });
  await group('DS03 runtime positive writes and immutable events/history/alert identity',async()=>{
    const setup=()=>new Promise<void>((resolve,reject)=>{const child=spawn(process.execPath,['--import','tsx','backend/scripts/runtime-role.ts'],{env:{...process.env,INIT_RUNTIME_PASSWORD:'TestOnly!Stage4Runtime123'},stdio:['ignore','pipe','pipe'],windowsHide:true});child.on('error',reject);child.on('exit',code=>code===0?resolve():reject(new Error('TEST_ONLY role setup failed')));});
    await setup();await setup();
    await transaction(async()=>{const client=requestDatabase();await client.query('SET LOCAL ROLE lumina_app');const id=randomUUID();const envelope:any={requestId:randomUUID(),statusCode:403,actorUserId:employee.id,actorRole:'Employee',actorAssurance:'SESSION',method:'GET',routeTemplate:'/api/users',clientKey:null,clientKeyVersion:null,facts:[{id,occurredAt:new Date().toISOString(),eventType:'AUTHORIZATION_DENIED',reasonCode:'PERMISSION_DENIED',metadata:{},primary:true}]};await persistFacts(client,envelope);ok(await eventByKey(client,'s.'+id));});
    for(const role of ['lumina_app','anon','authenticated']){
      const queries=role==='lumina_app'?['UPDATE security_events SET reason_code=reason_code','DELETE FROM security_events','TRUNCATE security_events','UPDATE security_alert_history SET reason_code=reason_code','DELETE FROM security_alert_history','TRUNCATE security_alert_history','UPDATE security_alerts SET subject_key=subject_key','UPDATE security_alerts SET threshold_snapshot=threshold_snapshot','UPDATE security_alerts SET severity=severity']:['SELECT * FROM security_events','SELECT * FROM security_alerts','SELECT * FROM security_alert_history','SELECT * FROM security_event_feed'];
      for(const sql of queries){await assert.rejects(()=>transaction(async()=>{const client=requestDatabase();await client.query('SET LOCAL ROLE '+role);return client.query(sql.replace(/\bsecurity_/g,'lumina.security_'));}),/permission/);checks++;}
    }
    eq((await all("SELECT rowsecurity FROM pg_tables WHERE schemaname='lumina' AND tablename LIKE 'security_%'")).every(row=>row.rowsecurity),true);
  });
  await group('LC01 actual buffer overflow, drain and detector failure preserves events',async()=>{
    const observed=await call('users','GET',employee,undefined,employee.jwt,false);eq(observed.result.status,403);
    const originalConnect=pool.connect,diagnostics:any[]=[];const warn=console.warn;let release!:()=>void;const held=new Promise<void>(resolve=>{release=resolve;});
    (pool as any).connect=async()=>{await held;throw new Error('TEST_ONLY_CONNECTION_FAILURE');};console.warn=(...values:any[])=>{diagnostics.push(values);};
    try{const tasks=Array.from({length:30},()=>lifecycle.scheduleObservation(observed.observation));eq(tasks.filter(Boolean).length,4);eq(tasks.filter(value=>!value).length,26);release();await Promise.all(tasks);await lifecycle.drainMonitoring();ok(diagnostics.some(values=>values[1]?.code==='BUFFER_FULL'));ok(!JSON.stringify(diagnostics).includes(canary));}finally{pool.connect=originalConnect;console.warn=warn;release();}
    await run("CREATE FUNCTION test_only_detector_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'TEST_ONLY_DETECTOR_FAILURE'; END $$");await run('CREATE TRIGGER test_only_detector_failure BEFORE UPDATE ON security_alerts FOR EACH ROW EXECUTE FUNCTION test_only_detector_failure()');
    const fresh=await call('users','GET',employee,undefined,employee.jwt,false);
    try{await assert.rejects(()=>flushObservation(fresh.observation!));checks++;eq((await one('SELECT count(*) n FROM security_events WHERE request_id=?',fresh.observation!.requestId)).n,1);}finally{await run('DROP TRIGGER test_only_detector_failure ON security_alerts');await run('DROP FUNCTION test_only_detector_failure()');}
    const histories=(await one('SELECT count(*) n FROM security_alert_history')).n;
    await transaction(()=>service.reconcileSecurityEvents(requestDatabase(),{}));
    eq((await one('SELECT count(*) n FROM security_events WHERE request_id=?',fresh.observation!.requestId)).n,1);
    await transaction(()=>service.reconcileSecurityEvents(requestDatabase(),{}));
    eq((await one('SELECT count(*) n FROM security_alert_history')).n,histories,'Reconciliation does not duplicate existing alert history');
  });
  await group('RB01 anonymous matrix, LC01 Vercel waitUntil contract',async()=>{
    const alert=(await one('SELECT id FROM security_alerts LIMIT 1')).id;
    for(const prefix of ['/api/','/workspace/api/'])for(const [path,method,body] of [['overview','GET',undefined],['events','GET',undefined],['alerts','GET',undefined],['rules','GET',undefined],['export','POST',{}],['reconcile','POST',{}],['alerts/'+alert,'PUT',{}]] as const){
      eq((await call(prefix+'security-monitoring/'+path,method,undefined,body,admin.jwt)).result.status,401);
    }
    const symbol=Symbol.for('@vercel/request-context'),previous=(globalThis as any)[symbol],tracked:Promise<void>[]=[];
    (globalThis as any)[symbol]={get:()=>({waitUntil:(task:Promise<void>)=>tracked.push(task)})};
    try{const {default:adapter}=await import('../api/index');const response=await adapter.fetch(new Request('https://lumina.test/api/index?path=workspace/api/users'));eq(response.status,403);eq(tracked.length,1);await Promise.all(tracked);eq((await one('SELECT count(*) n FROM security_events WHERE request_id=?',response.headers.get('X-Request-ID'))).n,1);}finally{if(previous===undefined)delete (globalThis as any)[symbol];else (globalThis as any)[symbol]=previous;}
  });
  await group('F04 unknown commit outcome stops automatic retry; explicit replay deduplicates',async()=>{
    const observed=await call('users','GET',employee,undefined,employee.jwt,false),connect=pool.connect;let injected=false;
    (pool as any).connect=async()=>{
      const client=await connect.call(pool),query=client.query,release=client.release;
      (client as any).query=async(...args:any[])=>{const result=await (query as any).apply(client,args);if(args[0]==='COMMIT'&&!injected){injected=true;throw Object.assign(new Error('TEST_ONLY_COMMIT_RECEIPT_LOST'),{code:'08006'});}return result;};
      client.release=(error?:Error|boolean)=>{client.query=query;client.release=release;release.call(client,error);};return client;
    };
    try{await assert.rejects(()=>flushObservation(observed.observation!),(error:any)=>error.outcome.persistence==='UNKNOWN'&&error.failure.sqlstate==='08006');checks++;ok(injected);eq((await one('SELECT count(*) n FROM security_events WHERE request_id=?',observed.observation!.requestId)).n,1);}finally{pool.connect=connect;}
    await flushObservation(observed.observation!);eq((await one('SELECT count(*) n FROM security_events WHERE request_id=?',observed.observation!.requestId)).n,1);
  });
  await group('F04B lost detector COMMIT receipt preserves one alert and history',async()=>{
    await reset();const base=Date.now()-10000;
    for(let n=0;n<4;n++)await fact(employee.id,at(base,n));
    const observed=await call('users','GET',employee,undefined,employee.jwt,false),connect=pool.connect;
    let commits=0;
    (pool as any).connect=async()=>{
      const client=await connect.call(pool),query=client.query,release=client.release;
      (client as any).query=async(...args:any[])=>{
        const result=await (query as any).apply(client,args);
        if(args[0]==='COMMIT'&&++commits===2)throw Object.assign(new Error('TEST_ONLY_DETECTOR_COMMIT_RECEIPT_LOST'),{code:'08006'});
        return result;
      };
      client.release=(error?:Error|boolean)=>{client.query=query;client.release=release;release.call(client,error);};return client;
    };
    try{await assert.rejects(()=>flushObservation(observed.observation!),(error:any)=>error.outcome.persistence==='COMMITTED'&&error.outcome.detection==='UNKNOWN');checks++;eq(commits,2);}finally{pool.connect=connect;}
    const before=await one('SELECT (SELECT count(*) FROM security_events) events,(SELECT count(*) FROM security_alerts) alerts,(SELECT count(*) FROM security_alert_history) history');
    eq(before,{events:5,alerts:1,history:1});
    await flushObservation(observed.observation!);
    eq(await one('SELECT (SELECT count(*) FROM security_events) events,(SELECT count(*) FROM security_alerts) alerts,(SELECT count(*) FROM security_alert_history) history'),before);
  });
  await group('OP02 feature off on schema without Monitoring names/context',async()=>{
    process.env.SECURITY_MONITORING_ENABLED='false';process.env.SECURITY_MONITORING_CAPTURE_ENABLED='false';
    await run('ALTER VIEW security_event_feed RENAME TO test_only_feature_off_feed');
    await run('ALTER TABLE security_events RENAME TO test_only_feature_off_events');
    await run('ALTER TABLE activity_logs RENAME COLUMN security_context TO test_only_feature_off_context');
    try{eq((await call('inventory','GET',employee)).result.status,200);eq((await call('activity','GET',admin)).result.status,200);eq((await call('auth/login','POST',undefined,{login:'employee',password:'TestOnly!Stage4Password123'})).result.status,200);eq((await call('security-monitoring/events','GET',admin)).result.status,503);}
    finally{await run('ALTER TABLE activity_logs RENAME COLUMN test_only_feature_off_context TO security_context');await run('ALTER TABLE test_only_feature_off_events RENAME TO security_events');await run('ALTER VIEW test_only_feature_off_feed RENAME TO security_event_feed');process.env.SECURITY_MONITORING_ENABLED='true';process.env.SECURITY_MONITORING_CAPTURE_ENABLED='true';}
  });
  console.log(JSON.stringify({suite:'Security Monitoring Stage4 verification',checks,status:'PASS',scope:'TEST ONLY disposable PGlite; no real DB; serialized WASM transactions are not native multi-session proof'}));
}finally{await lifecycle.drainMonitoring();await pool.end();}
