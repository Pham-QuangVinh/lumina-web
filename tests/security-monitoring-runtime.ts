// Database-free deterministic lock model, not native PostgreSQL contention proof.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
process.env.DOTENV_CONFIG_PATH='.lumina-runtime-no-env-'+process.pid;
assert.equal(existsSync(process.env.DOTENV_CONFIG_PATH),false);
Object.assign(process.env,{DATABASE_URL:'postgresql://offline:offline@127.0.0.1:1/offline',NODE_ENV:'test',DATABASE_SSL:'false',APP_ORIGIN:'https://lumina.test',ZERO_TRUST_ENABLED:'false',SECURITY_MONITORING_ENABLED:'true',SECURITY_MONITORING_CAPTURE_ENABLED:'false',VERCEL_ENV:'',WORKER_ORIGIN:'',WORKER_PROXY_SECRET:'',DATABASE_CA_FILE:'',DATABASE_CA_PEM:''});
const {pool,transaction,requestTransaction,requestDatabase}=await import('../backend/src/models/database');
const {handleSecurityMonitoring}=await import('../backend/src/controllers/securityMonitoringController');
const {throttle,AppError}=await import('../backend/src/middleware/security');
const {vercelRequest}=await import('../backend/src/config/vercelRequest');
const {eventQuery,queryInput}=await import('../backend/src/services/securityMonitoringService');
const {withRequestDiagnostics,diagnosticNames}=await import('../backend/src/config/requestDiagnostics');
const admin={id:1,role:'Admin',csrf:'test-only'};
const counters=new Map<string,number>(),owners=new Map<string,any>();
const waiters=new Map<string,Set<()=>void>>();
let active=0,peak=0,max=2,rollbacks=0,injected='',releasedBroken=0;
let holdOverview:(()=>Promise<void>)|undefined;
const deferred=()=>{let resolve!:()=>void;const promise=new Promise<void>(done=>{resolve=done;});return {promise,resolve};};
let checks=0;
const check=(fn:()=>void)=>{fn();checks++;};
const logs:unknown[][]=[],warn=console.warn;
console.warn=(...args)=>{logs.push(args);};
function fakeClient(){
  const pending=new Map<string,number>();let aborted=false;
  const unlock=()=>{for(const [key,owner] of owners)if(owner===client){owners.delete(key);for(const wake of waiters.get(key)||[])wake();}pending.clear();};
  const client={
    release(error?:unknown){active--;if(error)releasedBroken++;},
    async query(sql:string,args:any[]=[]):Promise<any>{
      if(injected==='ROLLBACK'&&sql==='ROLLBACK'){injected='';throw new Error('TEST_ONLY_ROLLBACK_FAILURE');}
      if(sql==='BEGIN'){aborted=false;return {command:'BEGIN',rows:[]};}
      if(sql==='ROLLBACK'){rollbacks++;aborted=false;unlock();return {command:'ROLLBACK',rows:[]};}
      if(sql==='COMMIT'){
        const command=aborted?'ROLLBACK':'COMMIT';
        if(!aborted)for(const [key,count] of pending)counters.set(key,count);
        unlock();return {command,rows:[]};
      }
      if(injected&&sql.includes(injected)){const code=injected.startsWith('INSERT')?'55P03':'57014';injected='';aborted=true;throw Object.assign(new Error('TEST_ONLY_SECRET_SQL_MESSAGE'),{code});}
      if(aborted)throw Object.assign(new Error('aborted'),{code:'25P02'});
      if(sql.startsWith('INSERT INTO rate_limits')){
        const key=args[0];
        while(owners.has(key)&&owners.get(key)!==client){
          try{await new Promise<void>((resolve,reject)=>{
            const waiting=waiters.get(key)||new Set<()=>void>();waiters.set(key,waiting);
            const wake=()=>{clearTimeout(timer);waiting.delete(wake);resolve();};
            const timer=setTimeout(()=>{waiting.delete(wake);reject(Object.assign(new Error('TEST_ONLY_LOCK_TIMEOUT'),{code:'55P03'}));},100);
            waiting.add(wake);
          });}catch(error){aborted=true;throw error;}
        }
        owners.set(key,client);pending.set(key,(counters.get(key)||0)+1);
      }
      if(sql.startsWith('SELECT count FROM rate_limits'))return {rows:[{count:pending.get(args[0])??counters.get(args[0])}],rowCount:1};
      if(sql.includes('GROUP BY GROUPING SETS')){await holdOverview?.();return {rows:[{document:{group:7,count:0,authenticationFailures:0,authorizationDenied:0}}]};}
      if(sql.includes('high_critical'))return {rows:[{open:0,high_critical:0}]};
      if(sql.includes("jsonb_build_object('last'"))return {rows:[{document:{last:null}}]};
      return {rows:[],rowCount:0};
    }
  };return client;
}
(pool as any).connect=async()=>{if(active>=max)throw new Error('TEST_ONLY_EXTRA_CONNECTION_ACQUISITION');active++;peak=Math.max(peak,active);return fakeClient();};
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
    const prior=counters.get('monitoring-read:1')!,beforeRollback=rollbacks;injected=failure;
    const response=await call('overview'),body=await response.json();
    check(()=>assert.equal(response.status,503));check(()=>assert.equal(body.code,'MONITORING_UNAVAILABLE'));check(()=>assert.ok(rollbacks>beforeRollback));
    check(()=>assert.equal(counters.get('monitoring-read:1'),prior+(failure.startsWith('INSERT')?0:1)));
    const recovered=await call('rules');check(()=>assert.equal(recovered.status,200));
  }
  injected='TEST_ONLY_FAIL';
  await assert.rejects(()=>transaction(async()=>{try{await requestDatabase().query('TEST_ONLY_FAIL');}catch{}}),(error:any)=>error.code==='25P02');checks++;
  injected='ROLLBACK';
  await assert.rejects(()=>transaction(async()=>{throw new Error('TEST_ONLY_ORIGINAL_FAILURE');}),/TEST_ONLY_ORIGINAL_FAILURE/);checks++;
  check(()=>assert.equal(releasedBroken,1));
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
  check(()=>assert.equal(active,0));
  console.log(JSON.stringify({suite:'Monitoring runtime regressions',checks,passed:true,scope:'Database-free deterministic lock model; not native PostgreSQL contention proof'}));
}finally{console.warn=warn;await pool.end();}
