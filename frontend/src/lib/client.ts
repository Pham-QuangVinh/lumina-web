import { mapWorkspaceMedia, workspaceApiPrefix } from '../../../shared/zeroTrust';
let csrfToken = '';
let workspaceRequests = false;
let accessGeneration = 0;
export const setWorkspaceApi = (enabled: boolean) => {
    if (workspaceRequests !== enabled) accessGeneration++;
    workspaceRequests = enabled;
};
export const setCsrf = (v: string) => { csrfToken = v; };
export class APIError extends Error {
    constructor(public status: number, message: string, public code?: string, public requestId?: string) { super(message); }
}
export async function api(path: string, method = 'GET', data?: any): Promise<any> {
    if (!/^[a-z0-9-]+(?:\/[^?#]*)?(?:\?[^#]*)?$/.test(path) || /(?:^|\/)\.\.(?:\/|$)|[\\\r\n]/.test(path)) throw new APIError(400, 'Đường dẫn API không hợp lệ.');
    const publicRequest = ['bootstrap', 'auth/login', 'auth/logout', 'auth/register', 'auth/forgot', 'auth/reset'].includes(path.split('?')[0]) || path.startsWith('store/');
    const workspace = workspaceRequests && !publicRequest;
    const generation = accessGeneration;
    const form = data instanceof FormData;
    const fail = (error: APIError): never => {
        if (workspace && workspaceRequests && generation === accessGeneration && error.code?.startsWith('IAP_') && typeof window !== 'undefined') {
            window.dispatchEvent(new window.CustomEvent('lumina:access-error', { detail: error }));
        }
        throw error;
    };
    let response: Response;
    try {
        response = await fetch((workspace ? workspaceApiPrefix : '/api/') + path, {
            method, credentials: 'same-origin', redirect: 'manual', cache: 'no-store',
            headers: { ...(form ? {} : { 'Content-Type': 'application/json' }), ...(method === 'GET' ? {} : { 'X-CSRF-Token': csrfToken }) },
            body: data === undefined ? undefined : form ? data : JSON.stringify(mapWorkspaceMedia(data, false))
        });
    } catch (error) {
        return fail(new APIError(0, error instanceof Error && error.message ? error.message : 'Không thể kết nối. Kiểm tra mạng rồi thử lại.', 'NETWORK_ERROR'));
    }
    if (response.type === 'opaqueredirect' || response.redirected || (response.status >= 300 && response.status < 400)) {
        return fail(new APIError(403, 'Phiên Cloudflare Access đã hết hạn. Vui lòng xác thực lại.', 'IAP_REQUIRED'));
    }
    let body: any;
    try { body = await response.json(); }
    catch {
        return fail(new APIError(workspace ? 403 : 502, workspace
            ? 'Cần xác thực lại quyền truy cập nội bộ qua Cloudflare.' : 'Phản hồi từ máy chủ không hợp lệ.', workspace ? 'IAP_REQUIRED' : 'API_INVALID_RESPONSE'));
    }
    if (!response.ok) return fail(new APIError(response.status, body?.error || 'Có lỗi xảy ra.', body?.code, body?.requestId || response.headers?.get('X-Request-ID')));
    return mapWorkspaceMedia(body, workspace);
}
export const money = (v: number) => new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 }).format(v || 0);
export const date = (s: string) => s ? new Date(s.includes('T') ? s : s.replace(' ', 'T') + 'Z').toLocaleDateString('vi-VN') : '—';
export function downloadCSV(rows: any[], name: string) { if (!rows.length)
    return; const keys = Object.keys(rows[0]).filter(k => typeof rows[0][k] !== 'object'); const esc = (v: any) => '"' + String(v ?? '').replace(/^(?:[\s]*[=+@-]|[\t\r\n])/, "'$&").replace(/"/g, '""') + '"'; const text = '\uFEFF' + [keys.map(esc).join(','), ...rows.map(r => keys.map(k => esc(r[k])).join(','))].join('\r\n'); const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8;' })); a.download = name + '.csv'; a.click(); URL.revokeObjectURL(a.href); }
