let csrfToken = '';
export const setCsrf = (v: string) => { csrfToken = v; };
export class APIError extends Error {
    constructor(public status: number, message: string) { super(message); }
}
export async function api(path: string, method = 'GET', data?: any): Promise<any> { const form = data instanceof FormData; const response = await fetch('/api/' + path, { method, headers: { ...(form ? {} : { 'Content-Type': 'application/json' }), ...(method === 'GET' ? {} : { 'X-CSRF-Token': csrfToken }) }, body: data === undefined ? undefined : form ? data : JSON.stringify(data) }); const body: any = await response.json(); if (!response.ok)
    throw new APIError(response.status, body.error || 'Có lỗi xảy ra.'); return body; }
export const money = (v: number) => new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 }).format(v || 0);
export const date = (s: string) => s ? new Date(s.includes('T') ? s : s.replace(' ', 'T') + 'Z').toLocaleDateString('vi-VN') : '—';
export function downloadCSV(rows: any[], name: string) { if (!rows.length)
    return; const keys = Object.keys(rows[0]).filter(k => typeof rows[0][k] !== 'object'); const esc = (v: any) => '"' + String(v ?? '').replace(/^(?:[\s]*[=+@-]|[\t\r\n])/, "'$&").replace(/"/g, '""') + '"'; const text = '\uFEFF' + [keys.map(esc).join(','), ...rows.map(r => keys.map(k => esc(r[k])).join(','))].join('\r\n'); const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8;' })); a.download = name + '.csv'; a.click(); URL.revokeObjectURL(a.href); }
