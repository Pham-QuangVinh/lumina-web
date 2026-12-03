// TEST ONLY fixtures; no server, cloud or persisted security data.
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
const dom=new JSDOM('<div id="root"></div>',{url:'http://localhost:5173/'});
Object.assign(globalThis,{window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,IS_REACT_ACT_ENVIRONMENT:true});
const {createRoot}=await import('react-dom/client');
const {default:SecurityMonitoring}=await import('../frontend/src/components/lumina/security-monitoring');
const {SecurityDetail}=await import('../frontend/src/components/lumina/security-monitoring-details');
const {transitionReasons}=await import('../shared/securityMonitoring');
const root=createRoot(document.getElementById('root')!);
const admin={id:1,role:'Admin',permissions:['activity.view','role.manage']};
const meta={collectionStatus:'ENABLED',asOf:new Date().toISOString(),lastRecordedAt:null};
const counts={totalEvents:0,openAlerts:0,highCriticalAlerts:0,authenticationFailures:0,authorizationDenied:0};
const event={eventKey:'a.123',eventType:'LOGIN_FAILED',severity:'LOW',actorUserId:null,targetUserId:2,actorAssurance:'UNVERIFIED',source:'ACTIVITY_LOG',contextQuality:'CAPTURED',decision:'DENY',reasonCode:'LOGIN_FAILED',requestId:'00000000-0000-4000-8000-000000000001',occurredAt:new Date().toISOString(),metadata:{}};
const alert={id:'00000000-0000-4000-8000-000000000002',ruleId:'R01',ruleVersion:'1',status:'OPEN',statusVersion:1,severity:'HIGH',subjectKey:'target:2',subjectKind:'TARGET',thresholdSnapshot:5,windowSecondsSnapshot:600,triggerCount:5,latestWindowCount:5};
let error=false,exportError=false,failSave=true,page=0;
let hold:Promise<void>|undefined;
const calls:{url:string;method:string;body:any}[]=[];
globalThis.fetch=async(url,init)=>{
  const call={url:String(url),method:init?.method||'GET',body:init?.body?JSON.parse(String(init.body)):null};calls.push(call);
  const path=new URL(call.url,'http://localhost').pathname;
  if(hold)await hold;
  if(error&&path.endsWith('/overview'))return Response.json({error:'TEST_ONLY_QUERY_FAILED'},{status:503});
  if(path.endsWith('/rules'))return Response.json({rules:[]});
  if(path.endsWith('/overview'))return Response.json({counts,overTime:[],bySeverity:[],byCategory:[],recentEvents:[],recentAlerts:[],meta});
  if(path.endsWith('/export'))return exportError?Response.json({error:'TEST_ONLY_EXPORT_TOO_LARGE'},{status:413}):Response.json({rows:[]});
  if(path.endsWith('/events/a.123'))return Response.json({event:{...event,metadata:{stage:'<img src=x onerror=alert(1)>'}},meta});
  if(path.endsWith('/events')){page++;return Response.json({items:page===1?[event]:[],page:{hasMore:page===1,nextCursor:page===1?'TEST_ONLY_CURSOR':null},meta});}
  if(path.endsWith('/alerts'))return Response.json({items:[],page:{hasMore:false,nextCursor:null},meta});
  if(path.endsWith('/alerts/'+alert.id)){
    if(call.method==='PUT'){
      if(failSave)return Response.json({error:'TEST_ONLY_RETRY'},{status:503});
      alert.status=call.body.toStatus;alert.statusVersion++;return Response.json({alert});
    }
    return Response.json({alert,history:[],evidence:[{eventKey:'a.1',available:false}],meta});
  }
  throw new Error('Unexpected TEST ONLY request '+call.url);
};
const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
async function render(node:React.ReactNode){await act(async()=>{root.render(node);await tick();await tick();});}
function button(text:string){const value=[...document.querySelectorAll<HTMLButtonElement>('button')].find(value=>value.textContent===text);assert.ok(value,'Missing button '+text);return value;}
async function click(element:HTMLElement){await act(async()=>{element.click();await tick();await tick();});}
async function select(element:HTMLSelectElement,value:string){await act(async()=>{element.value=value;element.dispatchEvent(new dom.window.Event('change',{bubbles:true}));await tick();});}
let checks=0;
function check(value:unknown,message:string){assert.ok(value,message);checks++;}
try{
  for(const role of ['Employee','Guest']){
    await render(<SecurityMonitoring user={{...admin,role}} enabled/>);
    check(document.querySelector('[role="alert"]'),'Denied role '+role);
    check(!calls.length,'Denied roles never fetch');
  }
  await render(<SecurityMonitoring user={admin} enabled={false}/>);
  check(!calls.length,'Disabled feature never fetches');
  let release!:()=>void;hold=new Promise(resolve=>{release=resolve;});
  await render(<SecurityMonitoring user={admin} enabled/>);
  check(document.querySelector('.loading-state'),'Loading state');
  await act(async()=>{hold=undefined;release();await tick();await tick();});
  check(document.querySelector('.metrics')?.textContent?.includes('0'),'Successful empty metrics');
  check(document.body.textContent?.includes('Cloudflare Access'),'Coverage visible');
  check(document.body.textContent?.includes('Chưa đủ dữ liệu biểu đồ'),'Insufficient data visible');
  meta.collectionStatus='CONFIG_ERROR';await click(button('Làm mới'));
  check(document.body.textContent?.includes('Cấu hình thu thập chưa hợp lệ'),'Invalid collection config visible');
  meta.collectionStatus='DISABLED';await click(button('Làm mới'));
  check(document.body.textContent?.includes('Đang tắt thu thập'),'Collection off shows history warning');
  meta.collectionStatus='ENABLED';await click(button('Làm mới'));
  await click(button('Security Alerts'));
  check(document.body.textContent?.includes('Chưa có cảnh báo phù hợp'),'Successful empty alerts');
  check(document.querySelector<HTMLInputElement>('input[type="date"]')?.disabled,'Active alerts have no date cutoff');
  await click(button('Tổng quan'));
  error=true;await click(button('Làm mới'));
  check(document.body.textContent?.includes('TEST_ONLY_QUERY_FAILED'),'Query error visible');
  check(!document.querySelector('.metrics'),'Failure never shows zero metrics');
  error=false;await click(button('Làm mới'));
  exportError=true;await click(button('Xuất sự kiện CSV'));
  check(document.body.textContent?.includes('TEST_ONLY_EXPORT_TOO_LARGE'),'Export failure visible');
  exportError=false;await click(button('Xuất sự kiện CSV'));
  check(document.body.textContent?.includes('Không có sự kiện để xuất'),'Empty export visible');
  await click(button('Security Events'));
  check(document.querySelector('tbody')?.textContent?.includes('LOGIN_FAILED'),'Event table');
  await click(button('Chi tiết'));
  check(document.querySelector('[role="dialog"]')?.textContent?.includes(event.requestId),'Request ID in detail');
  check(!document.querySelector('img'),'Metadata escaped as text');
  await render(null);
  await render(<SecurityMonitoring user={admin} enabled/>);
  page=0;await click(button('Security Events'));await click(button('Trang sau'));
  check(calls.at(-1)?.url.includes('cursor=TEST_ONLY_CURSOR'),'Pagination uses cursor');
  check(!button('Trang trước').disabled,'Previous page available');
  await click(button('Trang trước'));
  check(!calls.at(-1)?.url.includes('cursor='),'Previous restores first page');
  const severity=document.querySelector<HTMLSelectElement>('label select')!;
  await select(severity,'HIGH');
  await act(async()=>{document.querySelector('form')!.dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true}));await tick();await tick();});
  check(calls.at(-1)?.url.includes('severity=HIGH'),'Applied filter goes to API');
  await render(null);
  await render(<SecurityDetail kind="alerts" id={alert.id} canManage={false} onClose={()=>{}} onChanged={()=>{}}/>);
  check(!document.querySelector('.security-transition'),'Read-only cannot manage alert');
  check(document.body.textContent?.includes('Không còn khả dụng'),'Unavailable evidence shown');
  await render(null);
  await render(<SecurityDetail kind="alerts" id={alert.id} canManage onClose={()=>{}} onChanged={()=>{}}/>);
  const selects=document.querySelectorAll<HTMLSelectElement>('.security-transition select');
  await select(selects[0],'ACKNOWLEDGED');await select(selects[1],transitionReasons.ACKNOWLEDGED[0]);
  await click(button('Xác nhận cập nhật'));
  check(document.body.textContent?.includes('TEST_ONLY_RETRY'),'Status error supports retry');
  const first=calls.filter(call=>call.method==='PUT').at(-1)!;
  failSave=false;await click(button('Xác nhận cập nhật'));
  const second=calls.filter(call=>call.method==='PUT').at(-1)!;
  check(first.body.operationId===second.body.operationId,'Retry preserves operation ID');
  check(first.body.expectedVersion===1,'Optimistic status version');
  check(document.querySelector('.badge')?.textContent==='ACKNOWLEDGED','Status refreshed after save');
  const {downloadCSV}=await import('../frontend/src/lib/client');
  let captured:Blob|undefined;const oldCreate=URL.createObjectURL,oldRevoke=URL.revokeObjectURL,oldClick=dom.window.HTMLAnchorElement.prototype.click;
  URL.createObjectURL=(blob:Blob)=>{captured=blob;return 'blob:TEST_ONLY';};URL.revokeObjectURL=()=>{};dom.window.HTMLAnchorElement.prototype.click=()=>{};
  try{
    downloadCSV([{a:'=1+1',b:'+CMD',c:'@SUM(A1)',d:'-1',e:'\t=1',f:'text,"quoted"'}],'TEST_ONLY');
    const text=await captured!.text();
    for(const value of ["'=1+1","'+CMD","'@SUM(A1)","'-1","'\t=1"])check(text.includes(value),'CSV formula neutralized '+JSON.stringify(value));
    check(text.includes('text,""quoted""'),'CSV quotes escaped');
  }finally{URL.createObjectURL=oldCreate;URL.revokeObjectURL=oldRevoke;dom.window.HTMLAnchorElement.prototype.click=oldClick;}
  console.log(JSON.stringify({suite:'Security Monitoring UI',passed:checks,scope:'TEST ONLY mocked API; no server or cloud'}));
}finally{await act(async()=>root.unmount());dom.window.close();}
