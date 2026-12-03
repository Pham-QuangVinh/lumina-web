# Giai đoạn 1 — Audit dự án LUMINA trước Security Monitoring

**Ngày khảo sát:** 02/12/2026, múi giờ Asia/Saigon.  
**Phạm vi:** khảo sát repository và kiểm tra local không dùng database; chưa thiết kế chi tiết, chưa triển khai Security Monitoring.  
**Kết luận:** có nền tảng kiểm soát truy cập và nhật ký hoạt động để tái sử dụng, nhưng chưa có hệ thống Security Monitoring hoàn chỉnh. Phần lớn quyết định từ chối của Zero Trust/RBAC chưa được lưu thành sự kiện có cấu trúc trong database. Kết luận này dựa trên mã nguồn hiện có, không phải kết quả xác minh production.

## 0. Phương pháp, baseline và giới hạn

### 0.1. Workspace được kiểm tra

| Thuộc tính | Kết quả quan sát |
| --- | --- |
| Root | `D:\2026-2027\TLCN\InterWeb\lumina-mvc-vercel` |
| Branch | `research/zero-trust` |
| HEAD | `60490470bd8e5040c0587c906e1757399627a94e` |
| Working tree trước audit | 4 đường dẫn modified, 90 đường dẫn deleted; chưa sạch |
| Modified có sẵn | `README.md`, `backend/src/controllers/apiController.ts`, `package.json`, `package-lock.json` |
| Deleted có sẵn | Các tài liệu/ảnh/bằng chứng cũ dưới `docs/`; không khôi phục trong audit |
| Runtime local | Node `v24.16.0`, npm `11.13.0` |
| Thay đổi được phép | Chỉ tạo thư mục `docs/security-monitoring/` và báo cáo này |

Bằng chứng baseline: `Get-Location`, `git branch --show-current`, `git rev-parse HEAD`, `git status --porcelain=v1`, `node --version`, `npm.cmd --version`. Audit đọc working tree hiện tại, không mặc định nó trùng HEAD. Không checkout branch, reset hoặc ghi đè thay đổi có sẵn. Các đường dẫn source ở cuối báo cáo trỏ tới vị trí của working tree tại thời điểm khảo sát.

Đã lập fingerprint SHA-256 trong bộ nhớ cho 111 file hiện hữu thuộc phạm vi kiểm tra, loại trừ file môi trường/secret. Fingerprint chỉ dùng so sánh trước/sau, không tạo manifest phụ trong repository.

### 0.2. Cách khảo sát

- Dùng `rg --files` để lập inventory; tìm xuyên backend/frontend/API/Worker/schema/scripts/tests/CI theo logging, authentication, authorization, notification, exception, correlation và các cơ chế tương đương.
- Đọc chuỗi gọi từ entry point đến policy/gate/controller/service/model; đối chiếu schema SQL, grants/RLS, UI và assertion trong test. Đây là source review, không phải chứng nhận từng dòng mã an toàn.
- Loại trừ `node_modules`, `dist`, `build`, `.vercel`, `.git`, ảnh upload và dữ liệu generated không cần thiết khỏi khảo sát source. Compiler có đọc type declarations trong dependencies cho typecheck, không quét chúng như mã ứng dụng.
- Không đọc nội dung `.env*`, `.dev.vars*`, private key hoặc chứng chỉ; chỉ phân tích tên biến và logic sử dụng trong source. Không chạy script setup Worker vì script này đọc/ghi cấu hình riêng.
- Kiểm tra tài liệu chuẩn bằng nguồn NIST/OWASP/Cloudflare chính thức, dùng làm tiêu chí tham chiếu; không dùng tài liệu bên ngoài để xác nhận cấu hình riêng của dự án.

### 0.3. Phân biệt bằng chứng

| Nhãn | Ý nghĩa |
| --- | --- |
| Xác nhận từ source | Có cấu trúc/hàm/query/config cụ thể trong working tree |
| Suy luận từ source | Hệ quả dự kiến của luồng code; chưa tái hiện bằng integration test |
| Người dùng cung cấp | Kết quả B1–B6, SSO/MFA/posture và các HTTP status nêu trong yêu cầu |
| Chưa xác minh thực tế | Cloudflare/Vercel/Supabase đang chạy, policy, grants, log retention, deployment |

Không có connector quản trị Cloudflare/Vercel/Supabase phù hợp được cung cấp trong phiên này. Không đăng nhập dashboard, gọi database, thu thập log tài khoản hoặc gửi request thử vào hai URL production. Google SSO, Authenticator MFA, Firewall/Antivirus/OS/Gateway và kết quả B1–B6 được ghi nhận là ngữ cảnh người dùng cung cấp, không được chuyển thành PASS của audit này.

## 1. Kiến trúc thực tế từ repository

### 1.1. Thành phần

| Lớp | Phát hiện và bằng chứng |
| --- | --- |
| Frontend | React 19/TypeScript, Vite 8, CSS, Lucide, Recharts; dùng hash navigation và một `App`, không thấy router framework riêng. `package.json`, `frontend/vite.config.ts`, `App.tsx:16–19` [E20] [E26] |
| Backend | Node HTTP server local, adapter Vercel dùng Web Request/Response; routing tự viết, không có Express/Nest trong manifest. `server.ts:createAppServer`, `api/index.ts:fetch` [E02] [E19] [E26] |
| Vercel | Frontend `frontend/dist`; rewrite `/workspace/api/*` và `/api/*` vào Function; workspace về `index.html`, maxDuration 30 giây. Đây là cấu hình repo [E18] |
| Reverse proxy | `cloudflare/lumina-zt-demo/worker.mjs:createWorkerProxy`; chỉ chuyển tiếp tập path/header cho phép, giữ Origin, chuyển app cookie và Access assertion [E10] |
| Zero Trust | Backend `verifyAccessJWT`, `checkZeroTrustGate`, `checkZeroTrustSession`; session được kiểm tra lại trước nghiệp vụ [E07] [E08] |
| Database | PostgreSQL qua `pg`, pool mặc định 2, TLS có xác minh CA khi bật SSL; transaction qua AsyncLocalStorage; schema mặc định `lumina` [E04] [E17] |
| Storage/Email | Supabase SDK chỉ phục vụ private Storage; SMTP qua Nodemailer. Không phải Supabase Auth [E17] [E33] |
| SSO/MFA/Device Trust | Không thấy cấu hình IdP/MFA/posture policy được quản lý bằng source/IaC trong repo; không thấy backend xác minh posture claims riêng. Phải kiểm chứng ở Cloudflare/IdP [E07] [E10] [E29] |

Cấu hình Worker trong repo trỏ upstream `https://lumina-web-wine.vercel.app` và public origin `https://lumina-zt-demo.phamquangvinh26122005.workers.dev`. Đây là giá trị cấu hình, không phải bằng chứng dịch vụ đang phục vụ đúng bản code [E29].

### 1.2. Sơ đồ request và vị trí ghi log

```mermaid
flowchart TD
    U[Trình duyệt nhân viên] --> A[Cloudflare Access]
    I[IdP / MFA / Device Posture<br/>cấu hình ngoài repo] -. quyết định ở edge .-> A
    A -->|Cho phép| W[Cloudflare Worker]
    A -->|Từ chối trước origin| C[Cloudflare logs<br/>chưa tích hợp vào LUMINA]
    W -->|JWT assertion, app cookie,<br/>proxy context có shared secret| V[Vercel rewrite + API adapter]
    W -->|Lỗi / từ chối tại Worker| WL[Response sớm<br/>chưa có logger ứng dụng riêng]
    G[Khách / Guest] -->|Storefront và API công khai| V
    V --> D[Dispatcher: UUID, origin, proxy,<br/>method, Zero Trust gate]
    D -->|Từ chối / exception| R[Console API rejected / API failed<br/>X-Request-ID]
    D -->|Cho phép| T[Throttle và requestTransaction]
    T --> H[Controller: currentUser,<br/>recheck gate, RBAC, CSRF]
    H --> S[Service + ownership / audience]
    S --> M[Model / PostgreSQL]
    S -->|audit được gọi rõ ràng| L[activity_logs<br/>cùng transaction nghiệp vụ]
    H -->|Response lỗi| R
```

Nhánh IdP/MFA/posture thể hiện ngữ cảnh triển khai dự kiến do người dùng cung cấp; các nhánh Worker/backend là luồng xác định được từ source. Request bị edge chặn không chạy dispatcher và không thể tự tạo event backend. Vercel CDN có thể phục vụ tài nguyên mà không gọi Function [E01] [E02] [E10] [E18].

### 1.3. Thứ tự thực thi và ranh giới tin cậy

