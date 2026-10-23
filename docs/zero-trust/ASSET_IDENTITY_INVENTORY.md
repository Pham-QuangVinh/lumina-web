# LUMINA — Danh mục tài sản và thông tin nhận dạng

Ngày lập: **23/10/2026**, múi giờ Asia/Saigon. Phiên bản: **1.0 — kiểm kê ban đầu từ repository**.

Mục tiêu: xác định tài sản cần bảo vệ, danh tính được phép tương tác, nơi lưu thông tin nhận dạng và các ranh giới truy cập để làm đầu vào cho [ma trận truy cập Zero Trust](ACCESS_MATRIX.md).

> Đây là bản kiểm kê ban đầu, giữ nguyên nhận định tại thời điểm lập. Phần IAP đã được triển khai sau bản kiểm kê này trong Giai đoạn 1; trạng thái mã và kiểm thử mới nhất nằm ở [STAGE_1_IAP_GATE.md](STAGE_1_IAP_GATE.md). Các dòng “chưa có middleware/xác minh JWT” bên dưới chỉ phản ánh mốc kiểm kê ban đầu.

## 1. Phạm vi và cách đọc

Tài liệu được lập từ mã nguồn, migration SQL, cấu hình mẫu và workflow tại workspace LUMINA; commit nền tại thời điểm rà soát là `1796bdb`. Nội dung phản ánh cả các file hiện có trong workspace, không chỉ các file đã commit.

**Chưa truy cập hệ thống đang chạy**, dashboard Vercel/Supabase/GitHub, SMTP hoặc database thực tế. Vì vậy, danh sách dưới đây là danh mục thành phần và loại danh tính được mã nguồn hỗ trợ; chưa phải danh sách tài khoản, máy chủ hay cấu hình production đã xác nhận. Không đọc hoặc đưa giá trị secret thực tế vào tài liệu này.

Quy ước trạng thái:

- **Có trong mã:** tìm thấy thành phần hoặc cơ chế trong repository; chưa xác nhận nó đang hoạt động trên production.
- **Theo cấu hình:** chỉ hoạt động khi có cấu hình hoặc chạy bước thiết lập tương ứng.
- **Thiết kế:** yêu cầu đã nêu trong tài liệu, chưa thấy triển khai trong mã được rà soát.
- **Cần xác minh:** phải kiểm kê thêm trên môi trường thực tế.

Phân loại dữ liệu dưới đây là đề xuất phục vụ quản lý nội bộ của dự án:

| Mức | Ý nghĩa | Ví dụ trong LUMINA |
| --- | --- | --- |
| Công khai | Được phép trả cho người chưa đăng nhập qua luồng công khai | Sản phẩm Active, giá bán, ảnh sản phẩm đã công bố, chính sách mua hàng |
| Nội bộ | Dữ liệu vận hành, cấu hình kỹ thuật không chứa credential | Tồn kho chi tiết, lịch sử kho, metadata migration |
| Nhạy cảm | Thông tin cá nhân, kinh doanh hoặc phân quyền | Địa chỉ giao hàng, hồ sơ nhân viên, giá vốn, báo cáo, log IP, vai trò |
| Bí mật xác thực | Giá trị dùng để đăng nhập, khôi phục hoặc truy cập dịch vụ | Mật khẩu, cookie phiên, reset token, database password, Storage key |

Mức quan trọng được đánh giá theo tác động nếu mất bí mật, bị sửa sai hoặc ngừng hoạt động. Chủ sở hữu ghi trong tài liệu là **vai trò phụ trách đề xuất**, chưa xác định cá nhân thực tế.

## 2. Kiến trúc và ranh giới truy cập

LUMINA là website bán hàng và quản lý cửa hàng thời trang: React/TypeScript ở frontend, Node.js/TypeScript theo MVC và service ở backend, PostgreSQL qua `pg`, Supabase Storage phía server. Cấu hình Vercel phục vụ frontend tĩnh và API Node.js Function; dự án cũng có HTTP server chạy local.

```mermaid
flowchart LR
    B[Trình duyệt: ẩn danh hoặc người dùng có phiên] --> F[Frontend React]
    F --> A[API Node.js: session, CSRF, RBAC và quyền sở hữu]
    A --> D[(PostgreSQL: schema lumina mặc định)]
    A --> S[Supabase private Storage]
    A -. Khi cấu hình SMTP .-> M[SMTP: email đặt lại mật khẩu]
    A -. Local không dùng Storage .-> U[Thư mục uploads]
    G[GitHub: mã nguồn và CI] -. Luồng triển khai được tài liệu mô tả .-> V[Vercel: frontend tĩnh và API Function]
```

Các ranh giới cần quản lý:

| Mã | Ranh giới | Kiểm soát thấy trong repository | Phần chưa xác nhận |
| --- | --- | --- | --- |
| TB-01 | Trình duyệt → API | Session cookie, kiểm tra Origin/CSRF cho luồng ghi, RBAC và kiểm tra sở hữu ở server | Cấu hình domain/TLS và hành vi trên deployment thực tế |
| TB-02 | API → PostgreSQL | Connection phía server, TLS khi bật `DATABASE_SSL`; production bắt buộc bật; script cấp runtime role riêng | Deployment có dùng đúng role, schema và CA hay không |
| TB-03 | API → Storage | SDK phía server; API kiểm tra quyền đọc ảnh; URL công khai riêng cho ảnh sản phẩm Active | Bucket thực tế có private và key được quản lý thế nào |
| TB-04 | API → SMTP → hộp thư | Reset token một lần; SMTP yêu cầu TLS khi production | Nhà cung cấp, tài khoản gửi và khả năng gửi mail thực tế |
| TB-05 | Người vận hành → GitHub/Vercel/Supabase | Có workflow CI và tài liệu triển khai | Thành viên, quyền quản trị, MFA, token và lịch sử thu hồi |
| TB-06 | IAP/IdP → vùng nội bộ dự kiến | `ACCESS_MATRIX.md` yêu cầu IAP, Access JWT và MFA cho vùng nhạy cảm | **Mới là thiết kế**; chưa thấy middleware IAP, xác minh Access JWT hoặc luồng MFA |

