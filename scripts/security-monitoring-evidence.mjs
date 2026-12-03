// Runs only explicitly selected offline/loopback test entry points. Never loads .env.
import { spawn } from 'node:child_process';
import { mkdir, writeFile, readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const destination='docs/security-monitoring/evidence/2026-12-02';
const checks=[
  ['build',['node_modules/typescript/bin/tsc','--noEmit']],
  ['vite-build',['node_modules/vite/bin/vite.js','build','--config','frontend/vite.config.ts']],
  ['monitoring-unit',['--import','tsx','tests/security-monitoring-unit.ts']],
  ['monitoring-ui',['--import','tsx','tests/security-monitoring-ui.tsx']],
  ['monitoring-integration',['--import','tsx','tests/embedded.ts','security-monitoring']],
  ['monitoring-migration',['--import','tsx','tests/security-monitoring-migration.ts']],
  ['monitoring-verification',['--import','tsx','tests/embedded.ts','security-monitoring-verification']],
  ...['access','policy','gate','jwks','routing','security','client','ui','worker'].map(name=>['zero-trust-'+name,['--import','tsx','tests/zero-trust-'+name+(name==='ui'?'.tsx':'.ts')]]),
  ['regression-db',['--import','tsx','tests/embedded.ts']],
  ...['navigation','shopping','storefront','accounts-ui'].map(name=>[name,['--import','tsx','tests/'+name+'.tsx']]),
  ['request-url',['--import','tsx','tests/request-url.ts']],
  ['monitoring-browser',['--import','tsx','tests/embedded.ts','security-monitoring-browser']],
  ['monitoring-performance',['--import','tsx','tests/embedded.ts','security-monitoring-performance']],
];
const selection=process.argv.slice(2);
if(selection.some(name=>!checks.some(([id])=>id===name)))throw new Error('Unknown offline check');
await mkdir(destination,{recursive:true});
const manifest={scope:'TEST ONLY: fresh PGlite or fake clients, loopback HTTP/CDP only; no live database',date:'2026-12-02',timeZone:'Asia/Saigon',node:process.version,checks:[]};
if(selection.length){try{const previous=JSON.parse(await readFile(destination+'/manifest.json','utf8'));manifest.checks=previous.checks;}catch(error){if(error.code!=='ENOENT')throw error;}}
for(const [id,args] of checks.filter(([id])=>!selection.length||selection.includes(id))){
  const started=Date.now();let output='';
  const result=await new Promise(resolve=>{
    const child=spawn(process.execPath,args,{env:{...process.env,TSX_DISABLE_CACHE:'1'},windowsHide:true,stdio:['ignore','pipe','pipe']});
    child.stdout.on('data',value=>output+=value);child.stderr.on('data',value=>output+=value);
    const timeout=setTimeout(()=>{child.kill();},180000);
    child.on('error',error=>{output+='\nRunner failed: '+error.name;clearTimeout(timeout);resolve({exitCode:1,signal:null});});
    child.on('exit',(code,signal)=>{clearTimeout(timeout);resolve({exitCode:code??1,signal});});
  });
  // Tests use fake data only. Still redact token-shaped strings and unexpected credential URLs.
  const safe=output.replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g,'[REDACTED_TEST_JWT]').replace(/postgres(?:ql)?:\/\/[^\s'"<>]+/g,'[REDACTED_DATABASE_URL]');
  await writeFile(destination+'/'+id+'.txt',safe,'utf8');
  const entry={id,...result,status:result.exitCode===0?'PASS':'FAIL',durationMs:Date.now()-started,sha256:createHash('sha256').update(safe).digest('hex')};
  const existing=manifest.checks.findIndex(check=>check.id===id);
  if(existing>=0)manifest.checks[existing]=entry;else manifest.checks.push(entry);
  console.log(JSON.stringify(entry));
  await writeFile(destination+'/manifest.json',JSON.stringify(manifest,null,2)+'\n');
}
const files=['database/migrations/005_security_monitoring.sql','shared/securityMonitoring.ts','backend/src/services/securityAlertService.ts','backend/src/services/securityMonitoringService.ts','backend/src/controllers/securityMonitoringController.ts','backend/src/models/database.ts','tests/security-monitoring-unit.ts','tests/security-monitoring-ui.tsx','tests/security-monitoring-migration.ts','tests/security-monitoring-verification.ts','tests/security-monitoring-browser.ts','tests/security-monitoring-performance.ts','scripts/security-monitoring-evidence.mjs'];
await writeFile(destination+'/source-sha256.json',JSON.stringify(await Promise.all(files.map(async file=>({file,sha256:createHash('sha256').update(await readFile(file)).digest('hex')}))),null,2)+'\n');
manifest.screenshots=await Promise.all((await readdir(destination)).filter(name=>name.endsWith('.png')).map(async file=>({file,sha256:createHash('sha256').update(await readFile(destination+'/'+file)).digest('hex')})));
await writeFile(destination+'/manifest.json',JSON.stringify(manifest,null,2)+'\n');
if(manifest.checks.some(check=>check.exitCode!==0))process.exitCode=1;