1. Worker kiểm tra config/hostname/method/path, sự hiện diện Access assertion và Origin. Worker **không xác minh chữ ký JWT**; việc đó nằm ở backend. Không tin có JWT là có quyền [E10].
2. Vercel adapter chuẩn hóa rewrite; `ipAddress(request)` cung cấp IP nền tảng. Rewrite sai bị trả 400 trước dispatcher [E02] [E11].
3. Dispatcher tạo UUID mới phía server, chuẩn hóa workspace path, thay IP client tự khai báo, kiểm tra canonical origin/proxy secret, rồi gọi gate trước body/nghiệp vụ [E01].
4. `workerProxyContext` chỉ tin Worker origin/IP sau shared secret hợp lệ. Đây là tin cậy proxy đã cấu hình, không phải quyền truy cập nghiệp vụ [E09].
5. Gate phân loại PUBLIC/ACCOUNT/SHARED/INTERNAL/SENSITIVE/REVIEW, xác minh RS256, issuer, audience, exp/iat/sub; đọc session preflight khi cần; đối chiếu email nhân viên [E06] [E07] [E08] [E05].
6. Sau gate mới vào throttle/request transaction/controller; controller đọc session hiện tại, recheck gate, RBAC và CSRF; service áp ownership/audience/phạm vi dữ liệu [E01] [E03] [E04] [E12] [E16] [E34].
7. Database sử dụng một runtime role chung cho mọi người dùng ứng dụng. RLS hiện là server-only role policy, **không phải phân tách Admin/Employee/Guest bằng database identity**; authorization từng user nằm ở backend [E15].

Mô hình có RBAC và kiểm tra thuộc tính tài nguyên/danh tính; chưa thấy ABAC engine tổng quát hoặc nguồn posture đáng tin trong backend. Việc đối chiếu mô hình với Zero Trust không đồng nghĩa đã chứng nhận tuân thủ toàn bộ NIST SP 800-207 [E03] [E08] [E16] [E34].

## 2. Inventory và phạm vi các nhóm file

Inventory source/config/test trong các thư mục chính có **103 file**, khoảng 8.958 dòng vật lý (tính theo tách newline; nhiều dòng JSX chứa toàn bộ component). Các file root như manifest, lockfile, tsconfig, Vercel config, README được kiểm tra bổ sung. Không tính dependencies/generated.

| Nhóm | Số file | Nội dung khảo sát |
| --- | ---: | --- |
| `backend/` | 45 | Config, gate/JWT/session/RBAC, controller, toàn bộ nhóm service/model, scripts quản trị |
| `frontend/` | 18 | App/sidebar/router, API client/cart, storefront, entity/system/operations/dashboard, CSS, Vite |
| `api/` | 1 | Vercel entry point |
| `cloudflare/` | 2 | Worker và Wrangler config |
| `database/` | 5 | Migration 001–004 và hardening SQL |
| `shared/` | 2 | Entity definitions, workspace/media path helpers |
| `scripts/` | 3 | Worker setup và xuất evidence local |
| `tests/` | 25 | Auth, tài khoản, nghiệp vụ, UI, IAP/policy/routing/Worker, PGlite harness |
| `.github/` | 2 | CI và Dependabot |

Tài liệu kỹ thuật hiện hữu tại thời điểm bắt đầu là `README.md`; các báo cáo/evidence cũ đã bị xóa khỏi working tree trong công việc trước. Không xem log/evidence lịch sử trong Git là kết quả kiểm tra hiện tại. Các script evidence còn tồn tại nhưng là công cụ chạy test, không phải pipeline giám sát runtime [E27] [E28].

## 3. Catalog Logging, Auditing và Monitoring hiện có

Hai bảng dưới dùng cùng mã module để thể hiện đầy đủ file, chức năng, trigger, storage, quyền, API, UI và khả năng tái sử dụng. Console ở đây là stdout/stderr của process; repository không định nghĩa nơi lưu bền hoặc retention của console trên Vercel.

### 3.1. Module, trigger và nơi lưu

| Mã / tên module | File và hàm | Chức năng / trigger | Storage hiện tại |
| --- | --- | --- | --- |
| M01 — Activity audit writer | `middleware/security.ts:audit`, `models/securityModel.ts:auditQuery1` [E03] [E31] | Caller chủ động ghi actor/action/resource/IP sau thao tác | PostgreSQL `activity_logs`, cùng transaction đang có |
| M02 — Authentication history | `services/authService.ts:auth` [E13] | Login đúng/sai thông tin, đăng ký mới, logout, reset/đổi mật khẩu thành công | M01; SMTP delivery failure có console riêng |
| M03 — User administration | `services/catalogService.ts:mutateEntity` [E14] | Tạo/sửa/xóa users, gán role; xóa mềm thu hồi session/reset token | M01: `CREATE_USERS`, `UPDATE_USERS`, `DELETE_USERS`, `CHANGE_ROLE` |
| M04 — Permission changes | `controllers/apiController.ts:handle`, nhánh roles PUT [E12] | Thay danh sách permission cho role Employee/Guest | M01: `CHANGE_PERMISSION`, resource `role:ID` |
| M05 — Profile/recovery/upload | `profileService.ts:updateProfile`, `mediaService.ts:recordUpload` [E32] [E16] | Đổi recovery email, cập nhật hồ sơ, upload thành công | M01: `CHANGE_RECOVERY_EMAIL`, `UPDATE_PROFILE`, `UPLOAD_IMAGE` |
| M06 — Business audit | `businessService.ts`, `shoppingService.ts` [E34] [E35] | Tạo/sửa đơn, điều chỉnh kho, checkout COD/hủy đơn cá nhân; CRUD entity/variant tại M03 | M01; inventory ledger và orders là dữ liệu nghiệp vụ riêng |
| M07 — API rejection/correlation | `app.ts:createDispatcher`, closure `finish/reply` [E01] | Response từ dispatcher có status >=400; tạo UUID cho mỗi dispatch | Console `API rejected`; header `X-Request-ID`, một số error body có requestId |
| M08 — JWT / Zero Trust decision | `zeroTrustAccess.ts:verifyAccessJWT`, `zeroTrustGate.ts` [E07] [E08] | Missing/invalid JWT, không có session, mismatch, policy deny, JWKS unavailable | Kết quả gate/response tạm thời; M07 ghi status, không lưu quyết định riêng vào DB |
| M09 — RBAC/CSRF/resource decision | `security.ts:authorize/csrf/assertRequestAccess`, service ownership [E03] [E16] [E35] | Không đủ quyền, sai CSRF, dữ liệu không thuộc caller | Throw AppError → HTTP error → M07; không có event writer riêng |
| M10 — Error/exception handling | `app.ts`, `apiController.ts`, `server.ts`, `database.ts` [E01] [E12] [E19] [E04] | Exception dispatcher/controller/server/pool; SQL diagnostic trong test | Console `API failed`, `LUMINA request failed`, `Request failed`, `PostgreSQL pool error`; test có stack/SQL |
| M11 — SMTP delivery failure | `authService.ts:auth`, nhánh forgot [E13] | Gửi reset mail thất bại | Console `Security event`, action `PASSWORD_RESET_DELIVERY_FAILED`, userId; không lưu DB/alert |
| M12 — Throttle/account lockout | `security.ts:throttle`, `database.ts:requestTransaction`, `authModel.ts` [E03] [E04] [E36] | Tăng số request theo IP/action/window, tăng failed_attempts và khóa tạm tài khoản | `rate_limits`, `users.failed_attempts/locked_until`; là trạng thái kiểm soát, không phải event history |
| M13 — Notification/read tracking | `catalogModel.ts:listEntityQuery4`, `systemModel.ts:handleQuery3`, auth/order services [E30] [E24] [E13] [E35] | Tài khoản chờ duyệt, đơn COD, thông báo thủ công, đánh dấu đã đọc | `notifications`, `notification_reads`; có audience và target_user_id |
| M14 — Edge proxy rejection | `worker.mjs:createWorkerProxy/fail` [E10] | Sai config/host/path/JWT hiện diện/Origin, upstream lỗi/redirect ngoài | Response Worker; không có console logger hoặc event collector riêng trong source |
| M15 — Local evidence tools | `scripts/security-evidence.mjs`, `scripts/zero-trust-evidence.mjs` [E27] [E28] | Chạy thủ công các test/build và xuất SHA-256/manifest | File dưới `docs/bao-ve/evidence/...` hoặc `docs/zero-trust/evidence/...`; không phải log production |

### 3.2. Quyền, API, UI và assessment

