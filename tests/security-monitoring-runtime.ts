// Database-free deterministic lock model, not native PostgreSQL contention proof.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
process.env.DOTENV_CONFIG_PATH='.lumina-runtime-no-env-'+process.pid;
assert.equal(existsSync(process.env.DOTENV_CONFIG_PATH),false);
Object.assign(process.env,{DATABASE_URL:'postgresql://offline:offline@127.0.0.1:1/offline',NODE_ENV:'test',DATABASE_SSL:'false',APP_ORIGIN:'https://lumina.test',ZERO_TRUST_ENABLED:'false',SECURITY_MONITORING_ENABLED:'true',SECURITY_MONITORING_CAPTURE_ENABLED:'false',VERCEL_ENV:'',WORKER_ORIGIN:'',WORKER_PROXY_SECRET:'',DATABASE_CA_FILE:'',DATABASE_CA_PEM:''});
const {pool,transaction,requestTransaction,requestDatabase}=await import('../backend/src/models/database');
const {handleSecurityMonitoring}=await import('../backend/src/controllers/securityMonitoringController');
const {throttle,AppError}=await import('../backend/src/middleware/security');
const {vercelRequest}=await import('../backend/src/config/vercelRequest');
const {eventQuery,queryInput}=await import('../backend/src/services/securityMonitoringService');
const {withRequestDiagnostics,diagnosticNames,diagnosticResource,measureRequestPhase,reportRequestTimings}=await import('../backend/src/config/requestDiagnostics');
const {monitoringQuotaPolicy}=await import('../backend/src/services/securityMonitoringQuota');
const admin={id:1,role:'Admin',csrf:'test-only'};
const counters=new Map<string,number>(),owners=new Map<string,any>();
const windows=new Map<string,number>();
const waiters=new Map<string,Set<()=>void>>();
const poolWaiters:Array<()=>void>=[],trace:Array<{id:number;event:string;count?:number}>=[];
let active=0,peak=0,max=2,rollbacks=0,injected='',releasedBroken=0,sequence=0;
let incrementFailures=0,incrementError='55P03',commitDelayMs=0,acquireDelayMs=0,failRollback=false,failAcquire=false,failRelease=false;
let commitFailure:''|'before'|'after'|'rollback-tag'='';
let afterRollback:(()=>void)|undefined;
let holdOverview:(()=>Promise<void>)|undefined;
const deferred=()=>{let resolve!:()=>void;const promise=new Promise<void>(done=>{resolve=done;});return {promise,resolve};};
let checks=0;
const check=(fn:()=>void)=>{fn();checks++;};
const logs:unknown[][]=[],warn=console.warn,info=console.info;
console.warn=(...args)=>{logs.push(args);};
console.info=(...args)=>{logs.push(args);};
function fakeClient(){
  const id=++sequence,pending=new Map<string,number>(),pendingWindows=new Map<string,number>();let aborted=false,quota=false,lockTimeoutMs=100;
  const unlock=()=>{for(const [key,owner] of owners)if(owner===client){owners.delete(key);for(const wake of waiters.get(key)||[])wake();}pending.clear();};
  const client={
    release(error?:unknown){active--;if(error){releasedBroken++;unlock();}trace.push({id,event:'RELEASE'});poolWaiters.shift()?.();if(quota&&failRelease){failRelease=false;throw new Error('TEST_ONLY_RELEASE_FAILURE');}},
    async query(sql:string,args:any[]=[]):Promise<any>{
      if(sql.startsWith("SELECT set_config('search_path'")){quota=true;lockTimeoutMs=Number(args[1]);check(()=>assert.equal(Number(args[2]),2000));}
      if(injected==='ROLLBACK'&&sql==='ROLLBACK'){injected='';throw new Error('TEST_ONLY_ROLLBACK_FAILURE');}
      if(sql==='BEGIN'){aborted=false;return {command:'BEGIN',rows:[]};}
      if(sql==='ROLLBACK'){
        if(quota&&failRollback){failRollback=false;throw new Error('TEST_ONLY_ROLLBACK_FAILURE');}
        rollbacks++;aborted=false;unlock();trace.push({id,event:'ROLLBACK'});afterRollback?.();return {command:'ROLLBACK',rows:[]};
      }
      if(sql==='COMMIT'){
        trace.push({id,event:'COMMIT_SENT'});
        const failure=quota?commitFailure:'';if(quota)commitFailure='';
        if(quota)await delay(commitDelayMs);
        if(failure==='before')throw Object.assign(new Error('TEST_ONLY_FAILED_COMMIT'),{code:'55P03'});
        if(failure==='rollback-tag')aborted=true;
        const command=aborted?'ROLLBACK':'COMMIT';
        if(!aborted)for(const [key,count] of pending){counters.set(key,count);windows.set(key,pendingWindows.get(key)!);}
        unlock();trace.push({id,event:command});
        // Server applied COMMIT, but the client lost the response. Even if the
        // surfaced code is 55P03, it must not trigger a quota retry.
        if(failure==='after')throw Object.assign(new Error('TEST_ONLY_LOST_COMMIT_ACK'),{code:'55P03'});
        return {command,rows:[]};
      }
      if(injected&&sql.includes(injected)){const code=injected.startsWith('INSERT')?'55P03':'57014';injected='';aborted=true;throw Object.assign(new Error('TEST_ONLY_SECRET_SQL_MESSAGE'),{code});}
      if(aborted)throw Object.assign(new Error('aborted'),{code:'25P02'});
      if(sql.startsWith('INSERT INTO rate_limits')){
        trace.push({id,event:'INCREMENT'});
        if(quota&&incrementFailures>0){incrementFailures--;aborted=true;throw Object.assign(new Error('TEST_ONLY_SECRET_SQL_MESSAGE'),{code:incrementError});}
        const key=args[0];
        while(owners.has(key)&&owners.get(key)!==client){
          try{await new Promise<void>((resolve,reject)=>{
            const waiting=waiters.get(key)||new Set<()=>void>();waiters.set(key,waiting);
            const wake=()=>{clearTimeout(timer);waiting.delete(wake);resolve();};
            const timer=setTimeout(()=>{waiting.delete(wake);reject(Object.assign(new Error('TEST_ONLY_LOCK_TIMEOUT'),{code:'55P03'}));},lockTimeoutMs);
            waiting.add(wake);
          });}catch(error){aborted=true;throw error;}
        }
        owners.set(key,client);pending.set(key,windows.get(key)===args[1]?(counters.get(key)||0)+1:1);pendingWindows.set(key,args[1]);
        if(quota){
          check(()=>assert.match(sql,/RETURNING count$/));
          const count=pending.get(key)!;trace.push({id,event:'RETURNING',count});return {rows:[{count}],rowCount:1};
        }
      }
      if(sql.startsWith('SELECT count FROM rate_limits')){trace.push({id,event:'SEPARATE_COUNT_SELECT'});return {rows:[{count:pending.get(args[0])??counters.get(args[0])}],rowCount:1};}
      if(sql.includes('GROUP BY GROUPING SETS')){await holdOverview?.();return {rows:[{document:{group:7,count:0,authenticationFailures:0,authorizationDenied:0}}]};}
      if(sql.includes('high_critical'))return {rows:[{open:0,high_critical:0}]};
      if(sql.includes("jsonb_build_object('last'"))return {rows:[{document:{last:null}}]};
      return {rows:[],rowCount:0};
    }
  };return client;
}
(pool as any).connect=async()=>{
  if(failAcquire)throw Object.assign(new Error('TEST_ONLY_POOL_UNAVAILABLE'),{code:'53300'});
  return new Promise(resolve=>{
    const acquire=()=>{active++;peak=Math.max(peak,active);const client=fakeClient();trace.push({id:sequence,event:'ACQUIRE'});void delay(acquireDelayMs).then(()=>resolve(client));};
    if(active>=max)poolWaiters.push(acquire);else acquire();
  });
};
const call=(resource:string,user:any=admin)=>withRequestDiagnostics(randomUUID(),async()=>{
  const req=new Request('https://lumina.test/api/security-monitoring/'+resource);
  return requestTransaction(req,async()=>{
    try{return new Response(JSON.stringify(await handleSecurityMonitoring(req,user,['security-monitoring',resource.split('?')[0]])));}
    catch(error){if(error instanceof AppError)return new Response(JSON.stringify({code:error.code}),{status:error.status});throw error;}
  });
});
try{
  // Reproduce the legacy topology: quota lock survives until all action work ends.
  const held=deferred(),release=deferred();
  const legacy=transaction(async()=>{await throttle('monitoring-read:1',120);held.resolve();await release.promise;});
  await held.promise;
  await assert.rejects(()=>transaction(()=>throttle('monitoring-read:1',120)),(error:any)=>error.code==='55P03');checks++;
  release.resolve();await legacy;
  check(()=>assert.equal(owners.size,0));
  {
  // Production-like fan-out: the server retains each quota lock for 250ms
  // between returning the increment and receiving COMMIT, with a two-client pool.
  const quotaKey='monitoring-read:1',window=Math.floor(Date.now()/900000);
  counters.set(quotaKey,0);windows.set(quotaKey,window);commitDelayMs=250;
  const fanoutOffset=trace.length;
  const fanout=await Promise.all(['overview','events','alerts','rules'].map(resource=>call(resource)));
  check(()=>assert.deepEqual(fanout.map(result=>result.status),[200,200,200,200]));
  check(()=>assert.equal(counters.get(quotaKey),4));
  check(()=>assert.equal(trace.slice(fanoutOffset).filter(entry=>entry.event==='INCREMENT').length,4));
  check(()=>assert.equal(trace.slice(fanoutOffset).filter(entry=>entry.event==='SEPARATE_COUNT_SELECT').length,0));
  check(()=>assert.deepEqual(trace.slice(fanoutOffset).filter(entry=>entry.event==='RETURNING').map(entry=>entry.count),[1,2,3,4]));
  counters.set(quotaKey,118);commitDelayMs=75;
  const boundary=await Promise.all(['overview','events','alerts','rules'].map(resource=>call(resource)));
  check(()=>assert.deepEqual(boundary.map(result=>result.status).sort(),[200,200,429,429]));
  check(()=>assert.equal(counters.get(quotaKey),122));
  counters.set(quotaKey,999);windows.set(quotaKey,window-1);commitDelayMs=0;
  const rollover=await call('rules');check(()=>assert.equal(rollover.status,200));
  check(()=>assert.equal(counters.get(quotaKey),1));check(()=>assert.equal(windows.get(quotaKey),window));
  // A real timeout in the lock model: the first attempt waits 1000ms. Only its
  // confirmed rollback releases this external owner; retry then increments once.
  owners.set(quotaKey,{external:true});counters.set(quotaKey,0);
  afterRollback=()=>{owners.delete(quotaKey);for(const wake of waiters.get(quotaKey)||[])wake();afterRollback=undefined;};
  const retryOffset=trace.length,retryLogOffset=logs.length;
  const retried=await call('rules');check(()=>assert.equal(retried.status,200));check(()=>assert.equal(counters.get(quotaKey),1));
  const retryTrace=trace.slice(retryOffset),increments=retryTrace.filter(entry=>entry.event==='INCREMENT');
  check(()=>assert.equal(increments.length,2));
  const rolledBack=retryTrace.findIndex(entry=>entry.id===increments[0].id&&entry.event==='ROLLBACK');
  const released=retryTrace.findIndex(entry=>entry.id===increments[0].id&&entry.event==='RELEASE');
  const acquiredAgain=retryTrace.findIndex(entry=>entry.id===increments[1].id&&entry.event==='ACQUIRE');
  check(()=>assert.ok(rolledBack>=0&&released>rolledBack&&acquiredAgain>released));
  const retryLog=logs.slice(retryLogOffset).find((entry:any)=>entry[1]?.stage==='QUOTA_ATTEMPT') as any[];
  check(()=>assert.equal(retryLog[1].attempt,1));check(()=>assert.equal(retryLog[1].retryScheduled,true));
  check(()=>assert.deepEqual([monitoringQuotaPolicy.maxAttempts,monitoringQuotaPolicy.backoffMinMs,monitoringQuotaPolicy.backoffMaxMs],[2,25,75]));
  // Persistent 55P03 gets two attempts; other SQLSTATEs get exactly one.
  for(const code of ['55P03','57014','40001','42501']){
    counters.set(quotaKey,0);incrementFailures=10;incrementError=code;
    const offset=trace.length,response=await call('rules');
    check(()=>assert.equal(response.status,503));check(()=>assert.equal(counters.get(quotaKey),0));
    check(()=>assert.equal(trace.slice(offset).filter(entry=>entry.event==='INCREMENT').length,code==='55P03'?2:1));
    check(()=>assert.equal(active,0));incrementFailures=0;
  }
  incrementError='55P03';
  // Any COMMIT attempt is terminal for automatic retry, including a lost ACK
  // after the server committed. It may consume one quota but never consume two.
  for(const failure of ['before','after','rollback-tag'] as const){
    counters.set(quotaKey,0);commitFailure=failure;
    const offset=trace.length,response=await call('rules');
    check(()=>assert.equal(response.status,503));
    check(()=>assert.equal(counters.get(quotaKey),failure==='after'?1:0));
    check(()=>assert.equal(trace.slice(offset).filter(entry=>entry.event==='INCREMENT').length,1));
    check(()=>assert.equal(active,0));
  }
  counters.set(quotaKey,0);incrementFailures=1;failRollback=true;
  let offset=trace.length,response=await call('rules');
  check(()=>assert.equal(response.status,503));check(()=>assert.equal(trace.slice(offset).filter(entry=>entry.event==='INCREMENT').length,1));
  check(()=>assert.equal(counters.get(quotaKey),0));
  incrementFailures=1;failRelease=true;offset=trace.length;response=await call('rules');
  check(()=>assert.equal(response.status,503));check(()=>assert.equal(trace.slice(offset).filter(entry=>entry.event==='INCREMENT').length,1));
  check(()=>assert.equal(counters.get(quotaKey),0));
  failAcquire=true;offset=trace.length;response=await call('rules');failAcquire=false;
  check(()=>assert.equal(response.status,503));check(()=>assert.equal(trace.length,offset));
  counters.set(quotaKey,120);offset=trace.length;response=await call('rules');
  check(()=>assert.equal(response.status,429));check(()=>assert.equal(counters.get(quotaKey),121));
  check(()=>assert.equal(trace.slice(offset).filter(entry=>entry.event==='INCREMENT').length,1));
  counters.set(quotaKey,0);
  }
  // Rules completes while overview is still processing, using the same quota key.
  const started=deferred(),finish=deferred();
  holdOverview=async()=>{started.resolve();await finish.promise;};
  const overview=call('overview');await started.promise;
  check(()=>assert.equal(owners.size,0));check(()=>assert.equal(active,1));
  const rules=await call('rules');check(()=>assert.equal(rules.status,200));
  finish.resolve();const overviewResult=await overview;check(()=>assert.equal(overviewResult.status,200));holdOverview=undefined;
  // One connection suffices. No phase holds a connection while acquiring another.
  max=1;
  for(const resource of ['overview','events','alerts','rules']){const response=await call(resource);check(()=>assert.equal(response.status,200));}
  check(()=>assert.ok(peak<=2));
  for(const resource of ['overview','events','alerts','rules']){const response=await call(resource+'?unknown=TEST_ONLY_QUERY_VALUE');check(()=>assert.equal(response.status,400));}
  const duplicate=await call('events?severity=LOW&severity=HIGH');check(()=>assert.equal(duplicate.status,400));
  const filter=await call('events?severity=HIGH&limit=10');check(()=>assert.equal(filter.status,200));
  const before=counters.get('monitoring-read:1')!;
  for(const user of [null,{id:2,role:'Employee',permissions:['activity.view']},{id:3,role:'Guest',permissions:['activity.view']}]){const response=await call('events',user);check(()=>assert.ok([401,403].includes(response.status)));}
  check(()=>assert.equal(counters.get('monitoring-read:1'),before));
  counters.set('monitoring-read:1',119);
  const invalid=await call('events?limit=101');check(()=>assert.equal(invalid.status,400));
  const denied=await call('rules');check(()=>assert.equal(denied.status,429));check(()=>assert.equal(counters.get('monitoring-read:1'),121));
  max=2;counters.set('monitoring-read:1',119);
  const race=await Promise.all([call('rules'),call('events')]);
  check(()=>assert.deepEqual(race.map(response=>response.status).sort(),[200,429]));
  check(()=>assert.equal(counters.get('monitoring-read:1'),121));
  max=1;
  counters.set('monitoring-read:1',0);
  for(const failure of ['INSERT INTO rate_limits','GROUP BY GROUPING SETS']){
    const prior=counters.get('monitoring-read:1')!,beforeRollback=rollbacks;
    if(failure.startsWith('INSERT'))incrementFailures=2;else injected=failure;
    const response=await call('overview'),body=await response.json();
    check(()=>assert.equal(response.status,503));check(()=>assert.equal(body.code,'MONITORING_UNAVAILABLE'));check(()=>assert.ok(rollbacks>beforeRollback));
    check(()=>assert.equal(counters.get('monitoring-read:1'),prior+(failure.startsWith('INSERT')?0:1)));
    const recovered=await call('rules');check(()=>assert.equal(recovered.status,200));
  }
  injected='TEST_ONLY_FAIL';
  await assert.rejects(()=>transaction(async()=>{try{await requestDatabase().query('TEST_ONLY_FAIL');}catch{}}),(error:any)=>error.code==='25P02');checks++;
  injected='ROLLBACK';
  const beforeBroken=releasedBroken;
  await assert.rejects(()=>transaction(async()=>{throw new Error('TEST_ONLY_ORIGINAL_FAILURE');}),/TEST_ONLY_ORIGINAL_FAILURE/);checks++;
  check(()=>assert.equal(releasedBroken,beforeBroken+1));
  const original=new URL('https://lumina.test/workspace/api/security-monitoring/events?path=workspace/api/security-monitoring/events');
  check(()=>assert.throws(()=>eventQuery(queryInput(original)),AppError));
  check(()=>assert.doesNotThrow(()=>eventQuery(queryInput(new URL(vercelRequest(new Request(original)).url)))));
  const canary='TEST_ONLY_SECRET_QUERY_NAME';await call('events?'+canary+'=TEST_ONLY_SECRET_QUERY_VALUE');
  const routingId=randomUUID(),routingOffset=logs.length;
  withRequestDiagnostics(routingId,()=>vercelRequest(new Request('https://lumina.test/workspace/api/security-monitoring/events?path=workspace/api/security-monitoring/events&q=TEST_ONLY_SECRET_QUERY_VALUE')));
  const routing=(logs[routingOffset] as any[])[1];
  check(()=>assert.equal(routing.requestId,routingId));
  check(()=>assert.deepEqual(routing.queryNamesBefore,['path','q']));
  check(()=>assert.deepEqual(routing.queryNames,['q']));
  check(()=>assert.equal(routing.workspaceBefore,true));
  check(()=>assert.equal(routing.workspaceAfter,true));
  check(()=>assert.equal(diagnosticNames(Array.from({length:100},(_,n)=>canary+n)).length,12));
  const serialized=JSON.stringify(logs);
  for(const secret of [canary,'TEST_ONLY_SECRET_QUERY_VALUE','TEST_ONLY_SECRET_SQL_MESSAGE'])check(()=>assert.ok(!serialized.includes(secret)));
  for(const expected of ['55P03','57014','unrecognized_keys'])check(()=>assert.ok(serialized.includes(expected)));
  // Correlation works with capture disabled and ignores inbound request IDs.
  const {createDispatcher}=await import('../backend/src/app');
  const dispatcher=createDispatcher({handler:async(req)=>{
    try{await handleSecurityMonitoring(req,admin,['security-monitoring','rules']);return new Response('{}');}
    catch(error){if(error instanceof AppError)return new Response('{}',{status:error.status});throw error;}
  }});
  const offset=logs.length;
  const response=await dispatcher(new Request('https://lumina.test/api/security-monitoring/rules?unknown=value',{headers:{'X-Request-ID':canary}}),'127.0.0.1');
  const correlated=logs.slice(offset).filter((entry:any)=>entry[0]==='Monitoring runtime diagnostic');
  check(()=>assert.equal(response.status,400));
  check(()=>assert.ok(correlated.length>0));
  for(const entry of correlated as any[])check(()=>assert.equal(entry[1].requestId,response.headers.get('X-Request-ID')));
  check(()=>assert.notEqual(response.headers.get('X-Request-ID'),canary));
  const capOffset=logs.length;
  withRequestDiagnostics(randomUUID(),()=>{for(let i=0;i<20;i++)eventQuerySafe();});
  function eventQuerySafe(){try{eventQuery({unknown:'value'});}catch{}}
  check(()=>assert.equal(logs.length-capOffset,8));
  // Timings remain available after the error-log cap, have fixed field names,
  // and contain bounded numeric durations/counts without caller-supplied text.
  const timingOffset=logs.length,timingId=randomUUID();
  await withRequestDiagnostics(timingId,async()=>{
    diagnosticResource('rules');
    for(let i=0;i<20;i++)eventQuerySafe();
    await measureRequestPhase('APPLICATION_AUTHORIZATION',()=>delay(8));
    await measureRequestPhase(canary as any,()=>delay(1));
    await assert.rejects(()=>measureRequestPhase('ACTION_TRANSACTION',async()=>{throw new Error(canary);}));checks++;
    reportRequestTimings(Number.NaN);reportRequestTimings(200);
  });
  const timingLogs=logs.slice(timingOffset),summaries=timingLogs.filter(entry=>entry[0]==='Monitoring phase timings');
  check(()=>assert.equal(timingLogs.length,9));check(()=>assert.equal(summaries.length,1));
  const summary=(summaries[0] as any[])[1];
  check(()=>assert.equal(summary.requestId,timingId));check(()=>assert.equal(summary.status,500));
  check(()=>assert.equal(summary.timings.APPLICATION_AUTHORIZATION.count,1));check(()=>assert.equal(summary.timings.ACTION_TRANSACTION.count,1));
  check(()=>assert.ok(summary.timings.APPLICATION_AUTHORIZATION.durationMs>=1));
  for(const timing of Object.values(summary.timings) as any[]){
    check(()=>assert.ok(Number.isFinite(timing.durationMs)&&timing.durationMs>=0&&timing.durationMs<=60000));
    check(()=>assert.ok(Number.isInteger(timing.count)&&timing.count>=0&&timing.count<=100));
  }
  check(()=>assert.ok(Number.isFinite(summary.totalMs)&&summary.totalMs>=0&&summary.totalMs<=60000));
  check(()=>assert.equal(Object.keys(summary.timings).length,6));
  check(()=>assert.ok(!JSON.stringify(logs).includes(canary)));
  acquireDelayMs=12;
  const measuredOffset=logs.length;
  const measured=await dispatcher(new Request('https://lumina.test/api/security-monitoring/rules'),'127.0.0.1');
  acquireDelayMs=0;check(()=>assert.equal(measured.status,200));
  const measuredSummary=(logs.slice(measuredOffset).find(entry=>entry[0]==='Monitoring phase timings') as any[])[1];
  check(()=>assert.equal(measuredSummary.timings.DATABASE_ACQUIRE.count,2));
  check(()=>assert.ok(measuredSummary.timings.DATABASE_ACQUIRE.durationMs>=20));
  check(()=>assert.equal(measuredSummary.timings.ZERO_TRUST.count,1));
  check(()=>assert.equal(measuredSummary.timings.QUOTA_TRANSACTION.count,1));
  check(()=>assert.equal(measuredSummary.timings.ACTION_TRANSACTION.count,1));
  const retriedTimingOffset=logs.length,priorQuota=counters.get('monitoring-read:1')!;
  incrementFailures=1;
  const retriedMeasured=await dispatcher(new Request('https://lumina.test/api/security-monitoring/rules'),'127.0.0.1');
  check(()=>assert.equal(retriedMeasured.status,200));check(()=>assert.equal(counters.get('monitoring-read:1'),priorQuota+1));
  const retriedSummary=(logs.slice(retriedTimingOffset).find(entry=>entry[0]==='Monitoring phase timings') as any[])[1];
  check(()=>assert.equal(retriedSummary.timings.QUOTA_TRANSACTION.count,2));
  check(()=>assert.equal(retriedSummary.timings.QUOTA_BACKOFF.count,1));
  check(()=>assert.equal(retriedSummary.timings.ACTION_TRANSACTION.count,1));
  check(()=>assert.equal(active,0));
  console.log(JSON.stringify({suite:'Monitoring runtime regressions',checks,passed:true,scope:'Database-free deterministic lock model; not native PostgreSQL contention proof'}));
}finally{console.warn=warn;console.info=info;await pool.end();}
