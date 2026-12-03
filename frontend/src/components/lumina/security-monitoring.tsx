import { useEffect, useRef, useState } from 'react';
import { ShieldCheck, ShieldAlert, KeyRound, Download, RefreshCw, Activity } from 'lucide-react';
import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid, BarChart, Bar, Cell } from 'recharts';
import { alertStatuses, categories, eventTypes, monitoringPermissions, severities } from '../../../../shared/securityMonitoring';
import { api, downloadCSV } from '../../lib/client';
import { allowed } from './entity-page';
import { Empty, ErrorBox, Metric, PageTitle, Table } from './ui';
import { CursorPager, SecurityDetail, SecuritySeverity, securityTime } from './security-monitoring-details';

type Tab='overview'|'events'|'alerts';
const colors:Record<string,string>={LOW:'#5b7760',MEDIUM:'#a76b11',HIGH:'#ba482f',CRITICAL:'#792b47'};
function day(value:Date){return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).format(value);}
function initialFilters(){return {from:day(new Date(Date.now()-6*86400000)),to:day(new Date()),severity:'',eventType:'',category:'',source:'',q:'',includeSelf:false,status:'ACTIVE',ruleId:''};}
type Filters=ReturnType<typeof initialFilters>;
function range(filters:Filters){return {from:new Date(filters.from+'T00:00:00+07:00').toISOString(),to:new Date(Math.min(Date.parse(filters.to+'T23:59:59.999+07:00'),Date.now())).toISOString()};}
function parameters(tab:Tab,filters:Filters){
  const values:Record<string,string>={};
  if(tab!=='alerts'||!['ACTIVE','OPEN','ACKNOWLEDGED','INVESTIGATING'].includes(filters.status))Object.assign(values,range(filters));
  if(filters.severity)values.severity=filters.severity;
  if(tab==='alerts'){
    if(filters.status!=='ACTIVE')values.status=filters.status==='ALL'?alertStatuses.join(','):filters.status;
    if(filters.ruleId)values.ruleId=filters.ruleId;
  }else{
    for(const key of ['eventType','category','source','q'] as const)if(filters[key].trim())values[key]=filters[key].trim();
    if(filters.includeSelf)values.includeSelf='true';
  }
  return values;
}
export default function SecurityMonitoring({user,enabled,onSessionExpired}:{user:any;enabled:boolean;onSessionExpired?:()=>void}){
  if(!user||!allowed(user,monitoringPermissions.view))return <><PageTitle title="Security Monitoring" subtitle="Theo dõi bảo mật"/><ErrorBox error="Bạn không có quyền truy cập Security Monitoring."/></>;
  if(!enabled)return <><PageTitle title="Security Monitoring" subtitle="Theo dõi bảo mật"/><ErrorBox error="Security Monitoring đang tắt. Chưa thể tải dữ liệu."/></>;
  return <MonitoringWorkspace user={user} onSessionExpired={onSessionExpired}/>;
}
function MonitoringWorkspace({user,onSessionExpired}:{user:any;onSessionExpired?:()=>void}){
  const [tab,setTab]=useState<Tab>('overview'),[draft,setDraft]=useState(initialFilters),[filters,setFilters]=useState(initialFilters);
  const [data,setData]=useState<any>(),[error,setError]=useState(''),[busy,setBusy]=useState(true),[refresh,setRefresh]=useState(0),[notice,setNotice]=useState('');
  const [cursor,setCursor]=useState<string|undefined>(),[previous,setPrevious]=useState<(string|undefined)[]>([]),[detail,setDetail]=useState<{kind:'events'|'alerts';id:string}>();
  const [rules,setRules]=useState<any[]>([]),[rulesError,setRulesError]=useState(''),[exporting,setExporting]=useState(false),[reconciling,setReconciling]=useState(false),[continuation,setContinuation]=useState<string|null>(null);
  const query=useRef<Record<string,string>>({}),canManage=allowed(user,monitoringPermissions.manage);
  useEffect(()=>{let live=true;api('security-monitoring/rules').then(value=>{if(live)setRules(value.rules);}).catch(e=>{if(live)setRulesError(e.message);});return()=>{live=false;};},[]);
  useEffect(()=>{
    let live=true;setBusy(true);setData(undefined);setError('');
    try{
      if(!cursor)query.current=parameters(tab,filters);
      const params=new URLSearchParams({...query.current,...(cursor?{cursor}:{})});
      api('security-monitoring/'+tab+'?'+params).then(value=>{if(live)setData(value);}).catch(e=>{if(live){setError(e.message);if(e.status===401)onSessionExpired?.();}}).finally(()=>{if(live)setBusy(false);});
    }catch{setError('Khoảng ngày không hợp lệ.');setBusy(false);}
    return()=>{live=false;};
  },[tab,filters,cursor,refresh]);
  function reset(){setCursor(undefined);setPrevious([]);setRefresh(value=>value+1);}
  function chooseTab(value:Tab){if(value!==tab){setBusy(true);setData(undefined);setError('');}setTab(value);setCursor(undefined);setPrevious([]);setNotice('');}
  async function exportData(){setExporting(true);setNotice('');try{const input=parameters('events',filters),value=await api('security-monitoring/export','POST',input);if(!value.rows.length)setNotice('Không có sự kiện để xuất trong phạm vi này.');else{downloadCSV(value.rows,'lumina-security-events-'+new Date().toISOString().slice(0,10));setNotice('Đã chuẩn bị dữ liệu CSV trong phạm vi đã chọn.');}}catch(e:any){setNotice(e.message);}finally{setExporting(false);}}
  async function reconcile(){setReconciling(true);setNotice('');try{const value=await api('security-monitoring/reconcile','POST',continuation?{cursor:continuation}:{});setContinuation(value.nextCursor);setNotice('Đã xét '+value.examined+' sự kiện; mở '+value.opened+', cập nhật '+value.updated+' cảnh báo.'+(value.partial?' Chưa xử lý hết phạm vi; có thể tiếp tục.':' Đã hoàn tất phạm vi đối soát.'));reset();}catch(e:any){setNotice(e.message);}finally{setReconciling(false);}}
  const events=data?.items||[],dateDisabled=tab==='alerts'&&['ACTIVE','OPEN','ACKNOWLEDGED','INVESTIGATING'].includes(draft.status);
  const eventColumns=[{key:'occurredAt',label:'Thời gian',render:(row:any)=>securityTime(row.occurredAt)},{key:'eventType',label:'Sự kiện'},{key:'severity',label:'Mức độ',render:(row:any)=><SecuritySeverity value={row.severity}/>},
    {key:'actorUserId',label:'Danh tính phiên',render:(row:any)=>row.actorUserId?'User #'+row.actorUserId:'Chưa xác minh'},{key:'targetUserId',label:'Tài khoản đích',render:(row:any)=>row.targetUserId?'User #'+row.targetUserId:'—'},
    {key:'decision',label:'Quyết định'},{key:'routeTemplate',label:'API'},{key:'requestId',label:'Request ID',render:(row:any)=><code>{row.requestId||'Legacy: không có'}</code>}];
  const alertColumns=[{key:'createdAt',label:'Thời điểm mở',render:(row:any)=>securityTime(row.createdAt)},{key:'ruleId',label:'Rule'},{key:'subjectKey',label:'Đối tượng',render:(row:any)=><code>{row.subjectKind==='CLIENT'?row.subjectKey.slice(0,18)+'…':row.subjectKey}</code>},{key:'severity',label:'Mức độ',render:(row:any)=><SecuritySeverity value={row.severity}/>},{key:'status',label:'Trạng thái'},{key:'triggerCount',label:'Số khi tạo'},{key:'lastMatchedAt',label:'Khớp gần nhất',render:(row:any)=>securityTime(row.lastMatchedAt)}];
  return <section className="security-monitoring">
    <PageTitle eyebrow="SYSTEM / SECURITY" title="Security Monitoring" subtitle="Sự kiện quan sát được, cảnh báo cần xem xét và lịch sử xử lý.">
      <button className="btn" onClick={reset} disabled={busy}><RefreshCw size={16}/>Làm mới</button>
      {tab!=='alerts'&&<button className="btn" disabled={busy||exporting||!data} onClick={exportData}><Download size={16}/>{exporting?'Đang xuất…':'Xuất sự kiện CSV'}</button>}
      {canManage&&<button className="btn primary" disabled={reconciling} onClick={reconcile}>{reconciling?'Đang đối soát…':continuation?'Tiếp tục đối soát':'Đối soát 15 phút'}</button>}
    </PageTitle>
    <div className="security-coverage"><ShieldCheck size={20}/><div><strong>Nguồn backend · thu thập best effort</strong><p>Chỉ bao phủ sự kiện đến backend. Cloudflare Access, Device Posture, Gateway và Vercel CDN chưa được đồng bộ. Dữ liệu không được bảo đảm đầy đủ.</p>{data?.meta&&<p>Thu thập: {data.meta.collectionStatus} · truy vấn lúc {securityTime(data.meta.asOf)} · decision event ghi gần nhất: {securityTime(data.meta.lastRecordedAt)}</p>}</div></div>
    {data?.meta?.collectionStatus!=='ENABLED'&&data?.meta&&<p className="security-warning" role="status">{data.meta.collectionStatus==='CONFIG_ERROR'?'Cấu hình thu thập chưa hợp lệ; lịch sử vẫn có thể xem.':'Đang tắt thu thập; đây là dữ liệu lịch sử đã lưu.'}</p>}
    {notice&&<p className="security-notice" role="status">{notice}</p>}
    <nav className="tab-bar" aria-label="Security Monitoring">{([['overview','Tổng quan'],['events','Security Events'],['alerts','Security Alerts']] as const).map(([value,label])=><button key={value} className={tab===value?'active':''} onClick={()=>chooseTab(value)}>{label}</button>)}</nav>
    <form className="panel security-filters" onSubmit={e=>{e.preventDefault();setFilters({...draft});setCursor(undefined);setPrevious([]);}}>
      <div className="security-filter-grid"><label>Từ ngày<input type="date" required disabled={dateDisabled} value={draft.from} onChange={e=>setDraft({...draft,from:e.target.value})}/></label><label>Đến ngày<input type="date" required disabled={dateDisabled} value={draft.to} onChange={e=>setDraft({...draft,to:e.target.value})}/></label>
        <label>Severity<select value={draft.severity} onChange={e=>setDraft({...draft,severity:e.target.value})}><option value="">Tất cả</option>{severities.map(value=><option key={value}>{value}</option>)}</select></label>
        {tab==='alerts'?<><label>Status<select value={draft.status} onChange={e=>setDraft({...draft,status:e.target.value})}><option value="ACTIVE">Đang mở (mọi thời điểm)</option><option value="ALL">Tất cả trong kỳ</option>{alertStatuses.map(value=><option key={value}>{value}</option>)}</select></label><label>Rule<select value={draft.ruleId} onChange={e=>setDraft({...draft,ruleId:e.target.value})}><option value="">Tất cả</option>{rules.map(rule=><option key={rule.id} value={rule.id}>{rule.id} · {rule.title}</option>)}</select></label></>:<>
          <label>Event type<select value={draft.eventType} onChange={e=>setDraft({...draft,eventType:e.target.value})}><option value="">Tất cả</option>{eventTypes.map(value=><option key={value}>{value}</option>)}</select></label><label>Category<select value={draft.category} onChange={e=>setDraft({...draft,category:e.target.value})}><option value="">Tất cả</option>{categories.map(value=><option key={value}>{value}</option>)}</select></label>
          <label>Nguồn<select value={draft.source} onChange={e=>setDraft({...draft,source:e.target.value})}><option value="">Tất cả</option>{['ACTIVITY_LOG','BACKEND_GATE','BACKEND_AUTHORIZATION','BACKEND_AUTHENTICATION','BACKEND_OPERATIONAL'].map(value=><option key={value}>{value}</option>)}</select></label><label>Request ID / User ID / mã sự kiện<input maxLength={80} value={draft.q} onChange={e=>setDraft({...draft,q:e.target.value})}/></label>
        </>}
      </div><div className="security-filter-footer">{tab!=='alerts'&&<label className="checkbox"><input type="checkbox" checked={draft.includeSelf} onChange={e=>setDraft({...draft,includeSelf:e.target.checked})}/>Hiện sự kiện đọc/xuất Monitoring</label>}<button className="btn primary" type="submit">Áp dụng bộ lọc</button></div><p className="help-text">Giờ Việt Nam; tối đa31 ngày mỗi lần truy vấn. Cảnh báo đang mở mặc định bao gồm mọi thời điểm tạo.</p>
    </form>
    <ErrorBox error={error}/>{busy?<div className="loading-state" role="status"><span/><p>Đang truy vấn Security Monitoring…</p></div>:!error&&data&&<>
      {tab==='overview'?<><div className="metrics"><Metric title="Sự kiện trong kỳ" value={data.counts.totalEvents} icon={Activity}/><Metric title="Cảnh báo đang mở · toàn bộ" value={data.counts.openAlerts} icon={ShieldAlert}/><Metric title="High/Critical đang mở" value={data.counts.highCriticalAlerts} icon={ShieldAlert}/><Metric title="Đăng nhập thất bại trong kỳ" value={data.counts.authenticationFailures} icon={KeyRound}/><Metric title="Từ chối quyền trong kỳ" value={data.counts.authorizationDenied} icon={ShieldCheck}/></div>
        <div className="security-charts"><section className="panel"><div className="panel-heading"><h3>Sự kiện theo thời gian</h3></div>{data.overTime.length>1?<div className="chart"><ResponsiveContainer width="100%" height={240}><AreaChart data={data.overTime}><CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="bucketStart" tickFormatter={value=>new Date(value).toLocaleDateString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'})}/><YAxis allowDecimals={false}/><Tooltip labelFormatter={value=>securityTime(String(value))}/><Area dataKey="count" name="Sự kiện" stroke="#41654e" fill="#dbe8de"/></AreaChart></ResponsiveContainer></div>:<Empty text="Chưa đủ dữ liệu biểu đồ" hint="Cần ít nhất hai khoảng thời gian có sự kiện đã lưu."/>}</section>
          <section className="panel"><div className="panel-heading"><h3>Sự kiện theo severity</h3></div>{data.bySeverity.length?<div className="chart"><ResponsiveContainer width="100%" height={240}><BarChart data={data.bySeverity}><XAxis dataKey="severity"/><YAxis allowDecimals={false}/><Tooltip/><Bar dataKey="count" name="Sự kiện">{data.bySeverity.map((row:any)=><Cell key={row.severity} fill={colors[row.severity]}/>)}</Bar></BarChart></ResponsiveContainer></div>:<Empty text="Chưa ghi nhận sự kiện" hint="Không có dữ liệu đã lưu phù hợp bộ lọc."/>}</section></div>
        <section className="panel"><div className="panel-heading"><h3>Nhóm sự kiện trong kỳ</h3></div><Table rows={data.byCategory} columns={[{key:'category',label:'Nhóm'},{key:'count',label:'Số sự kiện đã lưu'}]}/></section>
        <section className="panel"><div className="panel-heading"><h3>Sự kiện gần đây</h3></div><Table rows={data.recentEvents} columns={eventColumns} actions={row=><button className="btn" onClick={()=>setDetail({kind:'events',id:row.eventKey})}>Chi tiết</button>}/></section>
        <section className="panel"><div className="panel-heading"><h3>Cảnh báo cần xem xét</h3></div><Table rows={data.recentAlerts} columns={alertColumns} actions={row=><button className="btn" onClick={()=>setDetail({kind:'alerts',id:row.id})}>Chi tiết</button>}/></section></>:<section className="panel">
          {!events.length?<Empty text={tab==='events'?'Chưa có sự kiện phù hợp':'Chưa có cảnh báo phù hợp'} hint="Đây là kết quả truy vấn thành công; không chứng minh không có hoạt động bị chặn ở nguồn khác."/>:<Table rows={events} columns={tab==='events'?eventColumns:alertColumns} actions={row=><button className="btn" onClick={()=>setDetail({kind:tab as 'events'|'alerts',id:tab==='events'?row.eventKey:row.id})}>Chi tiết</button>}/>}
          <CursorPager hasMore={data.page.hasMore} busy={busy} canPrevious={previous.length>0} previous={()=>{setCursor(previous.at(-1));setPrevious(values=>values.slice(0,-1));}} next={()=>{setPrevious(values=>[...values,cursor]);setCursor(data.page.nextCursor);}}/>
        </section>}
    </>}
    <details className="panel security-rules"><summary>Quy tắc phát hiện đang cấu hình (chỉ đọc)</summary><ErrorBox error={rulesError}/>{rules.length>0&&<Table rows={rules.map(rule=>({...rule,id:rule.id}))} columns={[{key:'id',label:'Rule'},{key:'title',label:'Ý nghĩa'},{key:'threshold',label:'Ngưỡng'},{key:'windowSeconds',label:'Cửa sổ (phút)',render:(row:any)=>row.windowSeconds/60},{key:'severity',label:'Mức cảnh báo'},{key:'version',label:'Phiên bản'}]}/>}<p className="help-text">Ngưỡng cần hiệu chỉnh bằng dữ liệu kiểm thử. Cảnh báo không tự khóa tài khoản hoặc tự đóng.</p></details>
    {detail&&<SecurityDetail kind={detail.kind} id={detail.id} canManage={canManage} onClose={()=>setDetail(undefined)} onChanged={reset}/>}
  </section>;
}