| Module | Permissions đọc/ghi | API liên quan | UI hiện tại | Assessment |
| --- | --- | --- | --- | --- |
| M01/M02/M05/M06 | Ghi qua backend từ thao tác được phép; đọc `activity.view` chỉ Admin theo policy backend; runtime DB có SELECT/INSERT | `GET /api/activity`; các auth/profile/upload/order endpoints tạo bản ghi | `ActivityPage` | Tái sử dụng nhật ký và UI; thiếu event schema/correlation/severity |
| M03 | `user.manage` Admin; đọc lịch sử vẫn qua M01 | `/api/users`, `/api/users/:id` | Users, form/approve/lock/delete | Tái sử dụng; không có before/after status/permission snapshot; CHANGE_ROLE hiện phát sinh mọi lần lưu user |
| M04 | `role.manage` Admin; đọc audit qua M01 | `GET/PUT /api/roles` | `RolesPage` | Tái sử dụng; log chỉ nêu role ID, chưa ghi thay đổi cụ thể |
| M07 | Không có API/UI đọc console; quyền platform chưa xác minh | Mọi API vào dispatcher | `APIError.requestId` có dữ liệu nhưng UI chưa hiển thị chuyên biệt | Điểm quan sát chung tốt; hiện thiếu actor/reasonCode/route template/latency |
| M08/M09 | Gate/session/RBAC/CSRF bắt buộc theo route; không có quyền đọc tập sự kiện riêng | `/workspace/api/zero-trust/verify` và API được bảo vệ | Access error screen; không có event timeline | Có thể lấy decision ở điểm quyết định; không suy loại sự kiện từ status đơn lẻ |
| M10/M11 | Console/platform operator; không có API quản lý log ứng dụng | Theo request phát lỗi; forgot có phản hồi công khai đồng nhất | ErrorBox/trang lỗi; không có Security Alert | Cần chuẩn hóa correlation và bảo toàn lỗi; không đưa stack/token vào log production |
| M12 | Backend cập nhật counters; không có endpoint CRUD counter cho user | Login/register/forgot/reset/change-password/upload/profile | Thông báo lỗi rate limit/khóa tạm | Có thể tham chiếu trạng thái; không thay thế detector/alert và không dùng làm lịch sử |
| M13 | `notification.view` theo audience/ownership; quản lý `notification.manage` Admin | `/api/notifications`, `/:id`, `/:id/read` | Sidebar badge, danh sách, trạng thái Read/Unread | Có thể làm kênh thông báo sau này; Read không có nghĩa ACKNOWLEDGED/RESOLVED |
| M14 | Quyền cấu hình Cloudflare ngoài repo; request hợp lệ vẫn qua backend gate | Worker `/workspace`, `/workspace/api/*`, `/api/*`, assets | Trang Access/response lỗi Worker | Chưa thu thập tập trung; không thay đổi Worker trong audit |
| M15 | Người có workspace chạy script; không có quyền runtime đọc qua API | Không có endpoint collector | Không có UI runtime | Tái sử dụng cách lưu evidence nghiên cứu; không chạy vì tạo thêm file/test DB |

Ở production, API nội bộ có thêm alias `/workspace/api/*`; bảng dùng đường canonical `/api/*` cho dễ đối chiếu. Hệ thống routing chỉ chấp nhận grammar đã định nghĩa, không có `/security-monitoring`, `/security-events` hoặc `/security-alerts` trong grammar hiện tại [E06] [E11] [E20].

### 3.3. Event đã có, tránh hiểu nhầm khi mở rộng

- `LOGIN` hiện tương đương login thành công; `LOGIN_FAILED` chỉ được ghi ở nhánh không có user hoặc mật khẩu sai. Account đang locked_until trả 429 trước audit; account không Active trả 403 mà không có audit chuyên biệt. Throttled request cũng có thể bị chặn trước `auth()` [E13] [E04].
- Đã có `LOGOUT`, `REGISTER`, `RESET_PASSWORD`, `CHANGE_PASSWORD`, `CHANGE_RECOVERY_EMAIL`, `UPDATE_PROFILE`, `UPLOAD_IMAGE`, `CHANGE_PERMISSION`, `CHANGE_ROLE`, CRUD và các thao tác đơn/kho. Không cần ghi lại hai bản sao của cùng hành vi nếu sử dụng Activity Logs làm một nguồn [E12] [E13] [E14] [E32] [E34] [E35].
- `CHANGE_ROLE` hiện được gọi sau mọi lần tạo/cập nhật user, kể cả role giữ nguyên; khóa/duyệt đi qua UPDATE_USERS và CHANGE_ROLE. `DELETE_USERS` là xóa mềm, không phải DB DELETE. Không thể từ action này suy ra đầy đủ trạng thái trước/sau [E14] [E30].
- `SYSTEM_SEED` tồn tại trong demo seed. Đây là lịch sử khởi tạo, không phải dấu hiệu tấn công hay dữ liệu giám sát thật [E37].
- Không tìm thấy detector, severity taxonomy, threshold/cooldown/dedup alert, alert workflow hoặc collector Cloudflare trong các nhóm source/config đã quét. Notifications hiện là thông báo nghiệp vụ, không phải Security Alerts [E11] [E22] [E24] [E30].

## 4. Database schema, quyền và transaction

### 4.1. Các bảng liên quan

| Thực thể | Cấu trúc và quan hệ từ schema | Đánh giá |
| --- | --- | --- |
| `activity_logs` | `id integer identity PK`, `user_id integer NULL`, `action/resource/ip text NOT NULL`, `created_at/updated_at timestamptz DEFAULT CURRENT_TIMESTAMP`; FK user_id → users.id, ON DELETE NO ACTION [E22] | Có actor ID/thời gian/hành động/tài nguyên/IP; chưa có requestId, method, status, category, severity, decision, reason, source, metadata |
| `users` | Account status, password_hash, failed_attempts, locked_until, last_login; migration 004 thêm deleted_at và unique index chỉ cho hồ sơ chưa xóa [E22] [E23] | Giữ ID cũ để audit/order không mất FK; username/email có thể đổi, không phải identity snapshot tại thời điểm event |
| `roles/permissions/user_roles/role_permissions` | Role/user và role/permission dùng composite PK/FK; permission name unique [E22] | Nguồn RBAC hiện có; không có lịch sử thay đổi phân quyền riêng ngoài Activity Logs |
| `sessions` | token_hash PK, user_id FK, csrf, expires_at bigint, timestamps; index user_id [E22] [E31] | Chỉ logical expiry/revoke; không lưu security event session-expired |
| `password_reset_tokens` | token_hash PK, user_id FK, expires_at, used, timestamps [E22] [E36] | Dữ liệu xác thực nhạy cảm; không tái sử dụng token/hash/CSRF làm metadata log |
| `rate_limits` | key text PK, count integer, rate_window integer [E22] [E31] | Counter theo cửa sổ, bị overwrite; không có timeline hoặc actor dimension đầy đủ |
| `notifications` | id/title/message/audience/timestamps; migration 002 thêm target_user_id FK và index `(target_user_id,id DESC)` [E22] [E38] | Có audience/target; không có severity, rule, status lifecycle, assignee/dedup |
| `notification_reads` | PK `(user_id,notification_id)`, FK cascade tới users/notifications [E22] | Chỉ trạng thái đã đọc theo user, không phải xử lý alert |
| `schema_migrations` | name PK, checksum, applied_at; do migration runner tạo [E25] | Có checksum chống sửa migration cũ; không xác nhận được migration nào đã apply trên production |
| Security Events / Security Alerts / Alert Rules / Alert History | Không tìm thấy CREATE TABLE, model, API hoặc UI tương ứng trong repo [E11] [E22] [E23] [E38] [E39] | Chưa tồn tại ở mức source; không khẳng định không có bảng tự tạo bên ngoài repository |

### 4.2. Index và truy vấn

`activity_logs` có PK `id` và index `activity_time(created_at)`; chưa có index theo user/action/IP/request ID. Query đọc hiện tại là `SELECT l.*,u.username ... ORDER BY l.id DESC LIMIT 1000`, không có WHERE/filter/count/cursor do client truyền [E22] [E24].

ORDER BY id DESC có thể dùng PK; không có cơ sở kết luận query này đang chậm. Vấn đề xác định được là chỉ lấy 1.000 dòng mới nhất, nên tìm kiếm/CSV client không bao phủ lịch sử cũ. Khi bổ sung truy vấn theo actor/severity/time window, phải đo và bổ sung index phù hợp thay vì index mọi trường. Chưa chạy EXPLAIN hoặc benchmark trên dữ liệu thật [E21] [E24].

Không thấy partition, archive, retention job hoặc cleanup lịch sử audit trong repo. Không thấy scheduled cleanup cho expired sessions, reset tokens hoặc rate_limit keys; các thao tác revoke có xóa session/vô hiệu token nhưng không phải retention định kỳ [E36] [E31] [E18] [E26].

### 4.3. RLS và chống chỉnh sửa

`backend/scripts/runtime-role.ts` cấp SELECT/INSERT/UPDATE/DELETE toàn schema, rồi thu hồi UPDATE/DELETE trên `activity_logs`, thu hồi INSERT/UPDATE/DELETE trên `schema_migrations`; bật RLS và tạo `server_only TO lumina_app USING(true) WITH CHECK(true)` cho các bảng [E15].

Hệ quả từ source:

