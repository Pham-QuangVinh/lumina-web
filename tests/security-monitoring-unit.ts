// TEST ONLY: isolated environment, no .env, no database, no Cloudflare/Vercel traffic.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
process.env.DOTENV_CONFIG_PATH='.lumina-monitoring-no-env-'+process.pid;
assert.equal(existsSync(process.env.DOTENV_CONFIG_PATH),false);
Object.assign(process.env,{NODE_ENV:'test',DATABASE_URL:'postgresql://offline:offline@127.0.0.1:1/offline',DATABASE_SSL:'false',APP_ORIGIN:'https://lumina.test',ZERO_TRUST_ENABLED:'false',SUPABASE_URL:'',SUPABASE_STORAGE_KEY:'',WORKER_ORIGIN:'',WORKER_PROXY_SECRET:'',VERCEL_ENV:'',SECURITY_MONITORING_ENABLED:'true',SECURITY_MONITORING_CAPTURE_ENABLED:'true',SECURITY_MONITORING_HMAC_KEY:Buffer.alloc(32,7).toString('base64url')});
const {readMonitoringConfig,securityRules}=await import('../backend/src/config/securityMonitoring');
const observation=await import('../backend/src/middleware/securityObservation');
const {subjectFor}=await import('../backend/src/services/securityAlertService');
const {eventQuery}=await import('../backend/src/services/securityMonitoringService');
const {classifyZeroTrustRequest,requiredApiPermission}=await import('../backend/src/config/zeroTrustPolicy');
const {apiPath}=await import('../backend/src/config/apiPath');
const {vercelRequest}=await import('../backend/src/config/vercelRequest');
const {entities}=await import('../shared/entities');
const {pool}=await import('../backend/src/models/database');
const {authorize,AppError,assertRequestAccess,hasPermission}=await import('../backend/src/middleware/security');
let connects=0,checks=0;
pool.connect=(()=>{connects++;throw new Error('Unit suite must not connect to a database');}) as typeof pool.connect;
const check=(fn:()=>void)=>{fn();checks++;};
const canary='TEST_ONLY_JWT_PASSWORD_COOKIE_CANARY';
for(const pathname of ['/api/users','/workspace/api/users'])check(()=>assert.equal(observation.routeTemplate(pathname),'/api/users'));
// Audit every static route family registered by apiPath/apiController, including
// all entity collections that the old Monitoring-only allowlist omitted.
const collections=[...Object.keys(entities),'orders','my-orders'];
const staticRoutes=[...collections,'bootstrap','dashboard','profile','upload','roles','activity','reports','search','shop-policy',
  'inventory','inventory/history','checkout','checkout/address','checkout/quote','store/policy','store/products','zero-trust/verify',
  ...['login','register','forgot','reset','logout','change-password'].map(action=>'auth/'+action),
  ...['overview','events','alerts','rules','export','reconcile'].map(resource=>'security-monitoring/'+resource)];
for(const route of staticRoutes){
  for(const prefix of ['/api/','/workspace/api/']){
    const pathname=prefix+route,canonical='/api/'+route;
    check(()=>assert.ok(apiPath(canonical),'Registered route: '+canonical));
    check(()=>assert.equal(observation.routeTemplate(pathname),canonical));
    check(()=>assert.equal(observation.routeTemplate(pathname+'?token='+canary+'&path=users#'+canary),canonical));
    check(()=>assert.ok(['GET','POST','PUT','DELETE'].some(method=>classifyZeroTrustRequest(method,canonical).iap!=='DENY')));
  }
}
const mediaKey='a'.repeat(64)+'.png',alertId=randomUUID(),eventId='s.'+randomUUID();
const parameterRoutes:[string,string][]=[
  ...collections.map(resource=>[resource+'/2147483647',resource+'/:id'] as [string,string]),
  ['products/1/variants','products/:id/variants'],['notifications/1/read','notifications/:id/read'],
  ['orders/1/items','orders/:id/items'],['my-orders/1/cancel','my-orders/:id/cancel'],
  ['store/products/1','store/products/:id'],['media/'+mediaKey,'media/:key'],['store/media/'+mediaKey,'store/media/:key'],
  ['security-monitoring/events/'+eventId,'security-monitoring/events/:id'],
  ['security-monitoring/events/a.123','security-monitoring/events/:id'],['security-monitoring/alerts/'+alertId,'security-monitoring/alerts/:id']
];
for(const [route,template] of parameterRoutes)for(const prefix of ['/api/','/workspace/api/']){
  const pathname=prefix+route;
  check(()=>assert.equal(observation.routeTemplate(pathname),'/api/'+template));
  check(()=>assert.equal(observation.routeTemplate(pathname+'?token='+canary),'/api/'+template));
  const selector=prefix==='/api/'?route:'workspace/api/'+route;
  for(const rewrittenPath of ['/api/index',pathname]){
    const normalized=vercelRequest(new Request('https://lumina.test'+rewrittenPath+'?path='+selector+'&secret='+canary));
    check(()=>assert.equal(observation.routeTemplate(new URL(normalized.url).pathname),'/api/'+template));
    check(()=>assert.ok(!observation.routeTemplate(new URL(normalized.url).pathname).includes(canary)));
  }
}
const invalidRoutes=['/api/unknown/'+canary,'/api/users/1/items','/api/products/1/cancel','/api/orders/1/variants',
  '/api/users/'+canary,'/api/users/0','/api/users/01','/api/users/2147483648','/api/store/products/2147483648',
  '/api/users/1/extra','/api/roles/1','/api/inventory/1','/api/auth/login/extra','/api/security-monitoring/rules/'+canary,
  '/api//users','/api/Users','/api/users/','/api/%75sers','/api/users%2f1','/api/users/../roles','/api/users\\1',
  '/api/users-other','/api-other/users','/workspace-other/api/users','/workspace/api-other/users','/workspace/apiusers',
  '/workspace/api//users','/workspace/api/unknown','/workspace/workspace/api/users','https://evil.example/api/users'];
