
# LUMINA — ZERO TRUST ACCESS MATRIX

## 1. Mục tiêu

Áp dụng Identity-Aware Proxy để bảo vệ khu vực
nội bộ mà không làm ảnh hưởng đến cửa hàng công khai.

## 2. Nhóm tài nguyên

| Nhóm | Tài nguyên | Yêu cầu |
|---|---|---|
| PUBLIC | store/*, bootstrap | Không yêu cầu IAP |
| AUTH | login, register, forgot, reset | Giữ xác thực khách hàng |
| CUSTOMER | checkout, my-orders, profile | Session và quyền sở hữu |
| SHARED | products, notifications, media, upload, search, dashboard | Guest: session/quyền/sở hữu; Employee/Admin: thêm Access JWT khớp email session |
| INTERNAL | inventory, orders, categories, suppliers, customers, employees | IAP và quyền ứng dụng |
| SENSITIVE | users, roles, activity, reports, ghi thông báo quản trị | IAP và quyền nâng cao; MFA cấu hình tại Access/IdP khi triển khai |
| WORKSPACE alias | `/workspace/api/*`, gồm `zero-trust/verify` | Mọi route hợp lệ bắt buộc JWT + session Employee/Admin + email khớp; tiếp tục RBAC/CSRF/ABAC |

Frontend nhân viên dùng `/workspace`; Cloudflare cần bảo vệ `/workspace` và `/workspace/*` trong cùng ứng dụng Access. Xem [kiến trúc](ARCHITECTURE.md) và [cấu hình Cloudflare/Vercel](CLOUDFLARE_VERCEL_SETUP.md).

Với Worker `lumina-zt-demo` không có domain riêng, Access bảo vệ toàn bộ hostname Worker. Worker proxy thêm các API đăng nhập/assets cùng origin; shared secret chỉ xác thực proxy origin, không thay yêu cầu JWT/session/quyền ở bảng trên. Nút vào workspace từ Vercel chuyển sang Worker origin đã cấu hình.

### Quyền ở controller và điều kiện ở service

| API | Quyền ứng dụng | Điều kiện bổ sung |
| --- | --- | --- |
| Products GET / POST / PUT / DELETE / variants | `product.view/create/edit/delete`; variants dùng edit | Guest chỉ Active, bỏ trường nội bộ; dữ liệu/ảnh hợp lệ |
| Inventory GET / POST | `inventory.view/edit` | Tồn kho không âm, transaction và lịch sử |
| Orders GET / POST / PUT, items | `order.view/create/edit` | Chuyển trạng thái hợp lệ, revision, giữ tồn kho nhất quán |
| Categories/suppliers/customers/employees | Quyền `*.view` / `*.manage` tương ứng | Các quyền dành riêng Admin vẫn được middleware áp dụng |
| Users / Roles / Reports / Activity | `user.manage` / `role.manage` / `report.view` / `activity.view` | Quyền nâng cao hiện có; không cho chỉnh role ngoài giới hạn |
| Notifications GET / `:id/read` / ghi quản trị | `notification.view` / `notification.manage` | Audience/target user; đọc được bản ghi mới được đánh dấu |
| Upload / Media / Profile | Session; quyền đọc ảnh theo loại | Sở hữu upload/avatar; kiểm tra PNG/JPEG; đổi recovery email cần mật khẩu |
| My orders / cancel / checkout | Session; checkout cần `product.view` | buyer_id thuộc user, giá từ server, idempotency, trạng thái Pending/Unpaid khi tự hủy |
| Dashboard / Search | Session; kiểm tra quyền cho từng phần dữ liệu | Dashboard hạn chế nếu thiếu report.view; tìm kiếm chỉ entity được phép |

## 3. Nguyên tắc bảo mật

- Deny by default đối với tài nguyên nội bộ.
- Không tin HTTP header danh tính chưa xác minh.
- Xác minh chữ ký và các claim của Access JWT.
- Không cho phép bỏ qua IAP qua URL origin.
- Backend tiếp tục kiểm tra RBAC/ABAC.
- Quyền truy cập được kiểm tra phía server.
- Không làm gián đoạn chức năng mua hàng công khai.
- Ghi log những quyết định từ chối truy cập.

## 4. Trạng thái Giai đoạn 1 — 23/10/2026

- Gate đã tích hợp tại `dispatch`, trước đọc body trong dispatch, throttle và transaction nghiệp vụ. API bắt buộc IAP thiếu/sai JWT bị từ chối trước cả truy vấn session.
- CONDITIONAL tra session Active/chưa hết hạn bằng một SELECT không BEGIN. Không tin email/role từ header. Employee/Admin thiếu JWT bị từ chối; JWT hợp lệ cần khớp email tài khoản. Truy vấn và phân quyền nghiệp vụ vẫn chạy trong transaction sau gate.
- Controller kiểm tra lại session/vai trò/email để chặn thay đổi giữa preflight và transaction.
- Production bắt buộc `ZERO_TRUST_ENABLED=true`, issuer HTTPS Cloudflare hợp lệ và AUD không rỗng; thiếu/sai cấu hình gây lỗi khởi động.
- Đã có unit test và integration test trên PGlite tạm. Xem [Giai đoạn 1: cấu hình, luồng và kiểm chứng](STAGE_1_IAP_GATE.md).
- Chưa kiểm chứng Cloudflare/Vercel/IdP thật; MFA và device posture chưa được backend xác nhận.

## 5. Tích hợp trình duyệt và kiểm chứng hiện tại

- Đã thêm alias `/workspace/api/*`, API verify qua cùng dispatch và luồng App chỉ tải workspace sau xác minh.
- API client phân biệt IAP với RBAC/CSRF/session; không lưu JWT trong trình duyệt, không theo URL redirect tùy ý và không replay thao tác ghi.
- Đã bổ sung JWKS/cache/rotation, routing, cookie, security helpers, API client và UI offline tests. [Log và manifest](evidence/2026-10-23/README.md).