- Runtime role dự kiến có thể đọc/thêm log nhưng không sửa/xóa bản ghi audit. Người dùng Admin của web không đồng nghĩa database owner; đọc audit vẫn qua `activity.view` [E03] [E12] [E15].
- RLS không tự phân quyền theo app user vì mọi request cùng dùng lumina_app. Backend phải tiếp tục thực thi RBAC/ownership. Không được mở quyền trực tiếp cho Supabase anon/authenticated để tiện làm Dashboard [E15] [E40].
- Chưa có trigger bất biến, hash chain, chữ ký hoặc external immutable copy; không gọi đây là WORM/tamper-evident. Database owner vẫn có thể quản trị bảng. Đây là giới hạn assurance, không phải bằng chứng log đã bị sửa [E22] [E15].
- `harden-supabase.sql` là script tham khảo; một số GRANT mẫu nằm trong comment. Không coi có file này là quyền đã được apply [E40].
- Chưa kiểm tra grants/RLS/schema exposure của Supabase thực tế. Assertion chống DELETE audit có trong `tests/embedded.ts:46` nhưng không chạy trong audit này [E41].

### 4.4. Tính bền và lỗi logging

`audit()` gọi `run()` và dùng AsyncLocalStorage transaction hiện hữu. `requestTransaction()` rollback response >=400, ngoại lệ login 401/403/429 được commit để giữ failed attempts/audit/throttle. Throttle còn có transaction riêng trước transaction nghiệp vụ [E03] [E04].

**Suy luận cần kiểm thử trước triển khai:** nếu thêm event từ chối bằng `audit()` vào nhánh RBAC/CSRF trả 403 trong transaction hiện tại, event sẽ rollback theo request. Nếu gọi audit sau gate mới quan sát, các từ chối tại gate đã kết thúc từ trước. Nếu audit INSERT lỗi ở thao tác thành công hiện tại, lỗi có thể lan ra và rollback nghiệp vụ; không có fail-safe telemetry độc lập [E01] [E03] [E04] [E12].

Điểm ràng buộc quan trọng: test dispatcher hiện yêu cầu request bị gate từ chối không vào controller/transaction, không BEGIN/INSERT/UPDATE/DELETE; trường hợp missing/invalid JWT còn không được query DB. Vì vậy việc thêm INSERT log ngay tại gate sẽ mâu thuẫn assertion hiện hữu. Giai đoạn thiết kế phải quyết định ranh giới business access/telemetry và cách giữ nguyên bảo vệ truy cập, trước khi sửa code/test. Không tự bỏ assertion hoặc đưa logger vào transaction nghiệp vụ để làm test xanh [E42].

## 5. Khả năng quan sát sự kiện và đối chiếu đa lớp

### 5.1. Ma trận sự kiện thực sự quan sát được

| Tình huống | Backend có thể biết gì? | Hiện ghi ở đâu? | Giới hạn kết luận |
| --- | --- | --- | --- |
| Login thành công / logout | User trong session, thao tác đã hoàn tất | Activity Logs `LOGIN/LOGOUT` [E13] | Không chứng minh Google SSO/MFA vừa diễn ra ở cùng request |
| Login sai mật khẩu/user không tồn tại | Nhánh kiểm tra thông tin thất bại; IP do app xác định | `LOGIN_FAILED`, user_id có thể NULL [E13] | user_id nếu có là **tài khoản bị thử**, không phải danh tính người gửi đã xác minh |
| Account Pending/Locked/Disabled, temporary lockout | Code auth biết trạng thái hoặc locked_until | Chủ yếu HTTP403/429 → `API rejected`; thiếu event riêng [E13] [E01] | Không gán mọi login403 là sai mật khẩu |
| JWT thiếu ở internal route | Gate biết cần IAP nhưng assertion thiếu | Response `IAP_REQUIRED`; console chỉ status/resource [E08] [E01] | Khác mã `IAP_TOKEN_MISSING` ở hàm verify cấp thấp |
| JWT hết hạn / signature/issuer/AUD sai | Verifier phát hiện token không hợp lệ | Đều bị thu gọn `IAP_TOKEN_INVALID` [E07] [E08] | Hiện không phân biệt JWT_EXPIRED với INVALID bằng event code; không suy từ text/status |
| Access email khác session email | Có Access identity đã verify và session nội bộ | Response `IAP_IDENTITY_MISMATCH`; console không lưu code/actor [E08] [E01] | Nguyên nhân có thể ghi chính xác tại gate; hiện chưa lưu bền |
| Session thiếu, hết hạn, bị revoke/account inactive | Lookup trả NULL | Gate có thể trả `SESSION_EXPIRED`, controller trả 401 [E05] [E08] [E31] | NULL không chứng minh nguyên nhân là hết hạn; không tạo SESSION_EXPIRED chính xác cho mọi NULL |
| Employee gọi users/roles | Policy sensitive yêu cầu IAP; sau đó `authorize` kiểm tra user.manage/role.manage | HTTP403 → console [E06] [E03] | Không có event AUTHORIZATION_DENIED riêng trong DB; chưa tái hiện live trong audit |
| Ownership không phù hợp | Service biết order/media không thuộc caller | Thường HTTP404 → console [E16] [E35] | Không gán mọi404 là OWNERSHIP_CHECK_FAILED; 404 có thể là dữ liệu không tồn tại |
| CSRF sai, method/body không hợp lệ | Backend biết kiểm tra nào từ chối tại nhánh đó | HTTP403/405/413/415… → console nếu vào dispatcher [E01] [E03] | Không phải mọi error đều là tấn công/alert |
| Role/permission/user thay đổi | Service biết thao tác quản trị; một phần thay đổi không được snapshot | Activity Logs [E12] [E14] | Thiếu before/after nên điều tra hồi cứu chưa đầy đủ |
| Cloudflare Access deny / posture fail trước Worker | Backend không nhận request | Nguồn Cloudflare do người vận hành xem; chưa có collector [E10] | Không suy DEVICE_TRUST_FAILED từ HTTP403 backend |
| Gateway DNS deny / DNS query | Không phải request app backend | Cloudflare Gateway logs bên ngoài repo | Không có mapping vào LUMINA DB hoặc kiểm tra live ở audit này |
| Thay Access policy / MFA / IdP / Device policy | Backend không quan sát thao tác dashboard | Cloudflare/IdP admin logs bên ngoài repo | Không có SECURITY_POLICY_CHANGED đáng tin cậy trong ứng dụng |
| Worker reject/upstream fail trước Function | Worker biết lý do nhưng app chưa được gọi | Response Worker, platform telemetry nếu được bật ngoài repo [E10] | Không có app UUID do dispatcher tạo |
| Vercel CDN/platform reject | Có thể chưa chạy Function | Chỉ nguồn platform tương ứng nếu được cấu hình | Không đảm bảo Runtime Logs có event |

Báo cáo B6 của người dùng về inventory200, users403, roles403 và posture403 chưa được kiểm chứng lại. Source phù hợp với cơ chế Employee có inventory.view nhưng bị cấm user.manage/role.manage, khi JWT/session/identity hợp lệ; policy posture thực tế vẫn ngoài phạm vi [E03] [E06] [E37].

### 5.2. Request ID / Correlation ID

- Backend sinh UUID bằng `randomUUID()` cho mỗi dispatcher invocation và gắn `X-Request-ID` vào response qua `finish()`. `API rejected` gồm requestId/method/status/resource và auth action nếu có [E01].
- `reply()` có requestId trong JSON, nhưng response lỗi từ controller không tự có trường này trong body. API client đã fallback sang header và lưu `APIError.requestId` [E01] [E12] [E23A].
- Worker sao chép response headers từ upstream nên UUID backend có thể tới browser. Đây là khả năng từ code, chưa kiểm tra qua production [E10].
- `activity_logs` không có request_id, nên hiện không join trực tiếp Activity Logs với console theo UUID. SMTP failure và controller exception logger không tự kèm UUID, trong khi dispatcher exception logger có [E22] [E13] [E12] [E01].
- `requestId = useRef(0)` trong React là bộ đếm chống stale response, **không phải server correlation ID**. Không dùng bộ đếm này làm chứng cứ request đa lớp [E20].
- Worker whitelist không chuyển `cf-ray` hoặc request ID từ caller; source không ánh xạ `x-vercel-id`/Cloudflare Ray ID vào UUID. Chưa có correlation end-to-end Cloudflare → Worker → Vercel → DB [E10] [E01].
- Request bị adapter/Worker/edge từ chối trước dispatcher không có app UUID này. Không thể khẳng định truy vết được tất cả request chỉ bằng `X-Request-ID` [E02] [E10].