Nguồn: [controller API](../../backend/src/controllers/apiController.ts), [middleware](../../backend/src/middleware/security.ts), [database](../../backend/src/models/database.ts), [runtime](../../backend/src/config/runtime.ts), [Vercel](../../vercel.json), [server local](../../backend/src/server.ts), [hướng dẫn triển khai](../huong-dan-cau-hinh/03-VERCEL-GITHUB.md).

## 3. Danh mục tài sản ứng dụng, hạ tầng và vận hành

| Mã | Tài sản | Vị trí/định danh trong dự án | Dữ liệu hoặc chức năng cần bảo vệ | Mức quan trọng | Phụ trách đề xuất / trạng thái |
| --- | --- | --- | --- | --- | --- |
| AST-01 | Cửa hàng công khai | `frontend/src/components/lumina/storefront.tsx`; `/api/store/*` | Tính đúng đắn của sản phẩm, giá bán, ảnh và chính sách công khai | Cao | Chủ cửa hàng + frontend / Có trong mã |
| AST-02 | Giao diện khách mua và workspace | `frontend/src/App.tsx`, `shopping.tsx`, `customer-shopping.tsx`, `operations.tsx` | Mua hàng, hồ sơ và thao tác quản lý theo quyền | Cao | Nhóm phát triển / Có trong mã |
| AST-03 | Backend API và lớp kiểm soát truy cập | `backend/src/app.ts`, `controllers/`, `middleware/`, `services/`, `models/` | Xác thực, phân quyền, dữ liệu cá nhân và tính toàn vẹn nghiệp vụ | Rất cao | Backend + phụ trách bảo mật / Có trong mã |
| AST-04 | Điểm vào API trên Vercel | `api/index.ts`; rewrite `/api/:path*` trong `vercel.json` | Request API, IP từ nền tảng, cấu hình origin và khả năng phục vụ | Rất cao | Người vận hành / Theo cấu hình; cần xác minh deployment |
| AST-05 | Database PostgreSQL | `DATABASE_URL`, `DATABASE_SCHEMA` mặc định `lumina` | Toàn bộ bảng tại mục 4, transaction đơn hàng và tồn kho | Rất cao | Quản trị database / Theo cấu hình |
| AST-06 | Kho ảnh Supabase Storage | `SUPABASE_URL`, bucket mặc định `lumina-private`, object `uploads/<64-hex>.png` hoặc `.jpg` | Ảnh sản phẩm, avatar; phạm vi công khai phụ thuộc bản ghi tham chiếu | Cao | Người vận hành + backend / Theo cấu hình; production yêu cầu cấu hình Storage |
| AST-07 | Kho ảnh filesystem local | `UPLOADS_DIR`, mặc định `./uploads` | Ảnh upload khi không cấu hình cloud Storage | Cao | Người vận hành local / Theo cấu hình |
| AST-08 | Bí mật và cấu hình môi trường | `.env` theo hướng dẫn; environment variables Vercel; tên biến tại mục 7 | Credential dịch vụ, origin, database/schema, chế độ demo | Rất cao | Người vận hành / Có mẫu cấu hình; giá trị thật chưa kiểm kê |
| AST-09 | Dịch vụ gửi mail và hộp thư khôi phục | `backend/src/services/mailService.ts`; `SMTP_*` | Reset link, địa chỉ email nhận và quyền gửi mail | Rất cao | Người vận hành email / Tùy chọn, theo cấu hình |
| AST-10 | Repository và chuỗi build | Mã nguồn, `package.json`, `package-lock.json`, `.github/workflows/ci.yml`, `.github/dependabot.yml` | Tính toàn vẹn mã, dependencies, workflow và artifact build | Rất cao | Maintainer / Có trong mã; quyền repository cần xác minh |
| AST-11 | Domain, DNS, TLS và origin | `APP_ORIGIN`; domain Vercel/custom domain nếu có | Địa chỉ truy cập chính thức và kênh HTTPS | Rất cao | Người vận hành / Chưa xác định domain, DNS provider, chủ tài khoản thực tế |
| AST-12 | Công cụ quản trị dữ liệu | `backend/scripts/`, migration SQL, `runtime-role.ts`, `initializeService.ts` | Quyền đổi schema, seed/import dữ liệu, tạo Admin và runtime role | Rất cao | Quản trị database / Có trong mã; cần credential quản trị khi chạy |
| AST-13 | Nhật ký và bằng chứng kiểm thử | `activity_logs`; console server/Function; `docs/bao-ve/evidence/`; `scripts/security-evidence.mjs` | Truy vết tài khoản, IP, hành động, request ID và kết quả kiểm thử | Cao | Người vận hành + phụ trách bảo mật / Có trong mã; lưu giữ log thực tế chưa xác minh |
| AST-14 | Dữ liệu trong trình duyệt và file xuất | Cookie; bộ nhớ JS; `sessionStorage`; CSV tải về | Phiên, CSRF, giỏ hàng, khóa chống đặt trùng và dữ liệu nghiệp vụ xuất ra | Cao | Frontend + người sử dụng / Có trong mã |
| AST-15 | Backup và khả năng khôi phục | Database, ảnh, cấu hình cần khôi phục | Khôi phục đơn hàng, tài khoản, ảnh và cấu hình sau sự cố | Rất cao | Người vận hành / Cần xác minh; chưa xác định kho backup, lịch chạy hoặc kết quả restore |
| AST-16 | Tài nguyên font bên ngoài | CSS tải từ `fonts.googleapis.com`, font từ `fonts.gstatic.com` | Tính sẵn sàng giao diện và phụ thuộc mạng phía trình duyệt | Trung bình | Frontend / Có tham chiếu trong mã; không phải dịch vụ xác thực |

