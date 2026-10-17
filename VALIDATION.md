# Kết quả kiểm thử

## Cập nhật checkout COD — 17/10/2026

### Xác minh sau khi người dùng nâng cấp Supabase

Đã kiểm tra chỉ đọc trên project đang cấu hình: có `001_initial.sql` và `002_customer_checkout.sql`, đủ các cột checkout được kiểm tra, role `lumina_app` kết nối qua TLS xác minh chứng chỉ và có quyền dữ liệu cần thiết. `.env` local đã chuyển từ connection quản trị sang runtime sau khi xác minh. Web được khởi động tại `http://localhost:3000`; trang chính và hai asset trả 200, `/healthz` kết nối DB thành công, bootstrap trả user null khi chưa login, API đơn cá nhân/chính sách trả 401 khi chưa xác thực. Chưa đăng nhập Guest hoặc tạo/hủy đơn thử trên database dùng chung; Storage và Vercel live chưa được xác minh trong bước này.

### Kiểm thử tự động trên database tạm

- `npm run test:embedded`: build/typecheck thành công; 183 kiểm tra tích hợp, 53 lượt API checkout, 9 production và 7 DB role (tổng 252 lượt ghi nhận bởi harness, kèm các assertion bổ sung).
- `npm run test:shopping`: đạt cho Admin/Employee/Guest; quote từ server, đồng ý chính sách, xác nhận COD, retry sau mất mạng dùng đúng payload/key, điều hướng đơn cá nhân và chỉ xóa giỏ sau thành công.
- `npm run test:navigation`: đạt điều hướng/StrictMode, response lệch thứ tự, lỗi và unmount.
- `npm run test:request-url`: đạt 55 kiểm tra URL.
- Checkout kiểm tra: giá/phí từ server, free ship theo ngưỡng, thiếu kho/đổi giá, input giả total/buyer, ownership và thông báo riêng, snapshot địa chỉ, replay đồng thời, khách mua món cuối, hủy lặp và giữ phí khi nhân viên sửa items.
- Migration 002 được thử trên schema 001 đã seed đơn cũ; giữ nguyên số đơn, buyer_id cũ null và shipping_fee cũ 0; apply lại không chạy lại migration đã ghi checksum.
- CI bổ sung UI shopping/navigation/request-url, ngoài embedded và audit có sẵn. Không chạy audit mới trong lần thay đổi này; con số audit lịch sử phía dưới không phải kết quả hiện tại.

Giới hạn: dùng PostgreSQL WASM/PGlite và mock API cho UI, chưa kiểm thử tương tác bằng trình duyệt trên Supabase/Vercel thật; migration đã được người dùng áp dụng và schema/runtime đã được xác minh chỉ đọc. Bundle JS hiện khoảng 709 kB (gzip khoảng 206 kB), build vẫn cảnh báo chunk >500 kB. Không có payment gateway, đồng bộ giỏ server, vận đơn hoặc workflow đổi trả tự động. Chủ cửa hàng cần cấu hình thông tin hỗ trợ; quy trình áp migration bằng connection quản trị vẫn áp dụng cho các môi trường khác chưa nâng cấp.

## Snapshot cũ — 07/10/2026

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