Cloudflare mô tả Ray ID là dấu vết hữu ích nhưng không bảo đảm duy nhất toàn cục. Nếu tích hợp sau này, phải giữ nguồn tin cậy/thời điểm/loại log; không lấy Ray ID làm event primary key hoặc coi không tìm thấy record là không có request. Tham chiếu: [Cloudflare Ray ID](https://developers.cloudflare.com/fundamentals/reference/cloudflare-ray-id/).

### 5.3. Dữ liệu nhạy cảm và chất lượng log

Trong các sink runtime đã đọc, không thấy chủ động ghi raw JWT, Cookie, Authorization header, password, reset token hoặc request body vào Activity Logs/`API rejected`. Đây là nhận xét về sink hiện có, không phải data security test đã chạy [E01] [E03] [E13] [E31].

Các điểm cần giữ khi mở rộng:

- Chỉ lấy danh tính Access sau verify; khi không xác minh được phải để actor unknown. Phân biệt actor xác thực, target account và IP, tránh quy trách nhiệm sai [E07] [E13].
- Không log token/hash/session ID/CSRF hoặc toàn bộ user/session object. Không log arbitrary headers/query/body; reset URL có thể chứa token [E13] [E31].
- IP, username/email và resource history có thể liên quan dữ liệu cá nhân; chỉ thu thập những gì cần điều tra, xác định thời hạn lưu/quyền xem/export trước thiết kế chi tiết.
- Source hiện dùng bound parameters để ghi DB; React render text và CSV helper có escape dấu nháy/tiền tố công thức. Chưa có logger normalization/redaction tập trung, giới hạn metadata hoặc kiểm thử log injection riêng [E04] [E21] [E23A].
- SQL/stack diagnostic nằm trong nhánh NODE_ENV=test; không đem chế độ này hoặc output test chứa dữ liệu thử vào môi trường production [E04] [E12].

Tiêu chí tham chiếu: [OWASP Logging Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html) yêu cầu event có ngữ cảnh, bảo vệ secret, kiểm soát truy cập log và kiểm thử tác động khi logging lỗi. Đánh giá này áp dụng các tiêu chí đó vào sink cụ thể của LUMINA, không tuyên bố chứng nhận OWASP.

## 6. Audit giao diện và khả năng tái sử dụng

| Thành phần | Hiện có và bằng chứng | Có thể tái sử dụng / hạn chế |
| --- | --- | --- |
| Activity Logs | `ActivityPage`, search theo toàn bộ field, page size 8, thời gian/user/action/resource/IP, CSV [E21] | Tái sử dụng giao diện bảng; chỉ lọc/phân trang 1.000 dòng backend trả, thiếu severity/type/date/source/requestId/detail |
| Sidebar/router | `App.tsx:sections/titles/route`, hash navigation, menu qua `allowed()` [E20] | Có vị trí thêm màn hình; hiện không có mục Security Monitoring; không chỉ thêm menu rồi bỏ backend policy |
| Dashboard | Metrics, Recharts Area/Bar/Pie, bảng, empty component [E43] | Tái sử dụng layout/chart primitives; RevenueChart gắn month/VND nên không dùng nguyên xi cho event counts |
| Reports | `ReportsPage` có date range, tabs, CSV, loading/error [E21] | Tái sử dụng date filter; dữ liệu kinh doanh không phải security metrics; tránh hiển thị dữ liệu cũ như số liệu mới khi lỗi tải |
| Notifications | Danh sách entity, audience/target/read status; badge unread trong App [E20] [E30] | Có thể làm kênh thông báo hạn chế; không thay thế alert model, dedup, assignee hoặc state history |
| Users | Form/detail, approve, lock/delete confirmation, error/busy [E44] | Tái sử dụng modal/action patterns; phải phân biệt thao tác thay status và thay role khi làm audit |
| Roles & Permissions | `RolesPage`, role select, checkbox, API save [E21] | Tái sử dụng cơ chế permission; danh sách admin-only đã lặp ở frontend/backend, tránh thêm hardcode rải rác [E03] [E44] |
| Tables/search/pager | `Table`, `Pager`, `useList`, `Empty` [E45] [E44] | Table/Pager dùng được; useList hiện chạy client nên không thay server pagination |
| Modal/detail/errors | `Modal`, `DetailGrid`, `ErrorBox`, loading/error branches của App [E45] [E20] | Có nền tảng cho detail/alert action; cần thông điệp riêng cho no events/no alerts/query failed/unsynced |
| Export CSV | `downloadCSV` lấy các scalar keys từ record đầu, có escape công thức/quotes [E23A] | Có thể tái sử dụng encoder; cần allowlist cột, scope thời gian, phân quyền/audit export; không export metadata tùy ý |
| Severity badges | `Badge` nhận biết trạng thái nghiệp vụ, chưa có LOW/MEDIUM/HIGH/CRITICAL [E45] | Có thể mở rộng theo thiết kế duyệt; hiện severity sẽ không có quy ước hiển thị riêng |
| Request ID UI | `APIError.requestId` tồn tại nhưng App/ErrorBox chủ yếu render message [E23A] [E20] | Cần khả năng xem/copy correlation khi điều tra; chưa có timeline/request details |

App có loading/error state và cơ chế bỏ stale response để tránh hiện nhầm payload. Nên tái sử dụng hành vi này; không dùng `0` thay lỗi truy vấn. `Metric` và `Empty` hiện có copy chung cho nghiệp vụ, cần điều chỉnh cho ngữ nghĩa security trước khi dùng [E20] [E45].

## 7. Phát hiện ưu tiên và tác động

P1/P2/P3 dưới đây là mức ưu tiên cải thiện cho B6, không phải CVSS hay kết luận đang bị khai thác. Chưa có bằng chứng để gán CRITICAL hoặc xác nhận một vụ xâm nhập. Các hành vi suy luận từ source phải được integration/fault-injection test trước triển khai.

| ID / ưu tiên | Phát hiện | Bằng chứng | Tác động / xử lý sơ bộ sau phê duyệt |
| --- | --- | --- | --- |
| F01 — P1 | Quyết định IAP/RBAC/CSRF chưa thành security event lưu bền; chỉ console chung | [E01] [E03] [E08] [E22] | Không điều tra/đếm chuỗi từ chối trong app; cần nguồn event backend có cấu trúc |
| F02 — P1 | Lưu event trong audit transaction sẽ mất khi request rollback; audit lỗi có thể ảnh hưởng nghiệp vụ | [E03] [E04] | Cần định nghĩa durability/failure semantics riêng; không tùy tiện đổi audit nghiệp vụ hiện tại |
| F03 — P1 | Test invariant cấm DB access/write ở đường gate reject | [E42] | Chọn ranh giới telemetry và kiểm thử bảo vệ dữ liệu trước khi thêm sink; không bỏ gate để log được |
| F04 — P1 | Không có alert detector/dedup/workflow; thông báo chỉ nghiệp vụ | [E11] [E21] [E22] [E24] | Không phát hiện/người phụ trách xử lý theo ngưỡng; cần alert tối giản sau thiết kế duyệt |
| F05 — P1 | Console không có actor/reason, audit không có request ID; correlation chưa xuyên hệ thống | [E01] [E22] [E10] [E23A] | Khó giải thích users403 so với roles403 hoặc IAP deny; chuẩn hóa ngữ cảnh và nguồn tin cậy |
| F06 — P2 | JWT expired gộp INVALID; session NULL có thể gắn EXPIRED; LOGIN_FAILED user_id là target | [E07] [E08] [E13] | Dễ phân loại/attribution sai; bảo toàn nguyên nhân đã biết, không đoán từ status |
| F07 — P2 | CHANGE_ROLE xuất hiện cả khi role không đổi; status change thiếu before/after | [E14] [E12] | False positives nếu mọi CHANGE_ROLE tạo alert; cần phân biệt semantic change |
| F08 — P2 | Activity API chỉ latest1000; filter/page/export trên client | [E24] [E21] | Bỏ sót lịch sử cũ; cần server filtering/pagination/giới hạn export |
| F09 — P2 | Không thấy retention/archive/cleanup/normalization/redaction tập trung | [E22] [E31] [E36] [E18] | Tăng dữ liệu/PII và chi phí; quyết định retention, field limits và volume budget |
| F10 — P2 | RLS runtime dùng chung; append-only grants có điều kiện đã apply, chưa có tamper evidence | [E15] [E40] [E22] | Không coi RLS là RBAC per-user; xác minh quyền thực tế khi có phép, bảo toàn lịch sử |
| F11 — P2 | Đọc/export Activity Logs chưa tự ghi audit; CSV dựa vào scalar keys tự phát hiện | [E12] [E21] [E23A] | Thiếu trace hành vi truy cập dữ liệu nhạy cảm; cần access/export audit tránh đệ quy |
| F12 — P2 | Edge/Worker/CDN rejects là vùng mù backend, chưa có ingestion | [E10] [E18] [E29] | Không báo cáo toàn bộ posture/Gateway/Access event như dữ liệu LUMINA; nêu coverage rõ |
| F13 — P2 | CI chỉ typecheck/audit deps, unit test bị block môi trường local | [E39] và kết quả mục 9 | Chưa có bằng chứng regression hiện tại; cần khôi phục runner rồi chạy kiểm tra phù hợp sau phê duyệt |
| F14 — P3 | Logger exception/correlation không đồng nhất; một lỗi có thể tạo cả warn+error | [E01] [E12] [E19] | Nếu ingest console theo dòng sẽ đếm trùng; định nghĩa một event/decision và tách diagnostic |

Các điểm F02/F03 liên quan ranh giới kiến trúc cần được trình bày trước khi thay đổi lớn. Báo cáo này không sửa chúng và không đề xuất bỏ middleware, thay policy Access/Worker hoặc thay quyền mặc định.

## 8. Mức sẵn sàng và các hướng triển khai sơ bộ

### 8.1. Đánh giá sẵn sàng

| Năng lực | Trạng thái từ audit | Cơ sở |
| --- | --- | --- |
| Xác thực/session/IAP/RBAC làm nền tảng | Có source và test cases, chưa xác minh production | [E03] [E05] [E07] [E08] [E41] [E42] |
| Audit hành động thành công và một phần login thất bại | Đã có source và schema | [E13] [E14] [E22] |
| Backend Request ID | Có tại dispatcher; coverage chưa toàn luồng | [E01] [E02] [E10] |
| Security Event chuẩn hóa, lưu bền | Chưa thấy trong repo | [E01] [E11] [E22] |
| Dashboard/filter/detail security riêng | Chưa thấy; có UI nền tảng để tái sử dụng | [E20] [E21] [E45] |
| Severity/rules/dedup/alert state | Chưa thấy trong repo | [E21] [E22] [E24] |
| Thu thập Access/Posture/Gateway/admin cloud logs | Chưa thấy collector; cần đánh giá quyền/gói/chi phí riêng | [E10] [E26] [E29] |
| Bằng chứng runtime/grants/RLS/retention live | Chưa xác minh | Mục 0.3, 9 |

**Nhận định:** đủ nền tảng để bước vào thiết kế một module Monitoring quy mô đồ án; chưa đủ cơ sở coi B6 đã có hệ thống giám sát tập trung, cảnh báo và điều tra hoàn chỉnh. Không nên bắt đầu implementation trước khi giải quyết F02/F03/F05 trên bản thiết kế.

### 8.2. So sánh ba hướng

| Hướng | Nội dung ở mức định hướng | Ưu điểm | Hạn chế / rủi ro | Ảnh hưởng dự kiến |
| --- | --- | --- | --- | --- |
| A — Mở rộng Activity Logs | Bổ sung ngữ cảnh security cho bảng/API/UI audit hiện tại; dùng thêm nơi lưu trạng thái alert nếu cần | Ít module mới, tái sử dụng trực tiếp nguồn dữ liệu/UI | Trộn audit nghiệp vụ và sự kiện tần suất cao; transaction/retention/permissions khó tách; vẫn cần alert lifecycle riêng | Thay schema/query/API/ActivityPage hiện có; nguy cơ regression vào màn hình đang hoạt động cao hơn B |
| B — Module Security Monitoring bổ sung | Giữ Activity Logs làm nguồn lịch sử nghiệp vụ/auth/admin đã có; bổ sung nơi lưu quyết định bảo mật còn thiếu và trạng thái alert; tái sử dụng components/RBAC | Rõ event với alert, bảo toàn màn hình cũ, có dữ liệu local cho nghiên cứu; kiểm soát scope và retention riêng | Cần migration mới được duyệt, xử lý durability/transaction và dedup nguồn; phải giải quyết invariant gate trước | Tập trung tại điểm quyết định backend, model/service/API mới, một màn hình mới và sidebar; không cần thay Access/SSO/MFA/posture |
| C — Thu thập log từ nền tảng | Chuẩn hóa console rồi dùng nguồn Cloudflare/Vercel/log backend ngoài hệ thống để tổng hợp | Có khả năng bao phủ event edge và platform mà backend không thấy | Phụ thuộc account permissions, export/API/retention và gói; phải bảo vệ credential collector, xử lý mapping/trễ/chi phí | Tích hợp ngoài app và ingestion lớn hơn; khó chứng minh đầy đủ nếu không có quyền/nguồn log ổn định |

Không hướng nào loại bỏ nhu cầu phân loại chính xác, bảo vệ dữ liệu và kiểm thử lỗi logging. Bảng là đánh giá kiến trúc sơ bộ, chưa phải schema/API/file-change proposal đã duyệt.

### 8.3. Khuyến nghị

**Chọn hướng B với phạm vi ban đầu chỉ gồm sự kiện backend quan sát trực tiếp.**

Giữ Activity Logs và semantics nghiệp vụ; ưu tiên dùng bản ghi có sẵn làm nguồn cho auth/admin thay vì ghi bản sao mỗi thao tác. Bổ sung tín hiệu quyết định ở gate/RBAC/session/CSRF/ownership mà hệ thống đang thiếu, với event normalization và rule/alert đơn giản. Không mặc định mọi403 tạo alert hoặc mọi CHANGE_ROLE là một thay đổi role thực sự [E01] [E08] [E13] [E14].

Tái sử dụng `Table/Pager/Metric/Modal/ErrorBox`, API client và permission framework. Chọn lọc lại chart/copy/filter vì components hiện phục vụ dữ liệu kinh doanh; không thay Dashboard bằng số liệu giả [E20] [E21] [E23A] [E45].

Chưa cần SIEM, bảng rules động hoặc tự động khóa tài khoản do alert. Thiết kế chi tiết tiếp theo cần chốt ranh giới telemetry/business, lifecycle serverless đáng tin cậy, nguồn auth/admin tránh ghi trùng, actor/reason có chứng cứ, bounded metadata, pagination/retention và chống flooding. Không chọn fire-and-forget promise trong request serverless khi chưa chứng minh khả năng hoàn tất.

Cloudflare ingestion nên là phạm vi mở rộng riêng sau khi xác minh quyền, nguồn dữ liệu, giới hạn sản phẩm và cơ chế bảo vệ collector. Trong giai đoạn đầu, UI phải ghi rõ chỉ bao phủ backend; việc không thấy event không chứng minh Access/Posture/Gateway không chặn.

### 8.4. Đối chiếu nguyên tắc nghiên cứu

[NIST SP 800-207](https://csrc.nist.gov/pubs/sp/800/207/final) đặt trọng tâm vào danh tính, tài nguyên và quyết định truy cập thay vì mặc định tin vị trí mạng. LUMINA đã có các điểm thực thi tương ứng trong code; Monitoring cần bổ sung bằng chứng quyết định, không được dùng shared proxy secret hoặc việc ở trong workspace làm thay thế JWT/session/RBAC [E01] [E08] [E09].

Hướng B phù hợp quy mô nghiên cứu vì có thể chứng minh nguồn event, quá trình sinh alert và phạm vi quan sát. Đây là khuyến nghị của audit, chưa phải đánh giá tuân thủ NIST hoặc kết quả bảo mật production.

## 9. Kiểm tra đã thực hiện và trạng thái thực tế

### 9.1. Kết quả local

| Kiểm tra | Thực hiện / bằng chứng | Trạng thái | Phạm vi kết luận |
| --- | --- | --- | --- |
| Root/branch/working tree/runtime | Các lệnh read-only tại mục 0.1 | ĐÃ XÁC MINH | Baseline working tree hiện tại |
| Inventory và cross-cut source search | `rg --files`, `rg -n`, đọc source có số dòng | ĐÃ THỰC HIỆN | Những cơ chế tồn tại/không tìm thấy trong phạm vi repo |
| TypeScript | `node node_modules/typescript/bin/tsc --noEmit`, exit 0, không diagnostic | PASS | Chỉ typecheck theo tsconfig hiện tại; không chứng minh hành vi runtime |
| Zero Trust unit suite | `npm.cmd run test:zero-trust:unit`, exit 1 trước test đầu tiên | BLOCKED | Runner tsx lỗi môi trường; không có assertion nào được xác nhận chạy thành công |
| API/DB integration, PGlite, runtime grants | Chỉ đọc source/harness/assertions | NOT TESTED | Không chạy vì audit không tạo/sửa bảng, seed hoặc dữ liệu |
| Build frontend | Không chạy | NOT TESTED | Không sinh dist trong phạm vi chỉ tạo báo cáo |
| Cloudflare Access/SSO/MFA/Posture/Gateway | Không truy cập account hoặc gửi traffic thử | NOT TESTED | Các kết quả người dùng cung cấp chưa được tái kiểm chứng |
| Vercel CDN/Runtime, Supabase schema/grants/RLS/Storage | Không query/service access | NOT TESTED | Chỉ đối chiếu file cấu hình trong repo |
| Latency/load/EXPLAIN/retention volume | Không benchmark | NOT TESTED | Chỉ nhận diện rủi ro từ luồng và query |
| Security Monitoring event/alert/UI tests | Chưa có implementation trong repo | PENDING | Thuộc giai đoạn sau khi thiết kế được phê duyệt |

Runner báo lỗi:

```text
SystemError [ERR_SYSTEM_ERROR]: A system error occurred:
uv_os_get_passwd returned ENOMEM (not enough memory)
at node:os:306
at tsx/dist/client-XItNFmsq.cjs
Node.js v24.16.0
```

Đây là lỗi lúc khởi động `tsx` trong môi trường chạy hiện tại; chưa có bằng chứng test failure của logic LUMINA và không được đổi thành PASS. Không sửa dependency, patch runner hoặc xin quyền nâng cao để vượt lỗi trong audit.

Khi gọi suite, shell test đã đặt `DOTENV_CONFIG_PATH` tới đường dẫn xác nhận không tồn tại, `TSX_DISABLE_CACHE=1`, DB URL giả local port1, tắt Storage/Worker/production bằng biến process riêng. Không in/đọc secret, không kết nối cloud. `tests/zero-trust-security.ts` còn tự đặt dotenv path vắng mặt và thay `pool.connect` bằng hàm ném lỗi nếu bị gọi [E46].

`tsconfig.json` hiện `strict:false`, có include app và một nhóm test Zero Trust, không bao phủ tất cả file test bằng typecheck. PASS compiler vì vậy không thay cho chạy suite [E47]. CI hiện chỉ npm ci/typecheck/npm audit; không chạy các integration/UI suites. Không thực hiện dependency vulnerability audit mới trong phiên này [E39].

### 9.2. Test assets có thể dùng về sau

| Asset | Giá trị tái sử dụng | Giới hạn hiện tại |
| --- | --- | --- |
| `tests/zero-trust-access.ts`, `zero-trust-jwks.ts` | JWT claims/signature/algorithm/expiry, JWKS mock/rotation/unavailable | Chưa có assertion security event được lưu/sanitized |
| `tests/zero-trust-policy.ts`, `zero-trust-gate.ts`, `zero-trust-routing.ts`, `zero-trust-security.ts` | Policy, session/email recheck, role restrictions, CSRF, canonical path/cookie | Unit suite chưa chạy được trong audit này |
| `tests/zero-trust-dispatch.ts` | Gate trước business DB/transaction/controller; Request ID header; proxy/session/IP | Phải bảo toàn security boundary khi bổ sung telemetry [E42] |
| `tests/embedded.ts` | DB tạm, runtime role/RLS và cấm DELETE audit | Có trong source, chưa chạy; không chứng minh grants Supabase thật [E41] |
| `tests/accounts.ts`, `accounts-ui.tsx` | Xóa mềm/đăng ký lại, self-protection, UI account workflows | Không phải alert/detector tests |
| `tests/security.ts`, `integration.ts`, `checkout.ts`, `production.ts` | Auth/CSRF/private media/rollback/throttle/đơn/kho | Không bao phủ retention, log injection, event-write fault, dedup hoặc alert transitions mới |
| `tests/navigation.tsx`, `shopping.tsx`, `storefront.tsx`, `zero-trust-ui.tsx` | Stale response, navigation, role UI, IAP errors | Có thể mở rộng theo design; chưa làm browser E2E production |
| Evidence scripts | Command result + timestamps/hash nguồn cho nghiên cứu | Là local test tooling, không phải ingestion/security alert [E27] [E28] |

## 10. Thay đổi và điểm dừng

**Thay đổi của giai đoạn này:** tạo duy nhất `docs/security-monitoring/01-project-audit.md` và thư mục chứa. Không chỉnh README, source, schema, migrations, dependencies, lockfile, deploy config hoặc test source. Không tự tạo branch, commit, push, merge hay deploy. Không chạy migrate/seed/truncate/drop, không ghi dữ liệu Supabase hoặc đổi Cloudflare/Worker.

Kết quả đối chiếu cuối audit: **111/111 file baseline giữ nguyên SHA-256**, không có file baseline bị sửa/xóa; chỉ thêm báo cáo này. Branch và HEAD giữ nguyên; các trạng thái Git có sẵn không thay đổi. Kiểm tra báo cáo xác nhận 48 mã bằng chứng đều được định nghĩa, 96 liên kết source/định nghĩa trỏ tới file và số dòng hợp lệ, code fences cân bằng. Đây là kiểm tra tính toàn vẹn/phạm vi tài liệu, không thay thế bài kiểm thử security.

**Cần phê duyệt tiếp theo:** cho phép chuyển sang **Giai đoạn 2 — thiết kế chi tiết**, lấy hướng B làm phương án sơ bộ; làm rõ F02/F03 về transaction/gate và F05/F06 về correlation/semantic events. Khi được duyệt mới tạo `02-architecture-design.md`, đề xuất schema/API/file changes/permissions/rules/testing/rollback để xem xét ở Điểm dừng 2.

**DỪNG ở Giai đoạn 1.** Báo cáo này không phải phê duyệt migration, implementation hoặc production change.

## Phụ lục A. Chỉ mục bằng chứng source

Các liên kết dùng đường dẫn tương đối từ thư mục báo cáo; số dòng chỉ áp dụng cho working tree đã khảo sát. Nội dung technical findings dẫn mã E tương ứng và tên hàm trong phần phân tích.

| Mã | File / vị trí | Hàm hoặc bằng chứng |
| --- | --- | --- |
| E01 | [backend/src/app.ts:21](../../backend/src/app.ts#L21) | createDispatcher/dispatch, UUID/finish/reply, gate trước body/transaction, console |
| E02 | [api/index.ts:5](../../api/index.ts#L5) | fetch adapter, rewrite error trước dispatch, ipAddress |
| E03 | [backend/src/middleware/security.ts:10](../../backend/src/middleware/security.ts#L10) | assertRequestAccess, audit:40, authorize:45, csrf:52, session:55 |
| E04 | [backend/src/models/database.ts:46](../../backend/src/models/database.ts#L46) | transaction/batch/requestTransaction:72; SQL execution:30, TLS/pool:9 |
| E05 | [backend/src/models/zeroTrustModel.ts:9](../../backend/src/models/zeroTrustModel.ts#L9) | zeroTrustSession, read-only preflight, Active/deleted_at, ambiguous role reject |
| E06 | [backend/src/config/zeroTrustPolicy.ts:42](../../backend/src/config/zeroTrustPolicy.ts#L42) | classifyZeroTrustRequest, requiresIap:324, requiredApiPermission:330 |
| E07 | [backend/src/middleware/zeroTrustAccess.ts:104](../../backend/src/middleware/zeroTrustAccess.ts#L104) | verifyAccessJWT; normalizeAccessConfig:32, JWKS resolver:83 |
| E08 | [backend/src/middleware/zeroTrustGate.ts:24](../../backend/src/middleware/zeroTrustGate.ts#L24) | reject, checkZeroTrustSession:29, checkZeroTrustGate:45, executeAfterZeroTrustGate:77 |
| E09 | [backend/src/config/workerProxy.ts:21](../../backend/src/config/workerProxy.ts#L21) | workerProxyContext, constant-time shared-secret check, validated IP |
| E10 | [cloudflare/lumina-zt-demo/worker.mjs:26](../../cloudflare/lumina-zt-demo/worker.mjs#L26) | createWorkerProxy/fail, whitelist:4, early return:29, forwarding:64, response headers:84 |
| E11 | [backend/src/config/apiPath.ts:2](../../backend/src/config/apiPath.ts#L2) | apiPath, grammar các API hiện hữu |
| E12 | [backend/src/controllers/apiController.ts:21](../../backend/src/controllers/apiController.ts#L21) | handle, access:46, roles:161, activity:176, catch:204 |
| E13 | [backend/src/services/authService.ts:7](../../backend/src/services/authService.ts#L7) | auth: login failure/success, register, SMTP warning:58, reset/logout/password audit |
| E14 | [backend/src/services/catalogService.ts:30](../../backend/src/services/catalogService.ts#L30) | mutateEntity, soft-delete:40, CHANGE_ROLE:81, CRUD audit:83 |
| E15 | [backend/scripts/runtime-role.ts:12](../../backend/scripts/runtime-role.ts#L12) | GRANT/REVOKE, audit revoke:16, RLS policy:24 |
| E16 | [backend/src/services/mediaService.ts:4](../../backend/src/services/mediaService.ts#L4) | recordUpload, assertMediaAccess:9 |
| E17 | [backend/src/config/runtime.ts:6](../../backend/src/config/runtime.ts#L6) | runtime config, production checks:21, Supabase Storage:38 |
| E18 | [vercel.json:1](../../vercel.json#L1) | build/output/function/rewrites/headers; không có cron |
| E19 | [backend/src/server.ts:15](../../backend/src/server.ts#L15) | createAppServer, early reject, healthz, dispatch, exception logging:80 |
| E20 | [frontend/src/App.tsx:16](../../frontend/src/App.tsx#L16) | sections/titles/route, useRef:30, load:98, IAP state:152, sidebar/render:157 |
| E21 | [frontend/src/components/lumina/system-pages.tsx:8](../../frontend/src/components/lumina/system-pages.tsx#L8) | RolesPage:8, ReportsPage:29, ActivityPage:63 |
| E22 | [database/migrations/001_initial.sql:2](../../database/migrations/001_initial.sql#L2) | activity schema; notifications:67, tokens:108, rate_limits:147, roles/session/users, FK:213, index:253 |
| E23 | [database/migrations/004_user_soft_delete.sql:1](../../database/migrations/004_user_soft_delete.sql#L1) | deleted_at, status check, partial unique indexes |
| E23A | [frontend/src/lib/client.ts:10](../../frontend/src/lib/client.ts#L10) | APIError/requestId, api:13, error fallback:44, downloadCSV:49 |
| E24 | [backend/src/models/systemModel.ts:5](../../backend/src/models/systemModel.ts#L5) | notification read query; permission queries:7; activity latest1000:13 |
| E25 | [backend/src/models/migrate.ts:5](../../backend/src/models/migrate.ts#L5) | migrate, schema_migrations và checksum |
| E26 | [package.json:1](../../package.json#L1) | engines/scripts/dependencies, không có collector SIEM trong manifest |
| E27 | [scripts/security-evidence.mjs:1](../../scripts/security-evidence.mjs#L1) | local command evidence, output/manifest/hash |
| E28 | [scripts/zero-trust-evidence.mjs:7](../../scripts/zero-trust-evidence.mjs#L7) | test evidence directory, commands và source hashes |
| E29 | [cloudflare/lumina-zt-demo/wrangler.jsonc:1](../../cloudflare/lumina-zt-demo/wrangler.jsonc#L1) | Worker vars, upstream/public origin, workers_dev |
| E30 | [backend/src/models/catalogModel.ts:3](../../backend/src/models/catalogModel.ts#L3) | user query, notification audience/target/read:6, softDeleteUser:12, revoke sessions:20 |
| E31 | [backend/src/models/securityModel.ts:3](../../backend/src/models/securityModel.ts#L3) | throttle upsert, audit insert:5, session/permissions:6 |
| E32 | [backend/src/services/profileService.ts:8](../../backend/src/services/profileService.ts#L8) | updateProfile, email reauth/revoke/audit:15 |
| E33 | [backend/src/services/mailService.ts:1](../../backend/src/services/mailService.ts#L1) | SMTP reset email; không phải log collector |
| E34 | [backend/src/services/businessService.ts:6](../../backend/src/services/businessService.ts#L6) | inventory/orders/audit/dashboard/reports |
| E35 | [backend/src/services/shoppingService.ts:29](../../backend/src/services/shoppingService.ts#L29) | myOrders/checkout/ownership/cancelMyOrder, CHECKOUT_COD:57, CANCEL_OWN_ORDER:71 |
| E36 | [backend/src/models/authModel.ts:3](../../backend/src/models/authModel.ts#L3) | failed_attempts/locked_until, reset tokens, session revoke |
| E37 | [backend/src/services/demoSeedService.ts:6](../../backend/src/services/demoSeedService.ts#L6) | permissionNames/defaults; demo SYSTEM_SEED qua demoSeedModel.ts:20 và fashionDemoSeedService.ts:134 |
| E38 | [database/migrations/002_customer_checkout.sql:1](../../database/migrations/002_customer_checkout.sql#L1) | buyer ownership, target notifications và indexes |
| E39 | [.github/workflows/ci.yml:1](../../.github/workflows/ci.yml#L1) | CI Node24, ci/typecheck/audit, chưa bật DB tests |
| E40 | [database/harden-supabase.sql:1](../../database/harden-supabase.sql#L1) | tham khảo schema grants/RLS, loại schema khỏi REST exposure |
| E41 | [tests/embedded.ts:13](../../tests/embedded.ts#L13) | PGlite isolation; role/grant assertions:38, audit DELETE denied:46 |
| E42 | [tests/zero-trust-dispatch.ts:58](../../tests/zero-trust-dispatch.ts#L58) | response Request ID, blocked helper:67, cấm transaction/controller/query/write trước gate |
| E43 | [frontend/src/components/lumina/dashboard.tsx:7](../../frontend/src/components/lumina/dashboard.tsx#L7) | RevenueChart/Recharts, dashboard business metrics |
| E44 | [frontend/src/components/lumina/entity-page.tsx:7](../../frontend/src/components/lumina/entity-page.tsx#L7) | allowed/useList, EntityPage:67, user status action:98 |
| E45 | [frontend/src/components/lumina/ui.tsx:15](../../frontend/src/components/lumina/ui.tsx#L15) | Modal, ErrorBox:37, Empty:40, Metric:50, Table:56, Pager:66, DetailGrid:72; Badge:5 |
| E46 | [tests/zero-trust-security.ts:3](../../tests/zero-trust-security.ts#L3) | dotenv/test DB isolation, mocked pool.connect:12 |
| E47 | [tsconfig.json:1](../../tsconfig.json#L1) | noEmit/strict và include scope |

[E01]: ../../backend/src/app.ts#L21
[E02]: ../../api/index.ts#L5
[E03]: ../../backend/src/middleware/security.ts#L10
[E04]: ../../backend/src/models/database.ts#L46
[E05]: ../../backend/src/models/zeroTrustModel.ts#L9
[E06]: ../../backend/src/config/zeroTrustPolicy.ts#L42
[E07]: ../../backend/src/middleware/zeroTrustAccess.ts#L104
[E08]: ../../backend/src/middleware/zeroTrustGate.ts#L24
[E09]: ../../backend/src/config/workerProxy.ts#L21
[E10]: ../../cloudflare/lumina-zt-demo/worker.mjs#L26
[E11]: ../../backend/src/config/apiPath.ts#L2
[E12]: ../../backend/src/controllers/apiController.ts#L21
[E13]: ../../backend/src/services/authService.ts#L7
[E14]: ../../backend/src/services/catalogService.ts#L30
[E15]: ../../backend/scripts/runtime-role.ts#L12
[E16]: ../../backend/src/services/mediaService.ts#L4
[E17]: ../../backend/src/config/runtime.ts#L6
[E18]: ../../vercel.json#L1
[E19]: ../../backend/src/server.ts#L15
[E20]: ../../frontend/src/App.tsx#L16
[E21]: ../../frontend/src/components/lumina/system-pages.tsx#L8
[E22]: ../../database/migrations/001_initial.sql#L2
[E23]: ../../database/migrations/004_user_soft_delete.sql#L1
[E23A]: ../../frontend/src/lib/client.ts#L10
[E24]: ../../backend/src/models/systemModel.ts#L5
[E25]: ../../backend/src/models/migrate.ts#L5
[E26]: ../../package.json#L1
[E27]: ../../scripts/security-evidence.mjs#L1
[E28]: ../../scripts/zero-trust-evidence.mjs#L7
[E29]: ../../cloudflare/lumina-zt-demo/wrangler.jsonc#L1
[E30]: ../../backend/src/models/catalogModel.ts#L3
[E31]: ../../backend/src/models/securityModel.ts#L3
[E32]: ../../backend/src/services/profileService.ts#L8
[E33]: ../../backend/src/services/mailService.ts#L1
[E34]: ../../backend/src/services/businessService.ts#L6
[E35]: ../../backend/src/services/shoppingService.ts#L29
[E36]: ../../backend/src/models/authModel.ts#L3
[E37]: ../../backend/src/services/demoSeedService.ts#L6
[E38]: ../../database/migrations/002_customer_checkout.sql#L1
[E39]: ../../.github/workflows/ci.yml#L1
[E40]: ../../database/harden-supabase.sql#L1
[E41]: ../../tests/embedded.ts#L13
[E42]: ../../tests/zero-trust-dispatch.ts#L58
[E43]: ../../frontend/src/components/lumina/dashboard.tsx#L7
[E44]: ../../frontend/src/components/lumina/entity-page.tsx#L7
[E45]: ../../frontend/src/components/lumina/ui.tsx#L15
[E46]: ../../tests/zero-trust-security.ts#L3
[E47]: ../../tsconfig.json#L1

## Phụ lục B. Nguồn tham chiếu bên ngoài

- [NIST SP 800-207 — Zero Trust Architecture](https://csrc.nist.gov/pubs/sp/800/207/final): đối chiếu mô hình danh tính/tài nguyên/quyết định truy cập, không dùng làm chứng nhận cấu hình LUMINA.
- [OWASP Logging Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html): event context, loại trừ secret, bảo vệ/kiểm thử logging, monitoring/alerting.
- [Cloudflare Ray ID](https://developers.cloudflare.com/fundamentals/reference/cloudflare-ray-id/): giới hạn dùng Ray ID khi truy vết và đối chiếu.

Các nguồn được đọc phục vụ audit ngày 02/12/2026; không xác minh account, gói dịch vụ hoặc retention của dự án.