Nguồn bổ sung: [package](../../package.json), [CI](../../.github/workflows/ci.yml), [Dependabot](../../.github/dependabot.yml), [CSS](../../frontend/src/styles.css), [gitignore](../../.gitignore). Danh mục backup ở AST-15 là hạng mục cần kiểm kê, không phải xác nhận dự án đã có backup tự động.

## 4. Danh mục tài sản dữ liệu

Mã nguồn tạo **24 bảng**: 22 bảng trong migration 001, 1 bảng trong migration 003, và `schema_migrations` do migration runner tạo. Migration 002 bổ sung cột/liên kết, không tạo bảng mới. Đây là số bảng theo mã, chưa kiểm đếm database đang triển khai.

| Mã | Bảng | Dữ liệu/định danh chính | Phân loại đề xuất |
| --- | --- | --- | --- |
| DAT-01 | `users` | `id`, username, email, điện thoại, `employee_id`, trạng thái, avatar, `password_hash`, số lần sai, thời điểm khóa/đăng nhập | Nhạy cảm + bí mật xác thực dạng hash |
| DAT-02 | `roles` | `id`, tên `Admin`, `Employee`, `Guest` khi khởi tạo | Nhạy cảm: chính sách truy cập |
| DAT-03 | `permissions` | `id`, tên quyền nghiệp vụ | Nhạy cảm: chính sách truy cập |
| DAT-04 | `user_roles` | Liên kết `user_id` ↔ `role_id` | Nhạy cảm: cấp quyền người dùng |
| DAT-05 | `role_permissions` | Liên kết `role_id` ↔ `permission_id` | Nhạy cảm: cấp quyền theo vai trò |
| DAT-06 | `sessions` | `token_hash`, `user_id`, `csrf`, `expires_at` | Bí mật xác thực và liên kết danh tính |
| DAT-07 | `password_reset_tokens` | `token_hash`, `user_id`, `expires_at`, `used` | Bí mật xác thực dạng hash; dữ liệu khôi phục |
| DAT-08 | `employees` | Họ tên, email, điện thoại, ngày sinh, địa chỉ, phòng ban, chức vụ, ngày vào làm, avatar, trạng thái | Nhạy cảm: hồ sơ nhân sự |
| DAT-09 | `customers` | `id`, `user_id` nếu có, tên, email, điện thoại, địa chỉ | Nhạy cảm: thông tin khách hàng |
| DAT-10 | `suppliers` | Tên nhà cung cấp, người liên hệ, điện thoại, email, địa chỉ, trạng thái | Nhạy cảm: đối tác và liên hệ |
| DAT-11 | `categories` | Tên và mô tả danh mục | Nội bộ; tên danh mục có thể được công bố kèm sản phẩm |
| DAT-12 | `products` | SKU, mô tả, giá bán, **giá vốn**, nhà cung cấp, ảnh, trạng thái | Hỗn hợp: trường công khai và thông tin kinh doanh nhạy cảm |
| DAT-13 | `product_variants` | Product ID, SKU biến thể, size, màu | Hỗn hợp: trường công khai và quan hệ nội bộ |
| DAT-14 | `inventory` | Variant ID, số lượng chính xác, ngưỡng cảnh báo | Nội bộ; luồng công khai chỉ trả tình trạng có hàng |
| DAT-15 | `inventory_transactions` | Biến thể, hành động, số lượng, `employee_id`, ghi chú, thời gian | Nội bộ + liên kết danh tính thao tác |
| DAT-16 | `orders` | Mã đơn, customer/buyer/creator, tiền, trạng thái, phương thức thanh toán, bản chụp thông tin giao hàng, checkout key/fingerprint | Nhạy cảm: giao dịch và thông tin cá nhân |
| DAT-17 | `order_items` | Order ID, variant ID, số lượng, giá tại lúc đặt | Nhạy cảm: chi tiết giao dịch |
| DAT-18 | `notifications` | Tiêu đề/nội dung, `audience`, `target_user_id` nếu có | Theo nội dung; có thể chứa dữ liệu đơn hàng/danh tính |
| DAT-19 | `notification_reads` | `user_id`, `notification_id` | Nhạy cảm: trạng thái đọc gắn người dùng |
| DAT-20 | `uploaded_media` | URL nội bộ, `user_id` người upload, thời gian | Nhạy cảm: metadata sở hữu ảnh |
| DAT-21 | `activity_logs` | User ID, hành động, tài nguyên, IP, thời gian | Nhạy cảm: nhật ký kiểm toán |
| DAT-22 | `rate_limits` | Khóa giới hạn theo hành động/IP, số lần, cửa sổ thời gian | Nội bộ + dữ liệu IP trong khóa |
| DAT-23 | `settings` | Cặp khóa/giá trị; mã khởi tạo ghi `seeded` | Nội bộ; cần rà soát nội dung thực tế trước khi công bố |
| DAT-24 | `schema_migrations` | Tên migration, SHA-256 checksum, thời gian áp dụng | Nội bộ; toàn vẹn schema |

