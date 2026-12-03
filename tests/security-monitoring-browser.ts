// TEST ONLY native headless browser + real local HTTP adapter + disposable PGlite.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const endpoint=new URL(process.env.TEST_DATABASE_URL||'http://invalid');
if(endpoint.hostname!=='127.0.0.1'||endpoint.pathname!=='/lumina_test'||process.env.DATABASE_URL!==process.env.TEST_DATABASE_URL)throw new Error('Fresh embedded loopback database required');
Object.assign(process.env,{APP_ORIGIN:'http://127.0.0.1:3000',NODE_ENV:'test',INIT_ADMIN_EMAIL:'admin@browser.test',INIT_ADMIN_PASSWORD:'TestOnly!BrowserPassword123',ZERO_TRUST_ENABLED:'false',SECURITY_MONITORING_ENABLED:'true',SECURITY_MONITORING_CAPTURE_ENABLED:'true',SECURITY_MONITORING_HMAC_KEY:Buffer.alloc(32,23).toString('base64url')});
const executable=process.env.TEST_BROWSER_PATH||['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/chromium','/usr/bin/google-chrome'].find(existsSync);
if(!executable)throw new Error('Browser unavailable: mark native browser checks BLOCKED, not PASS');
const {migrate}=await import('../backend/src/models/migrate');
const {initialize}=await import('../backend/src/services/initializeService');
const {pool,run,one}=await import('../backend/src/models/database');
const {hashPassword}=await import('../backend/src/middleware/security');
const {createAppServer}=await import('../backend/src/server');
const {drainMonitoring}=await import('../backend/src/services/securityMonitoringLifecycle');
const profile=await mkdtemp(path.join(tmpdir(),'lumina-stage4-browser-'));
const evidence=process.env.TEST_MONITORING_EVIDENCE_DIR||'docs/security-monitoring/evidence/2026-12-02';await mkdir(evidence,{recursive:true});
let browser:ReturnType<typeof spawn>|undefined,ws:WebSocket|undefined;
const server=createAppServer();let checks=0;
const eq=(a:unknown,b:unknown,message?:string)=>{assert.deepEqual(a,b,message);checks++;};
const ok=(value:unknown,message?:string)=>{assert.ok(value,message);checks++;};
const sleep=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
let sequence=0;const pending=new Map<number,{resolve:(value:any)=>void;reject:(reason:any)=>void;timer:ReturnType<typeof setTimeout>}>();
function command(method:string,params:any={}){const id=++sequence;return new Promise<any>((resolve,reject)=>{const timer=setTimeout(()=>{pending.delete(id);reject(new Error('CDP timeout '+method));},10000);pending.set(id,{resolve,reject,timer});ws!.send(JSON.stringify({id,method,params}));});}
async function evaluate(expression:string){const result=await command('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(result.exceptionDetails)throw new Error('Browser expression failed: '+result.exceptionDetails.text);return result.result.value;}
async function waitFor(expression:string){for(let n=0;n<100;n++){if(await evaluate(expression))return;await sleep(100);}console.error(JSON.stringify({testOnlyBrowserFailure:await evaluate('document.body.innerText.slice(0,1800)'),errors}));throw new Error('Browser condition timeout: '+expression);}
const button=(text:string)=>`[...document.querySelectorAll('button')].find(b=>b.textContent===${JSON.stringify(text)})`;
async function click(text:string){
  const point=await evaluate(`(()=>{const target=${button(text)};target.scrollIntoView({block:'center'});const r=target.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  await command('Input.dispatchMouseEvent',{type:'mousePressed',...point,button:'left',clickCount:1});
  await command('Input.dispatchMouseEvent',{type:'mouseReleased',...point,button:'left',clickCount:1});
}
async function screenshot(name:string){
  await evaluate(`(()=>{let label=document.getElementById('stage4-evidence-label');if(!label){label=document.createElement('div');label.id='stage4-evidence-label';document.body.append(label);}label.textContent='TEST ONLY | LOCAL PGlite | Stage 4';label.style.cssText='position:fixed;top:0;left:0;right:0;z-index:2147483647;pointer-events:none;padding:4px;background:#fff0aa;text-align:center;font:12px sans-serif';})()`);
  const result=await command('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});await writeFile(evidence+'/'+name+'.png',Buffer.from(result.data,'base64'));
}
const errors:string[]=[];let origin='';
try{
  await migrate();await initialize();
  for(const [name,role] of [['employee',2],['guest',3]] as const){const user=await run("INSERT INTO users(name,username,email,password_hash,status) VALUES(?,?,?,?,'Active')",'TEST ONLY '+name,name,name+'@browser.test',await hashPassword('TestOnly!BrowserPassword123'));await run('INSERT INTO user_roles(user_id,role_id) VALUES(?,?)',user.meta.last_row_id,role);}
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));origin='http://127.0.0.1:'+(server.address() as any).port;
  browser=spawn(executable,['--headless=new','--no-first-run','--no-default-browser-check','--disable-background-networking','--disable-component-update','--disable-sync','--disable-extensions','--disable-default-apps','--metrics-recording-only','--remote-debugging-port=0','--remote-debugging-address=127.0.0.1','--user-data-dir='+profile,'about:blank'],{windowsHide:true,stdio:'ignore'});
  browser.on('error',()=>{});
  let debuggingPort='';
  for(let n=0;n<100;n++){try{debuggingPort=(await readFile(path.join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0];break;}catch{await sleep(100);}}
  if(!debuggingPort)throw new Error('Local headless browser did not start');
  const targets=await (await fetch('http://127.0.0.1:'+debuggingPort+'/json/list')).json();
  ws=new WebSocket(targets.find((target:any)=>target.type==='page').webSocketDebuggerUrl);
  await new Promise<void>((resolve,reject)=>{ws!.addEventListener('open',()=>resolve(),{once:true});ws!.addEventListener('error',()=>reject(new Error('CDP connect failed')),{once:true});});
  ws.addEventListener('message',message=>{
    const data=JSON.parse(String(message.data));
    if(data.id){const task=pending.get(data.id);if(task){clearTimeout(task.timer);pending.delete(data.id);data.error?task.reject(new Error(data.error.message)):task.resolve(data.result);}return;}
    if(data.method==='Runtime.exceptionThrown')errors.push(data.params.exceptionDetails.text);
    if(data.method==='Fetch.requestPaused'){
      const url=new URL(data.params.request.url);
      void command(url.origin===origin?'Fetch.continueRequest':'Fetch.failRequest',{requestId:data.params.requestId,...(url.origin===origin?{}:{errorReason:'BlockedByClient'})}).catch(()=>{});
    }
  });
  await command('Page.enable');await command('Runtime.enable');await command('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Request'}]});
  await command('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
  await command('Page.navigate',{url:origin});await waitFor('document.readyState==="complete"');
  async function browserLogin(name:string){
    const status=await evaluate(`(async()=>{const r=await fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({login:${JSON.stringify(name)},password:'TestOnly!BrowserPassword123'})});return r.status;})()`);eq(status,200);
    // A new document is required after this fixture login so App reruns its bootstrap.
    await drainMonitoring();await command('Page.navigate',{url:origin+'/?stage4='+name+'#security-monitoring'});await waitFor(name==='guest'?'!!document.querySelector(".storefront")':'!!document.querySelector(".app-shell") && !document.querySelector(".loading-state")');
    await evaluate(`document.body.insertAdjacentHTML('afterbegin','<div style="position:fixed;top:0;left:0;right:0;z-index:99999;pointer-events:none;padding:3px;background:#fff0aa;text-align:center;font:12px sans-serif">TEST ONLY · database PostgreSQL WASM cục bộ · Giai đoạn 4</div>')`);
  }
  await browserLogin('admin');await waitFor('!!document.querySelector(".security-monitoring .metrics")');
  ok(await evaluate('!![...document.querySelectorAll(".sidebar-nav button")].find(b=>b.title==="Security Monitoring")'),'Admin menu');
  eq(await evaluate('document.documentElement.scrollWidth<=innerWidth'),true,'Desktop no page overflow');
  // The TEST ONLY ribbon exists in this browser DOM only, never in product source.
  await screenshot('browser-desktop-overview');
  await click('Security Events');await waitFor('!!document.querySelector(".security-monitoring>section.panel tbody tr")');await click('Chi tiết');await waitFor('!!document.querySelector("[role=dialog] .detail-grid")');
  eq(await evaluate('document.querySelector("[role=dialog]").contains(document.activeElement)'),true,'Modal owns focus');
  await command('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await command('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
  eq(await evaluate('document.querySelector("[role=dialog]").contains(document.activeElement)'),true,'Keyboard stays in modal');
  await command('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await command('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await waitFor('!document.querySelector("[role=dialog]")');
  ok(await evaluate('document.activeElement?.textContent==="Chi tiết"'),'Escape returns focus');
  const filterCount=await evaluate('document.querySelectorAll(".security-filters select").length');ok(filterCount>=4);
  await command('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});await sleep(150);
  eq(await evaluate('document.documentElement.scrollWidth<=innerWidth'),true,'Mobile no page overflow');
  ok(await evaluate('[...document.querySelectorAll(".security-filter-grid input,.security-filter-grid select")].every(e=>e.getBoundingClientRect().right<=innerWidth)'),'Mobile filters fit');
  await screenshot('browser-mobile-events');
  // Source remains real local HTTP. A browser-side fetch override tests the UI's error state only.
  await evaluate(`window.__testFetch=window.fetch;window.fetch=(url,init)=>String(url).includes('/security-monitoring/events')?Promise.resolve(new Response(JSON.stringify({error:'TEST_ONLY_QUERY_FAILURE'}),{status:503,headers:{'Content-Type':'application/json'}})):window.__testFetch(url,init)`);
  await click('Làm mới');await waitFor('document.body.textContent.includes("TEST_ONLY_QUERY_FAILURE")');ok(await evaluate('!document.querySelector(".security-monitoring>section.panel tbody")'),'No fake zero rows on error');
  await screenshot('browser-mobile-error');await evaluate('window.fetch=window.__testFetch');
  // Deep links remain guarded even if the client navigates directly.
  for(const role of ['employee','guest']){
    await command('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
    await browserLogin(role);
    ok(await evaluate('![...document.querySelectorAll(".sidebar-nav button")].some(b=>b.title==="Security Monitoring")'),'Non-admin menu absent');
    eq(await evaluate('(async()=>{const r=await fetch("/api/security-monitoring/events");return r.status})()'),403,'Non-admin backend denies');
    if(role==='employee')for(let n=0;n<5;n++){eq(await evaluate('(async()=>{const r=await fetch("/api/users");return r.status})()'),403);await drainMonitoring();}
  }
  await browserLogin('admin');await waitFor('!!document.querySelector(".security-monitoring .metrics")');
  await click('Security Alerts');await waitFor('!!document.querySelector(".security-monitoring>section.panel tbody tr")');await click('Chi tiết');await waitFor('!!document.querySelector(".security-transition")');
  await evaluate(`(()=>{const field=document.querySelector('.security-transition select');field.value='ACKNOWLEDGED';field.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await waitFor('!document.querySelectorAll(".security-transition select")[1].disabled');
  await evaluate(`(()=>{const field=document.querySelectorAll('.security-transition select')[1];field.value='ACK_ACCEPTED';field.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await waitFor(`!${button('Xác nhận cập nhật')}.disabled`);await click('Xác nhận cập nhật');await waitFor('document.querySelector("[role=dialog] .badge")?.textContent==="ACKNOWLEDGED"');
  ok((await one("SELECT count(*) n FROM security_alert_history WHERE to_status='ACKNOWLEDGED'")).n>=1,'Native status change writes history');
  await command('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});await sleep(100);
  ok(await evaluate('document.querySelector("[role=dialog]").getBoundingClientRect().right<=innerWidth'),'Mobile alert dialog fits');await screenshot('browser-mobile-alert');
  await drainMonitoring();
  ok((await one("SELECT count(*) n FROM security_events WHERE event_type='AUTHORIZATION_DENIED'")).n>=2,'res.finish persisted HTTP denials');
  eq(errors,[],'No uncaught browser JS errors');
  console.log(JSON.stringify({suite:'Security Monitoring native browser',status:'PASS',checks,browser:path.basename(executable),viewports:['1440x1000','390x844'],scope:'TEST ONLY fresh PGlite; local HTTP; external page requests blocked; IAP disabled ONLY in this test process; JWT tested separately'}));
}finally{
  try{if(ws?.readyState===WebSocket.OPEN)await command('Browser.close');}catch{}ws?.close();
  for(const task of pending.values()){clearTimeout(task.timer);task.reject(new Error('Browser test ended'));}pending.clear();
  if(browser&&browser.exitCode===null)browser.kill();
  server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));await drainMonitoring();await pool.end();
  const resolved=path.resolve(profile),temporaryRoot=path.resolve(tmpdir())+path.sep;
  if(!resolved.startsWith(temporaryRoot)||!path.basename(resolved).startsWith('lumina-stage4-browser-'))throw new Error('Unsafe temporary browser cleanup path');
  await rm(resolved,{recursive:true,force:true,maxRetries:10,retryDelay:100});
}
