// Synthetic fixtures for a disposable LOCAL test DB only. Not a production load test.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
const url=new URL(process.env.TEST_DATABASE_URL||'http://invalid');
if(!['127.0.0.1','localhost'].includes(url.hostname)||!/^lumina_test(?:_[a-z0-9]+)?$/.test(url.pathname.slice(1)))throw new Error('Disposable loopback test database required');
Object.assign(process.env,{DATABASE_URL:process.env.TEST_DATABASE_URL,INIT_ADMIN_EMAIL:'perf@monitoring.test',INIT_ADMIN_PASSWORD:'TestOnly!PerfPassword123',APP_ORIGIN:'https://lumina.test',DEMO_MODE:'false'});
Object.assign(process.env,{SECURITY_MONITORING_ENABLED:'true',SECURITY_MONITORING_CAPTURE_ENABLED:'false',SECURITY_MONITORING_HMAC_KEY:Buffer.alloc(32,29).toString('base64url')});
const {pool,transaction,requestDatabase}=await import('../backend/src/models/database');
const {migrate}=await import('../backend/src/models/migrate');
const {initialize}=await import('../backend/src/services/initializeService');
const {securityOverview,listSecurityEvents}=await import('../backend/src/services/securityMonitoringService');
const {eventWhere}=await import('../backend/src/models/securityMonitoringModel');
const {createDispatcher}=await import('../backend/src/app');
const {observeRequest}=await import('../backend/src/middleware/securityObservation');
const {scheduleObservation,drainMonitoring}=await import('../backend/src/services/securityMonitoringLifecycle');
const {startSession}=await import('../backend/src/middleware/security');
const dispatch=createDispatcher();
const percentile=(samples:number[],p:number)=>[...samples].sort((a,b)=>a-b)[Math.min(samples.length-1,Math.ceil(samples.length*p)-1)];
async function request(resource:string,session:any,method='GET'){
  return observeRequest(()=>dispatch(new Request('https://lumina.test/api/'+resource,{method,headers:{Cookie:session.cookie.split(';')[0],'X-CSRF-Token':session.csrfToken,Origin:'https://lumina.test','Content-Type':'application/json'},...(method==='POST'?{body:'{}'}:{})}),'127.0.0.1'));
}
try{
  await migrate();await initialize();
  const session=await startSession(new Request('https://lumina.test'),1,true);
  const timings:Record<string,number[]>={inventoryOff:[],inventoryOn:[],auditOff:[],auditOn:[]};
  for(let round=0;round<35;round++)for(const capture of round%2?[true,false]:[false,true]){
    process.env.SECURITY_MONITORING_CAPTURE_ENABLED=String(capture);
    let start=performance.now();const inventory=await request('inventory',session);assert.equal(inventory.result.status,200);if(round>=5)timings[capture?'inventoryOn':'inventoryOff'].push(performance.now()-start);
    const task=scheduleObservation(inventory.observation);if(task)await task;
    const logoutSession=await startSession(new Request('https://lumina.test'),1,true);
    start=performance.now();const audited=await request('auth/logout',logoutSession,'POST');assert.equal(audited.result.status,200);if(round>=5)timings[capture?'auditOn':'auditOff'].push(performance.now()-start);
    const auditTask=scheduleObservation(audited.observation);if(auditTask)await auditTask;
  }
  const cpu:number[]=[];
  for(let n=0;n<1100;n++){const start=performance.now();await observeRequest(async()=>200);if(n>=100)cpu.push(performance.now()-start);}
  const inventoryOff=percentile(timings.inventoryOff,.95),inventoryOn=percentile(timings.inventoryOn,.95),auditOff=percentile(timings.auditOff,.95),auditOn=percentile(timings.auditOn,.95);
  const latencyTargets={observationCpu:percentile(cpu,.95)<=2,inventory:inventoryOn-inventoryOff<=Math.max(10,inventoryOff*.05),enhancedAudit:auditOn-auditOff<=Math.max(50,auditOff*.15)};
  console.log(JSON.stringify({suite:'Security Monitoring request latency',scope:'TEST ONLY PGlite, dispatcher response time; flush awaited AFTER measurement; paired alternating on/off; no hosted services',warmupPairs:5,pairs:30,p95Ms:{inventoryOff,inventoryOn,auditOff,auditOn,observationCpu:percentile(cpu,.95)},latencyTargets}));
  // Real scheduler burst: bounded best-effort loss must not change application responses.
  const employee=(await pool.query("INSERT INTO lumina.users(name,username,email,password_hash,status) VALUES('TEST ONLY burst','burst','burst@perf.test','TEST_ONLY_NOT_A_LOGIN_HASH','Active') RETURNING id")).rows[0];
  await pool.query('INSERT INTO lumina.user_roles(user_id,role_id) VALUES($1,2)',[employee.id]);const staff=await startSession(new Request('https://lumina.test'),employee.id,true);
  let accepted=0,dropped=0;const responseLatency:number[]=[],tasks:Promise<void>[]=[];
  await Promise.all(Array.from({length:40},async(_,n)=>{const start=performance.now(),denied=n%2===0;const observed=await request(denied?'users':'inventory',staff);assert.equal(observed.result.status,denied?403:200);responseLatency.push(performance.now()-start);const task=scheduleObservation(observed.observation);if(observed.observation?.facts.length){if(task){accepted++;tasks.push(task);}else dropped++;}}));
  await Promise.all(tasks);await drainMonitoring();
  const persisted=(await pool.query("SELECT count(*)::integer n FROM lumina.security_events WHERE event_type='AUTHORIZATION_DENIED'")).rows[0].n;
  assert.equal(accepted+dropped,20);assert.ok(persisted<=accepted);
  console.log(JSON.stringify({suite:'Security Monitoring bounded burst',requests:40,concurrency:40,expectedDenials:20,accepted,dropped,persisted,responseP95Ms:percentile(responseLatency,.95),scope:'TEST ONLY loopback PGlite; serialized WASM transactions; best effort may additionally lose accepted envelopes on acquire timeout'}));
  // Synthetic query benchmark starts from a fresh logical dataset in this disposable DB.
  await transaction(async()=>{for(const table of ['security_alert_history','security_alerts','security_events','activity_logs'])await requestDatabase().query('DELETE FROM '+table);});
  await transaction(async()=>{
    const client=requestDatabase();await client.query("SET LOCAL statement_timeout='120s'");
    await client.query("INSERT INTO security_events(id,dedup_key,occurred_at,request_id,event_type,category,severity,actor_user_id,actor_assurance,actor_role,method,route_template,status_code,source,decision,reason_code,metadata) SELECT md5('monitoring-perf:'||g)::uuid,'TEST_ONLY_PERF:'||g,clock_timestamp()-(g*interval '1 second'),md5('monitoring-request:'||g)::uuid,'AUTHORIZATION_DENIED','AUTHORIZATION','MEDIUM',1,'SESSION','Admin','GET','/api/users',403,'BACKEND_AUTHORIZATION','DENY','PERMISSION_DENIED','{}'::jsonb FROM generate_series(1,100000) g");
    await client.query("INSERT INTO users(id,name,username,email,password_hash,status) SELECT g+100,'TEST ONLY performance user','perf-user-'||g,'perf-'||g||'@example.invalid','TEST_ONLY_NOT_A_LOGIN_HASH','Active' FROM generate_series(1,1000) g");
    await client.query("INSERT INTO security_alerts(id,rule_id,rule_version,subject_key,subject_kind,subject_user_id,severity,status,first_matched_at,last_matched_at,trigger_count,latest_window_count,threshold_snapshot,window_seconds_snapshot,last_event_key,evidence_start,evidence_end,sample_event_keys) SELECT md5('monitoring-alert:'||g)::uuid,'R02','1','actor:'||(g+100),'ACTOR',g+100,'HIGH','OPEN',clock_timestamp(),clock_timestamp(),5,5,5,300,'s.'||md5('monitoring-perf:'||g)::uuid::text,clock_timestamp()-interval '5 minutes',clock_timestamp(),'[]'::jsonb FROM generate_series(1,1000) g");
    await client.query('ANALYZE security_events');await client.query('ANALYZE security_alerts');
  });
  const samples:number[]=[];let total=0,coldMs=0;
  for(let index=0;index<13;index++){
    const start=performance.now();
    await transaction(async()=>{const client=requestDatabase();await client.query("SET LOCAL TIME ZONE 'UTC'");const overview=await securityOverview(client,{});assert.equal(overview.counts.totalEvents,100000);assert.equal(overview.counts.openAlerts,1000);const events=await listSecurityEvents(client,{limit:'25'});assert.equal(events.items.length,25);assert.ok(events.page.nextCursor);total=overview.counts.totalEvents;});
    const elapsed=performance.now()-start;
    if(index===0)coldMs=elapsed;
    if(index>=3)samples.push(elapsed);
  }
  samples.sort((a,b)=>a-b);
  const query=eventWhere({from:new Date(Date.now()-86400000*7).toISOString(),to:new Date().toISOString()});
  const plan=await transaction(()=>requestDatabase().query('EXPLAIN (FORMAT JSON) SELECT f.event_key FROM security_event_feed f WHERE '+query.sql+' ORDER BY f.occurred_at DESC,f.event_key DESC LIMIT 25',query.args));
  console.log(JSON.stringify({suite:'Security Monitoring local performance',scope:'TEST ONLY, synthetic 100000 events/1000 alerts; no cloud',totalEvents:total,warmupIterations:3,coldMs:Math.round(coldMs),samples:samples.length,p50Ms:Math.round(samples[4]),p95Ms:Math.round(samples[9]),targetMs:500,targetMet:samples[9]<=500,queryPlan:plan.rows[0]['QUERY PLAN']}));
  const sizes=await transaction(()=>requestDatabase().query("SELECT relname,pg_total_relation_size(relid)::bigint bytes FROM pg_statio_user_tables WHERE schemaname='lumina' AND relname IN ('security_events','security_alerts','activity_logs') ORDER BY relname"));
  console.log(JSON.stringify({suite:'Security Monitoring synthetic storage',relations:sizes.rows}));
  if(samples[9]>500||Object.values(latencyTargets).some(value=>!value))process.exitCode=1;
}finally{await pool.end();}