Nguồn: [migration 001](../../database/migrations/001_initial.sql), [migration 002](../../database/migrations/002_customer_checkout.sql), [migration 003](../../database/migrations/003_media_ownership.sql), [migration runner](../../backend/src/models/migrate.ts).

Các liên kết danh tính cần giữ rõ khi quản lý dữ liệu:

- `users.id` là định danh tài khoản ứng dụng. `users.employee_id` nối đến hồ sơ nhân sự; hồ sơ `employees` không tự cấp quyền đăng nhập.
- `customers.user_id` nối hồ sơ khách mua với tài khoản và có unique index. Hồ sơ khách do nội bộ quản lý có thể không gắn tài khoản.
- `orders.buyer_id` xác định chủ sở hữu đơn mua; `customer_id` chỉ hồ sơ khách; `created_by` ghi người tạo. Không dùng ba trường này thay thế nhau khi kiểm tra quyền.
- Dù tên cột là `inventory_transactions.employee_id`, khóa ngoại của nó trỏ đến **`users.id`**, không phải `employees.id`.
- `notifications.target_user_id` xác định thông báo cá nhân; `audience` dùng cho thông báo theo nhóm khi không có target. Admin không được tự động đọc thông báo target của người khác qua truy vấn danh sách.
- File ảnh nằm ngoài database; `uploaded_media.url`, `products.image`, `users.avatar`, `employees.avatar` là các tham chiếu dùng trong kiểm tra quyền đọc.

Checkout khách mua hiện là COD; API quản lý nội bộ có nhãn `Cash`, `Bank Transfer`, `Card`. Chưa thấy tích hợp cổng thanh toán hoặc nơi lưu thông tin số thẻ trong mã được rà soát; các nhãn này không chứng minh có thanh toán online.

Nguồn liên kết/quyền: [shopping model](../../backend/src/models/shoppingModel.ts), [catalog model](../../backend/src/models/catalogModel.ts), [media model](../../backend/src/models/mediaModel.ts), [business service](../../backend/src/services/businessService.ts).

## 5. Danh mục danh tính và chủ thể liên quan