for(const pathname of invalidRoutes)check(()=>assert.equal(observation.routeTemplate(pathname),'/api/:unmatched'));
// Metadata classification cannot grant permissions or change existing policy.
for(const [method,route] of [['GET','users'],['POST','products'],['GET','users/1/items'],['DELETE','roles']] as const){
  const policy=classifyZeroTrustRequest(method,'/api/'+route),permission=requiredApiPermission(method,'/api/'+route);
  observation.routeTemplate('/workspace/api/'+route);
  check(()=>assert.deepEqual(classifyZeroTrustRequest(method,'/api/'+route),policy));
  check(()=>assert.equal(requiredApiPermission(method,'/api/'+route),permission));
}
check(()=>assert.equal(readMonitoringConfig().capture,true));
check(()=>assert.equal(readMonitoringConfig({SECURITY_MONITORING_ENABLED:'true',SECURITY_MONITORING_CAPTURE_ENABLED:'true'}).collectionStatus,'CONFIG_ERROR'));
check(()=>assert.equal(readMonitoringConfig({}).capture,false));
check(()=>assert.deepEqual(observation.sanitizeSecurityMetadata({password:canary,token:canary,headers:{cookie:canary},body:{authorization:canary},requiredPermission:canary,stage:'RBAC',targetUserId:2,addedPermissions:['inventory.edit','inventory.edit']}),{stage:'RBAC',targetUserId:2,addedPermissions:['inventory.edit']}));
check(()=>assert.deepEqual(observation.sanitizeSecurityMetadata({oldRole:'Admin\r\n'+canary,oldStatus:'Invalid',addedPermissions:['secret.password'],stage:'<script>'}),{}));
for(const [url,expected] of [['/workspace/api/users/17','/api/users/:id'],['/api/media/'+canary,'/api/:unmatched'],['/api/security-monitoring/events/s.'+randomUUID(),'/api/security-monitoring/events/:id'],['/api/unknown/'+canary,'/api/:unmatched']])check(()=>assert.equal(observation.routeTemplate(url),expected));
const req=new Request('https://lumina.test/workspace/api/users/17?token='+canary,{headers:{Cookie:canary,Authorization:canary}});
const result=await observation.observeRequest(async()=>{
  observation.bindObservation(req,randomUUID(),'203.0.113.7');
  observation.observeActor({id:2,role:'Employee',email:canary,csrf:canary});
  observation.recordSecurityFact('AUTHORIZATION_DENIED','PERMISSION_DENIED',{requiredPermission:'user.manage',stage:'RBAC',password:canary});
  observation.recordSecurityFact('ACCESS_JWT_INVALID','JWT_INVALID',{headers:canary});
  observation.finalizeObservation(403);
  const context=observation.auditContext('LOGIN_FAILED',17);
  check(()=>assert.equal(context.actorUserId,null));check(()=>assert.equal(context.targetUserId,17));
  check(()=>assert.equal(observation.auditContext('CHANGE_ROLE',2,{targetUserId:17,oldRole:'Admin',newRole:'Admin'}),null));
  check(()=>assert.equal(observation.auditContext('CHANGE_ROLE',2,{targetUserId:17,oldRole:'Employee',newRole:'Admin'}).eventType,'ROLE_CHANGED'));
  return 'unchanged';
});
check(()=>assert.equal(result.result,'unchanged'));
check(()=>assert.equal(result.observation.facts.length,1));
check(()=>assert.equal(JSON.stringify(result.observation).includes(canary),false));
check(()=>assert.equal(JSON.stringify(result.observation).includes('203.0.113.7'),false));
check(()=>assert.match(result.observation.clientKey,/^[a-f0-9]{64}$/));
const parallel=await Promise.all([1,2].map(id=>observation.observeRequest(async()=>{observation.bindObservation(new Request('https://lumina.test/api/profile'),randomUUID(),'127.0.0.1');observation.observeActor({id,role:'Admin'});await Promise.resolve();return observation.currentObservation().actorUserId;})));
check(()=>assert.deepEqual(parallel.map(value=>value.result),[1,2]));
const event:any={eventKey:'a.1',eventType:'LOGIN_FAILED',contextQuality:'CAPTURED',targetUserId:17,actorUserId:null,metadata:{},clientKey:'a'.repeat(64),clientKeyVersion:'v1'};
check(()=>assert.equal(subjectFor(securityRules[0],event)?.key,'target:17'));
check(()=>assert.equal(subjectFor(securityRules[1],event),null));
check(()=>assert.equal(subjectFor(securityRules[1],{...event,targetUserId:null})?.kind,'CLIENT'));
check(()=>assert.equal(subjectFor(securityRules[0],{...event,contextQuality:'LEGACY'}),null));
check(()=>assert.equal(subjectFor(securityRules[4],{...event,eventType:'PERMISSION_CHANGED',metadata:{targetRoleId:2,addedPermissions:['inventory.edit']}})?.key,'role:2'));
check(()=>assert.equal(subjectFor(securityRules[4],{...event,eventType:'PERMISSION_CHANGED',metadata:{targetRoleId:2,addedPermissions:[]}}),null));
for(const [method,path,permission] of [['GET','overview','activity.view'],['GET','events/a.1','activity.view'],['GET','alerts/'+randomUUID(),'activity.view'],['POST','export','activity.view'],['POST','reconcile','role.manage'],['PUT','alerts/'+randomUUID(),'role.manage']]){
  check(()=>assert.ok(apiPath('/api/security-monitoring/'+path)));
  check(()=>assert.equal(classifyZeroTrustRequest(method,'/api/security-monitoring/'+path).iap,'REQUIRED'));
  check(()=>assert.equal(requiredApiPermission(method,'/api/security-monitoring/'+path),permission));
}
for(const [method,path] of [['POST','events'],['DELETE','alerts/'+randomUUID()],['PUT','rules'],['GET','unknown']])check(()=>assert.equal(classifyZeroTrustRequest(method,'/api/security-monitoring/'+path).iap,'DENY'));
for(const role of ['Employee','Guest']){
  const user={id:2,role,email:'test@example.invalid',permissions:['activity.view','role.manage']};
  for(const permission of ['activity.view','role.manage'])check(()=>assert.throws(()=>authorize(user,permission),error=>error instanceof AppError&&error.status===403));
  check(()=>assert.equal(hasPermission(user,'activity.view'),false));
}
check(()=>assert.doesNotThrow(()=>authorize({role:'Admin'},'activity.view')));
check(()=>assert.equal(eventQuery({}).limit,25));
for(const input of [{limit:'101'},{from:'2026-01-01T00:00:00Z',to:'2026-03-01T00:00:00Z'},{cursor:'invalid'},{requestId:'bad'},{q:'<script>'+canary},{unknown:canary}])check(()=>assert.throws(()=>eventQuery(input),AppError));
check(()=>assert.equal(connects,0));
// Fake pool clients verify retry, rollback, late acquisition release and failure containment.
const {flushObservation}=await import('../backend/src/services/securityEventService');
const {scheduleObservation,drainMonitoring}=await import('../backend/src/services/securityMonitoringLifecycle');
const {telemetryTransaction}=await import('../backend/src/models/securityMonitoringModel');
let attempts=0,releases=0,rollbacks=0;
const identifiers:string[]=[];
const fake={release:()=>{releases++;},query:async(sql:string,args?:any[])=>{
  if(sql==='ROLLBACK')rollbacks++;
  if(sql.startsWith('INSERT INTO security_events')){identifiers.push(args![0]);if(attempts++===0)throw Object.assign(new Error('TEST_ONLY_TRANSIENT'),{code:'40001'});}
  return {rows:[],rowCount:0,command:sql==='COMMIT'?'COMMIT':sql==='ROLLBACK'?'ROLLBACK':undefined};
}};
(pool as any).connect=async()=>fake;
await flushObservation(result.observation!);
check(()=>assert.equal(attempts,2));
check(()=>assert.equal(identifiers[0],identifiers[1]));
check(()=>assert.equal(rollbacks,1));
check(()=>assert.equal(releases,3));
(pool as any).connect=async()=>{throw new Error('TEST_ONLY_POOL_FAILURE');};
const originalWarn=console.warn;console.warn=()=>{};
try{await scheduleObservation(result.observation!);await drainMonitoring();check(()=>assert.equal(result.result,'unchanged'));}finally{console.warn=originalWarn;}
const beforeRelease=releases;
(pool as any).connect=()=>new Promise(resolve=>setTimeout(()=>resolve(fake),260));
await assert.rejects(()=>telemetryTransaction(Date.now()+1100,async()=>{}),/ACQUIRE_TIMEOUT/);checks++;
await new Promise(resolve=>setTimeout(resolve,200));
check(()=>assert.equal(releases,beforeRelease+1));
await pool.end();
console.log(JSON.stringify({suite:'Security Monitoring unit',checks,scope:'TEST ONLY, no DB or cloud',passed:true}));
