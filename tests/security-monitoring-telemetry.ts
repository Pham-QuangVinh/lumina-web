// TEST ONLY: deterministic clients, no .env, remote DB, or cloud calls.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
process.env.DOTENV_CONFIG_PATH='.lumina-telemetry-no-env-'+process.pid;
assert.equal(existsSync(process.env.DOTENV_CONFIG_PATH),false);
Object.assign(process.env,{NODE_ENV:'test',DATABASE_URL:'postgresql://offline:offline@127.0.0.1:1/offline',DATABASE_SSL:'false',DATABASE_CA_FILE:'',DATABASE_CA_PEM:'',APP_ORIGIN:'https://lumina.test',ZERO_TRUST_ENABLED:'false',WORKER_ORIGIN:'',WORKER_PROXY_SECRET:'',VERCEL_ENV:'',SECURITY_MONITORING_ENABLED:'true',SECURITY_MONITORING_CAPTURE_ENABLED:'true',SECURITY_MONITORING_HMAC_KEY:Buffer.alloc(32,31).toString('base64url')});
const {pool}=await import('../backend/src/models/database');
const {telemetryTransaction}=await import('../backend/src/models/securityMonitoringModel');
const {flushObservation}=await import('../backend/src/services/securityEventService');
const {scheduleObservation,drainMonitoring}=await import('../backend/src/services/securityMonitoringLifecycle');
const {TelemetryFailure,telemetryDiagnostic}=await import('../backend/src/services/securityTelemetryDiagnostics');
const {monitoringLimits}=await import('../backend/src/config/securityMonitoring');
const observations=await import('../backend/src/middleware/securityObservation');
type Stage='ACQUIRE'|'BEGIN'|'SETTINGS'|'PERSIST_FACTS'|'EVALUATE_CANDIDATES'|'COMMIT'|'ROLLBACK'|'RELEASE';
let connects=0,releases=0,broken=0,active=0,checks=0,seq=0;
let acquisitionMs=0,failAcquire=false,transient=0,transientCode='40001',failDetection=false,failRelease=false;
let commitMode:''|'aborted'|'ambiguous'|'failed'='',commitNumber=0;
let failCommitNumber=0;
let acquireBarrier:Promise<void>|undefined;
let hook:((stage:Stage)=>void)|undefined;
const waits:Partial<Record<Stage,number>>={},persisted=new Map<string,any[]>(),trace:Array<{id:number;stage:Stage|string}>=[];
const logs:any[][]=[],originalWarn=console.warn;
const canary='TEST_ONLY_SECRET_JWT_COOKIE_PASSWORD_METADATA';
console.warn=(...args:any[])=>{logs.push(args);};
const check=(fn:()=>void)=>{fn();checks++;};
const failure=()=>Object.assign(new Error(canary),{code:transientCode,detail:canary,connectionString:canary});
function fakeClient(){
  const id=++seq;active++;
  let aborted=false,closed=false,tail:Promise<any>=Promise.resolve();
  const pending=new Map<string,any[]>();
  return {
    query(sql:string,args:any[]=[]){
      const stage:Stage=sql==='BEGIN'?'BEGIN':sql==='COMMIT'?'COMMIT':sql==='ROLLBACK'?'ROLLBACK':sql.startsWith('SELECT set_config')?'SETTINGS':sql.startsWith('INSERT INTO security_events')?'PERSIST_FACTS':'EVALUATE_CANDIDATES';
      const operation=tail.then(async()=>{
        trace.push({id,stage});hook?.(stage);if(waits[stage])await delay(waits[stage]);
        if(closed)throw failure();
        if(stage==='ROLLBACK'){pending.clear();aborted=false;return {command:'ROLLBACK',rows:[]};}
        if(stage==='BEGIN'){aborted=false;return {command:'BEGIN',rows:[]};}
        if(stage==='COMMIT'){
          commitNumber++;
          const mode=!failCommitNumber||failCommitNumber===commitNumber?commitMode:'';
          if(mode)commitMode='';
          if(mode==='aborted'||aborted){pending.clear();return {command:'ROLLBACK',rows:[]};}
          if(mode==='failed')throw Object.assign(new Error(canary),{code:'08006'});
          for(const [key,value] of pending)persisted.set(key,value);pending.clear();
          if(mode==='ambiguous')throw Object.assign(new Error(canary),{code:'08006'});
          return {command:'COMMIT',rows:[]};
        }
        if(stage==='PERSIST_FACTS'){
          if(transient-->0){aborted=true;throw failure();}
          pending.set(args[0],args);
        }
        if(stage==='EVALUATE_CANDIDATES'&&failDetection){aborted=true;throw Object.assign(new Error(canary),{code:'XX000'});}
        if(aborted)throw Object.assign(new Error(canary),{code:'25P02'});
        return {rows:[],rowCount:0};
      });
      tail=operation.catch(()=>{});return operation;
    },
    release(error?:unknown){trace.push({id,stage:'RELEASE'});closed=true;pending.clear();active--;releases++;if(error)broken++;if(failRelease){failRelease=false;throw new Error(canary);}}
  };
}
(pool as any).connect=async()=>{connects++;await acquireBarrier;hook?.('ACQUIRE');if(failAcquire)throw failure();if(acquisitionMs)await delay(acquisitionMs);return fakeClient();};
const envelope=async(event='ACCESS_JWT_MISSING')=>(await observations.observeRequest(async()=>{
  observations.bindObservation(new Request('https://lumina.test/api/inventory'),randomUUID(),'203.0.113.7');
  if(event==='AUTHORIZATION_DENIED')observations.observeActor({id:2,role:'Employee',email:canary});
  observations.recordSecurityFact(event as any,event==='AUTHORIZATION_DENIED'?'PERMISSION_DENIED':'JWT_MISSING',{stage:'GATE',password:canary});
  observations.finalizeObservation(403);
})).observation!;
function reset(){
  acquisitionMs=0;failAcquire=false;transient=0;transientCode='40001';failDetection=false;failRelease=false;commitMode='';failCommitNumber=0;commitNumber=0;hook=undefined;acquireBarrier=undefined;
  for(const key of Object.keys(waits))delete waits[key as Stage];
}
try{
  acquisitionMs=300;
  const started=performance.now();
  await assert.doesNotReject(()=>telemetryTransaction(Date.now()+2000,async()=>{}),'A 300ms cold connection must fit the telemetry acquisition budget');
  check(()=>assert.ok(performance.now()-started>=250));check(()=>assert.equal(releases,1));
  reset();await telemetryTransaction(Date.now()+2000,async()=>{});check(()=>assert.equal(active,0));
  // Acquisition cap, deadline cap, late client release, late rejection, sync throw.
  acquisitionMs=monitoringLimits.acquireMs+60;
  let prior=releases;
  await assert.rejects(()=>telemetryTransaction(Date.now()+6000,async()=>{}),(e:any)=>e.code==='MONITORING_ACQUIRE_TIMEOUT'&&e.stage==='ACQUIRE');checks++;
  await delay(120);check(()=>assert.equal(releases,prior+1));
  reset();acquisitionMs=100;prior=releases;
  await assert.rejects(()=>telemetryTransaction(Date.now()+1040,async()=>{}),(e:any)=>e.stage==='ACQUIRE');checks++;
  await delay(120);check(()=>assert.equal(releases,prior+1));
  reset();
  const connect=pool.connect;
  (pool as any).connect=()=>{throw failure();};
  await assert.rejects(()=>telemetryTransaction(Date.now()+2000,async()=>{}),(e:any)=>e.code==='MONITORING_POOL_REJECTED');checks++;
  (pool as any).connect=async()=>{await delay(100);throw failure();};
  await assert.rejects(()=>telemetryTransaction(Date.now()+1040,async()=>{}),TelemetryFailure);checks++;await delay(120);
  pool.connect=connect;
  // Expired observation jobs must not accumulate unbounded pending borrows in
  // pg while their acquisition promises are still unresolved.
  let releaseBorrows!:()=>void;acquireBarrier=new Promise<void>(resolve=>{releaseBorrows=resolve;});
  const borrows=Array.from({length:4},()=>telemetryTransaction(Date.now()+1050,async()=>{},{requestId:randomUUID()}));
  const settled=Promise.allSettled(borrows);await delay(80);
  await assert.rejects(()=>telemetryTransaction(Date.now()+2000,async()=>{},{requestId:randomUUID()}),(e:any)=>e.code==='MONITORING_ACQUIRE_BUSY');checks++;
  const expiredBorrows=await settled;check(()=>assert.equal(expiredBorrows.filter(result=>result.status==='rejected').length,4));
  releaseBorrows();await delay(30);reset();check(()=>assert.equal(active,0));
  // Fast denial must perform no database acquisition. The background flush may
  // subsequently acquire a cold connection without changing the HTTP response.
  const {config}=await import('../backend/src/config/runtime');
  const {createDispatcher}=await import('../backend/src/app');
  const gateConfig=config.zeroTrust;
  config.zeroTrust={...gateConfig,enabled:true,teamDomain:'https://telemetry-test.cloudflareaccess.com',audience:'test-only',production:false};
  const beforeDenial=connects;
  const denied=await observations.observeRequest(()=>createDispatcher()(new Request('https://lumina.test/api/inventory',{headers:{Cookie:canary,Authorization:canary}}),'203.0.113.7'));
  config.zeroTrust=gateConfig;
  check(()=>assert.equal(connects,beforeDenial));check(()=>assert.equal(denied.result.status,403));
  const body=await denied.result.clone().json();check(()=>assert.equal(body.code,'IAP_REQUIRED'));
  check(()=>assert.equal(body.requestId,denied.observation!.requestId));check(()=>assert.equal(denied.result.headers.get('X-Request-ID'),body.requestId));
  check(()=>assert.equal(denied.observation!.actorUserId,null));
  acquisitionMs=300;
  await scheduleObservation(denied.observation);await drainMonitoring();
  const stored=persisted.get(denied.observation!.facts[0].id)!;
  check(()=>assert.ok(stored));check(()=>assert.equal(stored[4],'ACCESS_JWT_MISSING'));check(()=>assert.equal(stored[7],null));
  check(()=>assert.equal(stored[16],'JWT_MISSING'));check(()=>assert.equal(stored[14],'BACKEND_GATE'));check(()=>assert.equal(stored[15],'DENY'));
  check(()=>assert.equal(denied.result.status,403));
  reset();acquisitionMs=600;
  const aged=await envelope();aged.startedAt=Date.now()-23000;prior=releases;
  await scheduleObservation(aged);await delay(350);
  check(()=>assert.equal(releases,prior+1));check(()=>assert.equal(denied.result.status,403));
  reset();const auth=await envelope('AUTHORIZATION_DENIED');await flushObservation(auth);
  check(()=>assert.equal(persisted.get(auth.facts[0].id)![7],2));
  // Persistence is committed before detection; failure must leave the fact.
  const detectionFailed=await envelope();failDetection=true;
  await assert.rejects(()=>flushObservation(detectionFailed),(e:any)=>e.outcome.persistence==='COMMITTED'&&e.outcome.detection==='FAILED');checks++;
  check(()=>assert.ok(persisted.has(detectionFailed.facts[0].id)));
  reset();const beforeReplay=persisted.size;await flushObservation(detectionFailed);check(()=>assert.equal(persisted.size,beforeReplay));
  // Transient retries occur only after rollback and release; stable fact IDs.
  const retry=await envelope();transient=1;const retryOffset=trace.length;
  await flushObservation(retry);
  const retryTrace=trace.slice(retryOffset),inserts=retryTrace.filter(row=>row.stage==='PERSIST_FACTS');
  check(()=>assert.equal(inserts.length,2));check(()=>assert.ok(persisted.has(retry.facts[0].id)));
  const rollbackAt=retryTrace.findIndex(row=>row.id===inserts[0].id&&row.stage==='ROLLBACK');
  const releaseAt=retryTrace.findIndex(row=>row.id===inserts[0].id&&row.stage==='RELEASE');
  check(()=>assert.ok(rollbackAt>=0&&releaseAt>rollbackAt&&retryTrace.findIndex(row=>row.id===inserts[1].id)>releaseAt));
  for(const code of ['40001','40P01','55P03','08006','42501']){
    reset();const obs=await envelope();transient=10;transientCode=code;const offset=trace.length;
    await assert.rejects(()=>flushObservation(obs));checks++;
    check(()=>assert.equal(trace.slice(offset).filter(row=>row.stage==='PERSIST_FACTS').length,['40001','40P01','55P03'].includes(code)?2:1));
    check(()=>assert.ok(!persisted.has(obs.facts[0].id)));
  }
  for(const mode of ['aborted','ambiguous','failed'] as const){
    reset();commitMode=mode;const obs=await envelope(),offset=trace.length;
    await assert.rejects(()=>flushObservation(obs),(e:any)=>e.outcome.persistence===(mode==='aborted'?'ROLLED_BACK':'UNKNOWN'));checks++;
    check(()=>assert.equal(trace.slice(offset).filter(row=>row.stage==='PERSIST_FACTS').length,1));
    check(()=>assert.equal(persisted.has(obs.facts[0].id),mode==='ambiguous'));
    const count=persisted.size;reset();await flushObservation(obs);check(()=>assert.equal(persisted.size,count+(mode==='ambiguous'?0:1)));
  }
  reset();commitMode='ambiguous';failCommitNumber=2;
  const ambiguousDetection=await envelope();
  await assert.rejects(()=>flushObservation(ambiguousDetection),(e:any)=>e.outcome.persistence==='COMMITTED'&&e.outcome.detection==='UNKNOWN');checks++;
  reset();commitMode='ambiguous';const scheduledAmbiguity=await envelope();await scheduleObservation(scheduledAmbiguity);
  check(()=>assert.ok(persisted.has(scheduledAmbiguity.facts[0].id)));
  // Deadlines at each SQL stage. A slow in-flight operation settles before the
  // queued ROLLBACK; wrappers also prevent callbacks from using released clients.
  for(const stage of ['BEGIN','SETTINGS','PERSIST_FACTS','EVALUATE_CANDIDATES','COMMIT'] as const){
    reset();waits[stage]=stage==='COMMIT'?720:220;
    await assert.rejects(()=>telemetryTransaction(Date.now()+1150,client=>client.query(stage==='EVALUATE_CANDIDATES'?'SELECT document FROM security_event_feed':'INSERT INTO security_events VALUES($1)',[randomUUID()]),{workStage:stage==='EVALUATE_CANDIDATES'?'EVALUATE_CANDIDATES':'PERSIST_FACTS'}),(e:any)=>e.stage===stage);checks++;
    check(()=>assert.equal(active,0));
  }
  reset();transient=1;waits.ROLLBACK=600;prior=broken;
  const cleanupFailure=await envelope();
  await assert.rejects(()=>flushObservation(cleanupFailure),(e:any)=>!e.failure.retrySafe);checks++;
  check(()=>assert.ok(broken>prior));await delay(120);
  reset();failRelease=true;const releasedFact=await envelope();await flushObservation(releasedFact);
  check(()=>assert.ok(persisted.has(releasedFact.facts[0].id)));
  // Queue age and request age refuse work before opening a connection.
  reset();let before=connects;
  const expiredQueue=await envelope();
  await assert.rejects(()=>flushObservation(expiredQueue,Date.now()-monitoringLimits.batchMs),(e:any)=>e.failure.stage==='QUEUE_WAIT');checks++;
  const old=await envelope();old.startedAt=Date.now()-monitoringLimits.observationMs;
  await assert.rejects(()=>flushObservation(old),(e:any)=>e.failure.stage==='QUEUE_WAIT');checks++;
  check(()=>assert.equal(connects,before));
  // Four pending jobs only. Queue waiting counts toward the original deadline.
  let unblock!:()=>void;acquireBarrier=new Promise<void>(resolve=>{unblock=resolve;});failAcquire=true;
  const realNow=Date.now;let tick=0;Date.now=()=>realNow()+tick;
  before=connects;
  const queued=await envelope(),tasks=Array.from({length:12},()=>scheduleObservation(queued));
  check(()=>assert.equal(tasks.filter(Boolean).length,4));check(()=>assert.equal(tasks.filter(task=>!task).length,8));
  await delay(5);tick=monitoringLimits.batchMs+1;
  unblock();try{await Promise.all(tasks);await drainMonitoring();check(()=>assert.equal(connects,before+1));}finally{Date.now=realNow;}reset();
  const resumed=scheduleObservation(await envelope());check(()=>assert.ok(resumed));await resumed;
  before=connects;process.env.SECURITY_MONITORING_CAPTURE_ENABLED='false';
  check(()=>assert.equal(scheduleObservation(queued),undefined));
  const disabled=await flushObservation(queued);check(()=>assert.deepEqual(disabled,{persistence:'SKIPPED',detection:'SKIPPED'}));check(()=>assert.equal(connects,before));
  process.env.SECURITY_MONITORING_CAPTURE_ENABLED='true';
  // Distinct failures have independent diagnostic buckets; arbitrary values are
  // never emitted even when supplied as error text, detail or metadata fields.
  telemetryDiagnostic('FLUSH_FAILED','ACQUIRE',{requestId:canary,eventCount:Infinity,attempt:99},new Error(canary),Infinity);
  telemetryDiagnostic('FLUSH_FAILED','BEGIN',{requestId:randomUUID(),eventCount:-1},Object.assign(new Error(canary),{code:'bad '+canary}));
  const categoryOffset=logs.length;
  for(let i=0;i<5;i++)telemetryDiagnostic('FLUSH_FAILED','SETTINGS',{requestId:randomUUID()},new TelemetryFailure('MONITORING_QUERY_FAILED','SETTINGS',1,{code:'53300'}));
  telemetryDiagnostic('FLUSH_FAILED','SETTINGS',{requestId:randomUUID()},new TelemetryFailure('MONITORING_QUERY_FAILED','SETTINGS',1,{code:'42501'}));
  check(()=>assert.equal(logs.slice(categoryOffset).filter(([,data])=>data.sqlstate==='53300').length,2));
  check(()=>assert.equal(logs.slice(categoryOffset).filter(([,data])=>data.sqlstate==='42501').length,1));
  const serialized=JSON.stringify(logs);
  for(const secret of [canary,'203.0.113.7','postgresql://'])check(()=>assert.ok(!serialized.includes(secret)));
  const permitted=new Set(['code','stage','requestId','errorCode','sqlstate','durationMs','attempt','eventCount','persistence','detection']);
  for(const [label,data] of logs.filter(([label])=>label==='Monitoring diagnostic')){
    check(()=>assert.ok(Object.keys(data).every(key=>permitted.has(key))));
    check(()=>assert.ok(Number.isFinite(data.durationMs)&&data.durationMs>=0&&data.durationMs<=25000));
    if(data.sqlstate)check(()=>assert.match(data.sqlstate,/^[A-Z0-9]{5}$/));
  }
  for(const expected of ['MONITORING_ACQUIRE_TIMEOUT','MONITORING_QUERY_FAILED','BUFFER_FULL','COMMITTED','UNKNOWN','ROLLBACK','RELEASE'])check(()=>assert.ok(serialized.includes(expected),'Missing diagnostic category: '+expected));
  check(()=>assert.equal(active,0));
  console.log(JSON.stringify({suite:'Telemetry acquisition, deadlines, retry and diagnostics',checks,passed:true,scope:'Deterministic clients only; no DB/cloud; cold 300ms and acquisition cap 2500ms'}));
}finally{reset();console.warn=originalWarn;await delay(150);await pool.end();}