| Mã | Loại danh tính/chủ thể | Nguồn/định danh | Xác thực và phạm vi hiện thấy | Trạng thái kiểm kê |
| --- | --- | --- | --- | --- |
| ID-01 | Người truy cập ẩn danh | Không có `users.id`/session hợp lệ | Xem `/api/store/*`; gọi bootstrap; gửi yêu cầu login/register/forgot/reset | Có trong mã; không phải role `Guest` |
| ID-02 | Khách mua có tài khoản — `Guest` | `users` + `user_roles`; seed role ID 3 | Username/email + mật khẩu; session. Mặc định có `product.view`, `notification.view`; xem/hủy đơn của mình, sửa hồ sơ của mình | Có trong mã; chưa xác định số tài khoản thật |
| ID-03 | Nhân viên — `Employee` | `users`; seed role ID 2; có thể liên kết `employees` | Session; quyền nghiệp vụ theo role; mặc định xem sản phẩm/danh mục/khách, vận hành kho/đơn, xem thông báo | Có trong mã; danh sách và quyền thực tế cần xác minh |
| ID-04 | Quản trị viên ứng dụng — `Admin` | `users`; seed role ID 1 | Session; nhánh `authorize` cho Admin đi qua kiểm tra permission. Quản lý tài khoản, vai trò, nhân sự, báo cáo và log | Có trong mã; chủ tài khoản thật cần xác minh |
| ID-05 | Hồ sơ nhân viên/khách/nhà cung cấp | `employees`, `customers`, `suppliers` | Là chủ thể dữ liệu nghiệp vụ; tự có bản ghi không đồng nghĩa có tài khoản đăng nhập | Có trong mã; cần phân biệt với ID-02–04 |
| ID-06 | Tài khoản khởi tạo/demo | `INIT_ADMIN_*`; `DEMO_MODE`, `DEMO_PASSWORD`; seed services | Khởi tạo Admin hoặc dữ liệu demo. Runtime cấm `DEMO_MODE=true` khi production | Theo cấu hình; không ghi mật khẩu/demo account thật tại đây |
| ID-07 | Danh tính dịch vụ database runtime | Role dự kiến `lumina_app`; username trong `DATABASE_URL` | Password trong connection phía server; SQL theo schema; script cấp quyền bảng và policy `server_only` | Có script; chưa xác nhận role thực tế được sử dụng |
| ID-08 | Danh tính quản trị database/migration | Connection quản trị dùng lúc migrate/seed/db:role | Quyền DDL, tạo/cấp role, khởi tạo dữ liệu; cần tách khỏi runtime | Theo hướng dẫn; chủ sở hữu và credential thật cần xác minh |
| ID-09 | Danh tính dịch vụ Storage | `SUPABASE_STORAGE_KEY` + project URL | Server secret hoặc legacy service_role key theo mẫu; backend dùng SDK đọc/ghi bucket | Theo cấu hình; phạm vi/quản lý key thực tế cần xác minh |
| ID-10 | Danh tính gửi email | `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | SMTP gửi email khôi phục; hộp thư nhận của user là kênh nhận reset link | Tùy chọn; chưa xác định tài khoản/nhà cung cấp |
| ID-11 | Danh tính quản trị nền tảng | Thành viên GitHub, Vercel, Supabase; tài khoản DNS/SMTP nếu có | Quyền ngoài ứng dụng: sửa mã, deploy, cấu hình secret, quản trị dữ liệu/domain | Cần xác minh toàn bộ danh sách, quyền, MFA và người phụ trách |
| ID-12 | Danh tính tự động hóa | GitHub Actions, Dependabot; tích hợp GitHub–Vercel nếu được kết nối | Workflow khai báo `contents: read`; chạy build/test/audit. Chưa thấy bước deploy trong workflow CI | Có cấu hình CI; kết nối deploy và token thực tế cần xác minh |
| ID-13 | Danh tính IAP/IdP dự kiến | Chưa xác định IdP, issuer, audience hoặc subject | Dự kiến xác minh Access JWT và MFA theo `ACCESS_MATRIX.md` | Thiết kế; chưa có ánh xạ đến `users.id` |

Nguồn: [khởi tạo](../../backend/src/services/initializeService.ts), [quyền mặc định](../../backend/src/services/demoSeedService.ts), [xác thực](../../backend/src/services/authService.ts), [runtime role](../../backend/scripts/runtime-role.ts), [CI](../../.github/workflows/ci.yml), [mẫu môi trường](../../.env.example).

### 5.1. Quyền mặc định và giới hạn vai trò

Mã khởi tạo định nghĩa **23 tên quyền**. Đây là baseline khi seed/khởi tạo; không khẳng định database hiện tại giữ nguyên các gán quyền này.

| Vai trò | Quyền mặc định |
| --- | --- |
| `Guest` | `product.view`, `notification.view` |
| `Employee` | `product.view`, `category.view`, `inventory.view`, `inventory.edit`, `order.view`, `order.create`, `order.edit`, `customer.view`, `notification.view` |
| `Admin` | Toàn bộ 23 quyền khởi tạo; có nhánh đặc quyền trong `authorize` |

11 quyền được middleware dành cho Admin: `employee.view`, `employee.manage`, `user.manage`, `role.manage`, `report.view`, `activity.view`, `supplier.view`, `supplier.manage`, `category.manage`, `customer.manage`, `notification.manage`.

API cập nhật quyền chỉ cho chỉnh role ID 2–3; loại quyền dành riêng Admin và giới hạn `Guest` vào hai quyền nêu trên. Thêm/bớt quyền trong UI không thay thế các giới hạn ở middleware. Database có bảng liên kết nhiều-nhiều `user_roles`, nhưng luồng quản trị thay gán role bằng một role và session trả về một trường `role`; cần quy ước rõ nếu tương lai hỗ trợ nhiều role cho một người.

**Tài khoản Supabase Dashboard không phải tài khoản đăng nhập LUMINA.** Ứng dụng dùng session riêng, không dùng Supabase Auth cho luồng đăng nhập đang có. `anon`/`authenticated` là các role nền tảng bị script hardening thu hồi quyền vào schema, không phải vai trò khách mua/nhân viên của LUMINA.

### 5.2. Vòng đời tài khoản và phiên

| Bước | Hành vi đã thấy trong mã | Nguồn |
| --- | --- | --- |
| Đăng ký | Tạo `users.status='Pending'`, gán role `Guest`, thông báo cho Admin; trả thông điệp công khai không phân biệt định danh đã tồn tại | [auth service](../../backend/src/services/authService.ts), [auth model](../../backend/src/models/authModel.ts) |
| Duyệt/cấp quyền | Admin quản lý user và role; tài khoản cần `Active` để đăng nhập và tiếp tục dùng session | [catalog service](../../backend/src/services/catalogService.ts), [security model](../../backend/src/models/securityModel.ts) |
| Đăng nhập | Username hoặc email không phân biệt hoa thường; kiểm tra mật khẩu, trạng thái, khóa tạm. Sai đến ngưỡng 5 lần đặt khóa 15 phút; có rate limit theo IP | [auth model](../../backend/src/models/authModel.ts), [database request transaction](../../backend/src/models/database.ts) |
| Duy trì phiên | Token ngẫu nhiên 32 byte; lưu hash SHA-256 trong DB; phiên 8 giờ hoặc 30 ngày khi remember; truy vấn lại user Active và quyền từ DB | [middleware](../../backend/src/middleware/security.ts), [security model](../../backend/src/models/securityModel.ts) |
| Đổi mật khẩu | Kiểm tra mật khẩu hiện tại; đổi hash, xóa các phiên khác, vô hiệu token reset | [auth service](../../backend/src/services/authService.ts) |
| Quên/reset mật khẩu | Token 15 phút, lưu hash, dùng một lần; reset thành công xóa toàn bộ session và vô hiệu token reset của user | [auth service](../../backend/src/services/authService.ts), [auth model](../../backend/src/models/authModel.ts) |
| Đổi email khôi phục | Yêu cầu mật khẩu hiện tại; vô hiệu token reset cũ và các phiên khác | [profile service](../../backend/src/services/profileService.ts) |
| Thu hồi | Logout xóa phiên hiện tại; quản trị cập nhật user/role xóa session và vô hiệu token reset; DELETE user thực hiện vô hiệu hóa tài khoản | [auth service](../../backend/src/services/authService.ts), [catalog service](../../backend/src/services/catalogService.ts) |

Lưu ý: vô hiệu hồ sơ `employees` và vô hiệu tài khoản `users` là hai thao tác khác nhau. Truy vấn session kiểm tra `users.status`; chưa thấy điều kiện tự khóa tài khoản theo `employees.status`. Quy trình nhân sự cần kiểm kê và xử lý cả hai bản ghi nếu có liên kết.

## 6. Danh mục bề mặt API và điều kiện nhận dạng

Tiền tố chung: `/api`. Bảng mô tả các nhánh nghiệp vụ trong controller/service; không phải khẳng định mọi route đã được kiểm thử trực tiếp. Với các luồng ghi có session, backend còn kiểm tra CSRF. Nhóm bám theo `ACCESS_MATRIX.md`; `shop-policy` được ghi thêm vì có trong mã.

| Nhóm | Route / phương thức nghiệp vụ | Điều kiện hiện tại và dữ liệu liên quan |
| --- | --- | --- |
| PUBLIC | `GET /store/products`, `/store/products/:id` | Không cần session; chỉ sản phẩm Active, trường công khai; không trả giá vốn, nhà cung cấp, tồn kho chính xác |
| PUBLIC | `GET /store/media/:key` | Không cần session; chỉ ảnh đang được sản phẩm Active tham chiếu |
| PUBLIC | `GET /store/policy` | Phí ship, ngưỡng miễn phí, email/điện thoại hỗ trợ theo cấu hình |
| PUBLIC | `GET /bootstrap` | Không bắt đăng nhập; user rỗng nếu không có phiên; có phiên thì trả hồ sơ/quyền/CSRF cùng cờ demo; response không cache |
| AUTH | `POST /auth/login`, `/auth/register`, `/auth/forgot`, `/auth/reset` | Không cần phiên đã đăng nhập; kiểm tra Origin, dữ liệu, rate limit và mật khẩu/token theo hành động |
| AUTH | `POST /auth/logout`, `/auth/change-password` | Cần session; CSRF; đổi mật khẩu cần mật khẩu hiện tại |
| CUSTOMER | `GET /checkout/address`, `POST /checkout/quote`, `POST /checkout` | Address gắn `user.id`; quote/đặt hàng cần `product.view`; server tính lại giá/kho, kiểm tra quote và khóa chống đặt trùng theo buyer |
| CUSTOMER | `GET /my-orders`, `/my-orders/:id`; `POST /my-orders/:id/cancel` | Session và `buyer_id=user.id`; tự hủy chỉ khi Pending + Unpaid; không chỉ dành riêng role Guest |
| CUSTOMER | `GET`, `PUT /profile` | Chỉ user hiện tại; không nhận ID user khác; đổi email cần xác minh mật khẩu |
| SHARED | `GET /shop-policy` | Chính sách giống luồng public nhưng route này yêu cầu session |
| SHARED | `GET /products[/:id]` | `product.view`; Guest chỉ Active, bỏ giá vốn/nhà cung cấp/tồn kho chi tiết |
| SHARED → ghi nội bộ | `POST /products`; `PUT`, `DELETE /products/:id`; `POST /products/:id/variants` | Lần lượt `product.create`, `product.edit`, `product.delete`; thêm biến thể cần `product.edit` |
| SHARED | `GET /notifications[/:id]`; `POST /notifications/:id/read` | `notification.view`; lọc theo target hoặc audience; đánh dấu đọc cho user hiện tại |
| SHARED → ghi nhạy cảm | `POST /notifications`; `PUT`, `DELETE /notifications/:id` | `notification.manage`, bị giới hạn Admin |
| SHARED | `GET /media/:key` | Session và kiểm tra: Admin, upload của mình, avatar của mình hoặc quyền xem bản ghi cha; tên file ngẫu nhiên không thay kiểm tra quyền |
| SHARED | `POST /upload` | Session + CSRF; không đòi quyền quản lý sản phẩm; kiểm tra PNG/JPEG, tối đa 2 MB, xử lý lại bằng Sharp, ghi người sở hữu và audit |
| SHARED | `GET /search` | Session; kết quả từng entity phụ thuộc quyền xem tương ứng |
| SHARED | `GET /dashboard` | Session; bản giới hạn khi thiếu `report.view`, bản đầy đủ khi có quyền báo cáo |
| INTERNAL | `GET /inventory`, `/inventory/history`; `POST /inventory` | `inventory.view` hoặc `inventory.edit` theo thao tác |
| INTERNAL | `GET /orders[/:id]`; `POST /orders`; `PUT /orders/:id`, `/orders/:id/items` | `order.view`, `order.create`, `order.edit`; là luồng quản lý đơn, tách với `/my-orders` |
| INTERNAL | `GET /categories[/:id]`; `POST /categories`; `PUT`, `DELETE /categories/:id` | Đọc: `category.view`; ghi: `category.manage` dành Admin |
| INTERNAL | `GET /customers[/:id]`; `POST /customers`; `PUT`, `DELETE /customers/:id` | Đọc: `customer.view`; ghi: `customer.manage` dành Admin |
| INTERNAL | `GET /suppliers[/:id]`, `/employees[/:id]`; POST/PUT/DELETE tương ứng | `supplier.view/manage`, `employee.view/manage`; middleware dành cả quyền đọc/ghi này cho Admin |
| SENSITIVE | `GET /users[/:id]`; POST/PUT/DELETE tương ứng | `user.manage`; nhánh danh sách không trả password hash; ghi có thể đổi trạng thái/role/mật khẩu |
| SENSITIVE | `GET`, `PUT /roles` | `role.manage`; chỉnh gán quyền theo giới hạn role ở mục 5.1 |
| SENSITIVE | `/activity` | `activity.view`; nhánh controller hiện chưa ràng buộc riêng method, chỉ đọc log; vẫn chịu kiểm tra method/CSRF chung |
| SENSITIVE | `GET /reports` | `report.view`; báo cáo chứa doanh thu, khách hàng và dữ liệu kho |

Ngoài `/api`: server Node local có `/healthz` thực hiện `SELECT 1`, không yêu cầu session tại nhánh này. Chưa thấy khai báo route health tương ứng trong adapter Vercel.

**Chưa có IAP/MFA trong các điều kiện hiện tại ở bảng trên.** Việc gán nhóm INTERNAL/SENSITIVE mô tả hướng áp dụng chính sách, không có nghĩa lớp IAP đã hoạt động. Route dùng chung cần phân loại theo cả phương thức, quyền và bản ghi đích khi triển khai IAP.

Nguồn: [ngữ pháp route](../../backend/src/config/apiPath.ts), [controller](../../backend/src/controllers/apiController.ts), [catalog service](../../backend/src/services/catalogService.ts), [shopping service](../../backend/src/services/shoppingService.ts), [store model](../../backend/src/models/storeModel.ts), [media service](../../backend/src/services/mediaService.ts), [business service](../../backend/src/services/businessService.ts).

## 7. Danh mục thông tin xác thực, bí mật và thuộc tính nhận dạng

Chỉ ghi tên, dạng lưu và phạm vi sử dụng; không điền giá trị thật vào file Markdown.

| Mã | Thông tin | Nơi lưu/đi qua theo mã và hướng dẫn | Vòng đời / điểm cần quản lý |
| --- | --- | --- | --- |
| SEC-01 | Username, email, `users.id`, role/permissions | PostgreSQL; một phần trả qua bootstrap/profile | `users.id` liên kết nội bộ; email là định danh đăng nhập và kênh khôi phục; đổi email yêu cầu mật khẩu hiện tại |
| SEC-02 | Mật khẩu người dùng và `password_hash` | Mật khẩu đầu vào qua request; DB chỉ lưu hash PBKDF2-SHA256 có salt | Hash mới 600.000 vòng; hỗ trợ hash legacy 100.000 vòng và nâng cấp khi login; đăng ký/đổi thông thường tối thiểu 8 ký tự, Admin khởi tạo tối thiểu 12 |
| SEC-03 | Cookie `lumina_session` | Trình duyệt → API; DB lưu `sessions.token_hash` SHA-256 | HttpOnly, SameSite=Lax, Secure nếu URL request HTTPS; hạn 8 giờ/30 ngày tại server; logout/thu hồi xóa phiên |
| SEC-04 | CSRF token | `sessions.csrf`; bootstrap/profile trả trong dữ liệu user; frontend giữ trong biến JS, gửi `X-CSRF-Token` khi ghi | Gắn phiên; không coi là mật khẩu hoặc danh tính độc lập |
| SEC-05 | Token reset mật khẩu | Reset link qua SMTP; DB lưu hash, hạn dùng và cờ used | 15 phút, một lần; demo có thể trả reset URL nhưng runtime cấm demo ở production |
| SEC-06 | Database credential | `DATABASE_URL` phía server: `.env` theo hướng dẫn hoặc môi trường Vercel | Tách credential runtime khỏi quản trị; chưa xác minh lịch đổi mật khẩu và role đang dùng |
| SEC-07 | Storage credential | `SUPABASE_STORAGE_KEY` phía server | Có thể là server secret hoặc service_role key; chưa xác minh phạm vi thực tế và lịch xoay vòng; không đưa vào frontend/`VITE_*` |
| SEC-08 | SMTP credential và danh tính gửi | `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` ở server | Tùy chọn; cần xác minh chủ tài khoản, quyền gửi và thu hồi |
| SEC-09 | Secret khởi tạo/demo | `INIT_ADMIN_PASSWORD`, `INIT_RUNTIME_PASSWORD`, `DEMO_PASSWORD` | Dùng cho thiết lập/demo theo hướng dẫn; mẫu production không đưa các secret khởi tạo này lên Vercel |
| SEC-10 | CA/cấu hình TLS database | `DATABASE_CA_PEM`, `DATABASE_CA_FILE`, `DATABASE_SSL` | CA công khai không phải private key; dùng để xác minh server DB. `pg` đặt `rejectUnauthorized:true` khi bật SSL |
| SEC-11 | Thuộc tính IP và request ID | Adapter Vercel dùng `ipAddress(request)`; local dùng địa chỉ socket; `dispatch` thay header IP nội bộ; request ID trả trong response/log | Dùng rate limit/truy vết; IP không thay session hoặc danh tính người dùng; không tin header IP do client tự gửi |
| SEC-12 | Thuộc tính sở hữu | `buyer_id`, `customers.user_id`, `uploaded_media.user_id`, notification target; user ID trong khóa browser storage | Quyết định phía server dựa user của phiên; tên khóa browser storage không tạo quyền đọc/ghi server |
| SEC-13 | Token/quyền quản trị nền tảng | GitHub/Vercel/Supabase/DNS/SMTP ngoài phạm vi mã | Chưa xác định có PAT, deploy token hay service account nào; không suy ra từ việc có workflow |

Browser storage hiện thấy: `lumina.cart.v1.<owner>` lưu giỏ hàng; `lumina.checkout.v1.<user.id>` lưu danh sách biến thể/số lượng và idempotency key. Thông tin giao hàng của form nằm trong state/bộ nhớ frontend và gửi lên API; không thấy đoạn này lưu địa chỉ vào hai khóa sessionStorage trên. CSV được tạo trong trình duyệt từ dữ liệu đã tải và có thể tồn tại ngoài ứng dụng sau khi người dùng tải về.

Nguồn: [middleware](../../backend/src/middleware/security.ts), [validation](../../backend/src/services/validation.ts), [API client/CSV](../../frontend/src/lib/client.ts), [giỏ hàng](../../frontend/src/lib/cart.ts), [checkout UI](../../frontend/src/components/lumina/customer-shopping.tsx), [adapter Vercel](../../api/index.ts), [mẫu local](../../.env.example), [mẫu production](../../.env.vercel.example).

## 8. Điểm cần lưu ý khi dùng danh mục cho Zero Trust

1. **Không gộp ẩn danh với `Guest`.** Guest có tài khoản, trạng thái và phiên; storefront công khai không cần phiên.
2. **Không coi một path là một mức quyền duy nhất.** `/products`, `/notifications`, `/media`, `/upload`, `/dashboard`, `/bootstrap` có hành vi phụ thuộc thao tác, session hoặc dữ liệu. Đặc biệt bootstrap là route công khai nhưng có thể trả dữ liệu người đang đăng nhập.
3. **RLS hiện không phân tách từng khách mua tại database.** Script tạo policy `server_only` với `USING (true)`/`WITH CHECK (true)` cho role backend. Quyền sở hữu đơn/ảnh/thông báo vẫn do API quyết định. Cần xác minh script đã chạy và backend dùng đúng runtime role.
4. **Tài khoản Admin ứng dụng và quản trị nền tảng là các danh tính khác nhau.** Kiểm kê và thu hồi riêng quyền trên ứng dụng, repository, hosting, database, Storage, SMTP và DNS.
5. **Origin check chưa chứng minh đã chống bypass IAP.** Mã có kiểm tra origin và xây dựng URL request theo adapter; chưa có IAP để kiểm chứng đường vào trực tiếp Vercel/custom origin. Cần khảo sát tất cả hostname và đường truy cập khi triển khai lớp này.
6. **Chưa có bằng chứng MFA, IdP, thiết bị tin cậy hoặc xác minh Access JWT đang hoạt động.** Các thuộc tính này thuộc kế hoạch trong `ACCESS_MATRIX.md`; không đưa vào cột kiểm soát hiện hành.

Nguồn: [runtime role](../../backend/scripts/runtime-role.ts), [dispatch](../../backend/src/app.ts), [request URL](../../backend/src/config/requestUrl.ts), [adapter](../../api/index.ts), [ma trận thiết kế](ACCESS_MATRIX.md).

## 9. Danh sách cần hoàn thiện trên môi trường thực tế

Các mục này là bước tiếp theo của kiểm kê, không phải kết luận đã có lỗ hổng. Khi bổ sung chỉ ghi định danh quản lý hoặc đường dẫn đến kho secret an toàn, không ghi giá trị credential.

| Ưu tiên | Mục cần bổ sung | Kết quả cần ghi nhận | Phụ trách đề xuất |
| --- | --- | --- | --- |
| P1 | Xác định môi trường và tài sản triển khai | Tên/ID project Vercel, Supabase; domain chính, URL origin/preview, schema/bucket; liên kết AST tương ứng | Người vận hành |
| P1 | Chỉ định chủ sở hữu | Người chịu trách nhiệm nghiệp vụ/kỹ thuật cho từng AST; người thay thế khi thu hồi hoặc sự cố | Chủ dự án |
| P1 | Kiểm kê tài khoản và đặc quyền | Số tài khoản theo role/trạng thái; danh sách người giữ Admin; thành viên/quyền nền tảng; tài khoản cũ cần xử lý | Admin + người vận hành |
| P1 | Xác nhận danh tính dịch vụ | DB đang dùng role nào, quyền thực tế; Storage key loại nào/phạm vi; SMTP có hoạt động; secret có tách production/preview | Quản trị database + người vận hành |
| P1 | Xác định trạng thái IAP/IdP/MFA | Chọn IdP nếu triển khai; issuer/audience, claim ánh xạ user; phạm vi route; cơ chế bảo vệ origin; bằng chứng kiểm tra | Phụ trách bảo mật |
| P2 | Kiểm kê phiên và vòng đời danh tính | Chính sách tài khoản nhân viên nghỉ việc; phiên quá hạn, token reset cũ, hồ sơ không còn tài khoản; lịch thu hồi/đổi secret | Admin + backend |
| P2 | Kiểm kê dữ liệu thật và thời hạn lưu | Dung lượng/số bản ghi, dữ liệu demo lẫn thật, nơi xuất CSV, thời hạn lưu PII/log/upload; quyền xử lý bản sao | Chủ dữ liệu + quản trị database |
| P2 | Sao lưu và khôi phục | Vị trí backup DB/ảnh, quyền truy cập, lịch thực hiện, thời gian lưu, lần restore thử gần nhất | Người vận hành |
| P2 | Đối chiếu quyền và log trên deployment | RBAC/quyền sở hữu thực tế; log từ chối, nơi tập trung log, thời hạn lưu, ai xem được log | Backend + phụ trách bảo mật |
| P3 | Chuỗi cung ứng và dịch vụ ngoài | Quyền cài đặt GitHub–Vercel, automation token, dependencies, font và dịch vụ mới phát sinh | Maintainer |

Quy tắc cập nhật: rà soát lại khi thêm API, bảng/cột thông tin cá nhân, role/quyền, tích hợp dịch vụ, secret, domain hoặc thay đổi nhân sự có quyền quản trị. Mỗi lần cập nhật ghi ngày, người phụ trách, tài sản/danh tính bị ảnh hưởng và bằng chứng đối chiếu.

## 10. Kết quả rà soát của phiên bản này

- Đã đối chiếu thành phần ứng dụng, schema 24 bảng, ba vai trò, quyền mặc định, vòng đời xác thực, các nhóm API và cấu hình mẫu liên quan.
- Đã phân biệt cơ chế trong mã, tính năng phụ thuộc cấu hình và kế hoạch IAP/MFA; các mục chưa biết được đánh dấu để tiếp tục kiểm kê.
- Chỉ tạo tài liệu; không thay đổi mã ứng dụng, dữ liệu, quyền hoặc cấu hình triển khai. Không kết nối database, chạy migration/seed, kiểm thử API hay kiểm thử bảo mật trong phiên kiểm kê này.
