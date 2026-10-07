# Kết quả kiểm thử — 07/10/2026

- `npm run build`: đạt TypeScript check và production Vite build.
- `npm run test:embedded`: đạt 163 lượt kiểm tra API/chức năng, 9 kiểm tra chế độ production và 7 kiểm tra quyền database, tổng 179.
- `npm audit` sau cập nhật dependencies: 0 advisory ở snapshot kiểm tra; đây không phải cam kết không có lỗ hổng.
- CSS có SHA-256 giống bản PostgreSQL trước. Các màn hình React/component giữ cấu trúc và bố cục; chỉnh cách đọc timestamp nhật ký để nhận ISO PostgreSQL và tăng bảo vệ export CSV, không đổi thiết kế.

## Bộ kiểm tra có gì?

Auth/session, Admin/Employee/Guest RBAC, CSRF/origin, CRUD, variants, stock rollback, orders/create/edit/cancel, reports, seed idempotent, registration approval, reset token một lần, account lock/rate limit, ảnh PNG/JPEG và từ chối ảnh lỗi, cookie, HTTP thật, adapter Vercel rewrite/query string, invalid JSON/content type/body lớn và cross-site requests.

Runtime database role đã được thử đọc/ghi, bị từ chối DROP TABLE, DELETE audit logs và DELETE schema_migrations; RLS được bật, role không có superuser hoặc bypass RLS.

## Giới hạn kiểm chứng

Database kiểm thử là PostgreSQL chạy qua PGlite 0.5.8 (WASM), kết nối bằng `pg` qua TCP local. Chưa chạy trên Supabase project thật. Ở bài production của harness local, transport TLS được tắt riêng vì PGlite socket không cung cấp TLS; ứng dụng production vẫn bắt buộc DATABASE_SSL=true và rejectUnauthorized=true. Không kết luận TLS live đã đạt từ kết quả local.

Adapter Vercel đã được gọi trực tiếp bằng Web Request/Response, chưa được deploy lên tài khoản Vercel thật. Supabase private Storage SDK đã được tích hợp, nhưng chưa xác minh live bằng key/project của người dùng. Upload local đã được kiểm tra với Sharp. Chưa có browser visual QA cho bản đóng gói, full pentest hoặc load test.

Vite hiện cảnh báo chunk JS lớn hơn 500 KB. Build vẫn thành công; chưa tách thêm bundle để giữ cách tổ chức màn hình của source hiện tại.

Sau khi cấu hình dịch vụ, cần thực hiện các bước live trong docs/03-VERCEL-GITHUB.md và ma trận security trong docs/04-OWASP.md. Không có credentials production nằm trong ZIP.
