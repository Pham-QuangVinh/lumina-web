import { useEffect, useRef, useState } from 'react';
import { api } from '../../lib/client';
import { allowedTransitions, transitionReasons, type AlertStatus } from '../../../../shared/securityMonitoring';
import { ErrorBox, Modal, Table } from './ui';

export function SecuritySeverity({ value }: { value: string }) { return <span className={'security-severity severity-' + value.toLowerCase()}>{value}</span>; }
export function securityTime(value?: string | null) { return value ? new Date(value).toLocaleString('vi-VN', { timeZone:'Asia/Ho_Chi_Minh' }) : 'Không có dữ liệu'; }
export function CursorPager({ hasMore, previous, next, canPrevious, busy }: { hasMore:boolean;previous:()=>void;next:()=>void;canPrevious:boolean;busy:boolean }) {
  return <footer className="pager"><span>Phân trang theo nguồn dữ liệu; làm mới để nhận sự kiện mới.</span><div><button className="btn" disabled={!canPrevious||busy} onClick={previous}>Trang trước</button><button className="btn" disabled={!hasMore||busy} onClick={next}>Trang sau</button></div></footer>;
}
export function SecurityDetail({ kind, id, canManage, onClose, onChanged }: { kind:'events'|'alerts';id:string;canManage:boolean;onClose:()=>void;onChanged:()=>void }) {
  const [data,setData]=useState<any>(),[error,setError]=useState(''),[formError,setFormError]=useState(''),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[refresh,setRefresh]=useState(0);
  const [status,setStatus]=useState(''),[reason,setReason]=useState(''),[copied,setCopied]=useState('');
  const command=useRef<{signature:string;body:any}>(undefined);
  useEffect(()=>{let live=true;setLoading(true);setError('');api('security-monitoring/'+kind+'/'+encodeURIComponent(id)).then(value=>{if(live){setData(value);setStatus('');setReason('');}}).catch(e=>{if(live)setError(e.message);}).finally(()=>{if(live)setLoading(false);});return()=>{live=false;};},[kind,id,refresh]);
  async function copy(value:string){try{await navigator.clipboard.writeText(value);setCopied('Đã sao chép Request ID.');}catch{setCopied('Không thể sao chép; bạn có thể chọn và sao chép ID.');}}
  async function save(){
    if(!data?.alert||!status||!reason||busy)return;
    const signature=JSON.stringify([id,status,reason,data.alert.statusVersion]);
    if(command.current?.signature!==signature)command.current={signature,body:{operationId:crypto.randomUUID(),expectedVersion:data.alert.statusVersion,toStatus:status,reasonCode:reason}};
    setBusy(true);setFormError('');
    try{await api('security-monitoring/alerts/'+id,'PUT',command.current.body);command.current=undefined;setRefresh(value=>value+1);onChanged();}
    catch(e:any){setFormError(e.message);if(e.status===409){command.current=undefined;setRefresh(value=>value+1);}}
    finally{setBusy(false);}
  }
  const event=data?.event,alert=data?.alert;
  const transitions=alert?allowedTransitions[alert.status as AlertStatus]||[]:[];
  return <Modal title={kind==='events'?'Chi tiết sự kiện bảo mật':'Chi tiết cảnh báo'} subtitle="Nguồn backend · thời gian Asia/Saigon" wide onClose={()=>{if(!busy)onClose();}}>
    <ErrorBox error={error}/><ErrorBox error={formError}/>{loading?<p role="status">Đang tải chi tiết…</p>:!error&&<>
      {event&&<><div className="security-detail-heading"><strong>{event.eventType}</strong><SecuritySeverity value={event.severity}/></div><dl className="detail-grid">
        <div><dt>Thời gian nguồn</dt><dd>{securityTime(event.occurredAt)}</dd></div><div><dt>Ghi nhận riêng</dt><dd>{securityTime(event.recordedAt)}</dd></div>
        <div><dt>Nguồn / chất lượng</dt><dd>{event.source} / {event.contextQuality}</dd></div><div><dt>Quyết định / nguyên nhân</dt><dd>{event.decision} / {event.reasonCode}</dd></div>
        <div><dt>Danh tính phiên</dt><dd>{event.actorUserId?'User #'+event.actorUserId:'Chưa xác minh'} · {event.actorAssurance}</dd></div><div><dt>Tài khoản bị tác động</dt><dd>{event.targetUserId?'User #'+event.targetUserId:'Không xác định'}</dd></div>
        <div><dt>API</dt><dd>{event.method||'Không biết'} {event.routeTemplate||'Không có ngữ cảnh'} · {event.statusCode??'HTTP status không được đo'}</dd></div>
        <div><dt>Request ID</dt><dd><code>{event.requestId||'Legacy: không có Request ID'}</code>{event.requestId&&<button className="btn" onClick={()=>copy(event.requestId)}>Sao chép</button>}</dd></div>
      </dl><p role="status">{copied}</p><details><summary>Ngữ cảnh được phép lưu</summary><pre className="security-json">{JSON.stringify(event.metadata,null,2)}</pre></details></>}
      {alert&&<><div className="security-detail-heading"><strong>{alert.ruleId} · phiên bản {alert.ruleVersion}</strong><SecuritySeverity value={alert.severity}/><span className="badge neutral">{alert.status}</span></div>
        <dl className="detail-grid"><div><dt>Đối tượng rule</dt><dd><code>{alert.subjectKey}</code></dd></div><div><dt>Thời điểm mở</dt><dd>{securityTime(alert.createdAt)}</dd></div>
          <div><dt>Ngưỡng khi tạo</dt><dd>{alert.thresholdSnapshot} sự kiện / {alert.windowSecondsSnapshot/60} phút</dd></div><div><dt>Số khi tạo / cửa sổ gần nhất</dt><dd>{alert.triggerCount} / {alert.latestWindowCount}</dd></div>
          <div><dt>Lần khớp cuối</dt><dd>{securityTime(alert.lastMatchedAt)}</dd></div><div><dt>Phiên bản trạng thái</dt><dd>{alert.statusVersion}</dd></div>
        </dl><h3>Bằng chứng mẫu</h3><p className="help-text">Tối đa10 sự kiện tham chiếu; không phải toàn bộ tập dữ liệu. Cảnh báo không tự đóng khi ngừng có sự kiện.</p>
        {(data.evidence||[]).map((item:any)=><details key={item.eventKey}><summary>{item.eventKey} · {item.available?'Có dữ liệu':'Không còn khả dụng; có thể đã hết thời hạn lưu'}</summary>{item.event&&<><p>{item.event.eventType} · {securityTime(item.event.occurredAt)} · {item.event.reasonCode}</p><code>{item.event.requestId||'Không có Request ID'}</code></>}</details>)}
        <h3>Lịch sử xử lý</h3><Table rows={data.history||[]} columns={[{key:'occurredAt',label:'Thời gian',render:(row:any)=>securityTime(row.occurredAt)},{key:'actorUserId',label:'Người xử lý',render:(row:any)=>row.actorUserId?'User #'+row.actorUserId:'Hệ thống'},{key:'toStatus',label:'Trạng thái'},{key:'reasonCode',label:'Lý do'},{key:'requestId',label:'Request ID'}]}/>
        {canManage&&transitions.length>0&&<section className="security-transition"><h3>Cập nhật trạng thái</h3><p>Chọn trạng thái và lý do. Thay đổi được lưu cùng lịch sử kiểm toán.</p><div className="security-filter-grid"><label>Trạng thái<select value={status} disabled={busy} onChange={e=>{setStatus(e.target.value);setReason('');}}><option value="">Chọn trạng thái</option>{transitions.map(value=><option key={value}>{value}</option>)}</select></label><label>Lý do<select value={reason} disabled={!status||busy} onChange={e=>setReason(e.target.value)}><option value="">Chọn lý do</option>{(transitionReasons[status]||[]).map((value:string)=><option key={value}>{value}</option>)}</select></label></div><button className="btn primary" disabled={!status||!reason||busy} onClick={save}>{busy?'Đang lưu…':'Xác nhận cập nhật'}</button></section>}
      </>}
    </>}
  </Modal>;
}
