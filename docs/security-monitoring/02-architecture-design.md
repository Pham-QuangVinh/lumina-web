# Giai đoạn 2 — Thiết kế Security Monitoring theo hướng B

**Dự án:** LUMINA — “Triển khai kiến trúc Zero Trust bảo vệ ứng dụng Web nội bộ bằng Identity-Aware Proxy”.  
**Ngày:** 02/12/2026, Asia/Saigon.  
**Trạng thái:** ĐỀ XUẤT CHỜ PHÊ DUYỆT tại Điểm dừng 2. Chỉ có tài liệu; chưa có migration hoặc implementation mới.  
**Cơ sở:** người dùng chọn hướng B và cho phép Giai đoạn 2; [báo cáo audit](01-project-audit.md), đặc biệt F01–F14.

Các phần để duyệt: [quyết định kiến trúc](#2-các-quyết-định-kiến-trúc-cần-phê-duyệt), [transaction/lifecycle](#3-luồng-dữ-liệu-transaction-và-lifecycle), [taxonomy](#4-event-taxonomy-severity-và-nguồn-chuẩn), [schema](#5-data-minimization-và-schema-proposal), [quyền/retention](#6-quyền-database-retention-và-bảo-toàn-lịch-sử), [rules](#7-rules-concurrency-dedup-và-flooding), [workflow](#8-alert-workflow-và-auditing), [API](#9-rbac-routing-và-api-contracts), [UI](#10-giao-diện-admin-và-trạng-thái-dữ-liệu), [kiểm thử](#13-kế-hoạch-kiểm-thử-và-bằng-chứng-cần-có), [migration/rollback](#14-migration-plan-và-rollback-kỹ-thuật), [file changes](#15-file-mới-và-file-cần-sửa-ở-giai-đoạn3), [Điểm dừng 2](#18-điểm-dừng-2--nội-dung-cần-phê-duyệt).

## 1. Mục tiêu, baseline và phạm vi

Thiết kế một module Admin theo dõi sự kiện backend, tạo cảnh báo theo quy tắc rõ ràng và lưu lịch sử xử lý. Giữ Activity Logs làm nguồn chuẩn của các thao tác auth/admin đã được ghi; bổ sung dữ liệu cho quyết định bảo mật hiện chưa lưu, không xây SIEM.

Baseline kiểm tra lại: root `D:\2026-2027\TLCN\InterWeb\lumina-mvc-vercel`, branch `research/zero-trust`, HEAD `60490470bd8e5040c0587c906e1757399627a94e`. Working tree có các thay đổi từ trước và báo cáo Giai đoạn 1; không chuyển branch hoặc sửa chúng. Đã lập SHA-256 baseline 112 file không chứa cấu hình bí mật để đối chiếu cuối giai đoạn.

### 1.1. Có trong phiên bản đầu

- Security Overview, Events, Alerts và chi tiết, filter/date/search, keyset pagination, export có giới hạn.
- Sự kiện auth/admin từ Activity Logs; sự kiện deny/error từ điểm quyết định backend; request ID và metadata đã giới hạn.
- Rule tĩnh có cấu hình/version trong source, dedup khi nhiều instance, workflow alert có optimistic concurrency và history.
- Thu thập theo cơ chế best effort có quản lý lifecycle; độc lập với transaction nghiệp vụ; công khai giới hạn mất/trễ dữ liệu.
- Admin có quyền theo RBAC hiện có; Employee/Guest bị chặn ở API và UI.
- Kiểm thử regression, fault injection, concurrency và đo hiệu năng trước đề xuất triển khai.

### 1.2. Ngoài phạm vi

Cloudflare Access/Posture/Gateway/Admin Logs ingestion, Vercel CDN log ingestion, sửa Worker/Access/SSO/MFA/Device Trust, tự động block user, email/Slack alert, rule editor, SIEM, durable queue mới, tự deploy hoặc chạy SQL production. Không phát sinh DEVICE_TRUST_FAILED từ HTTP403 backend. Không có dữ liệu mẫu trên production.

## 2. Các quyết định kiến trúc cần phê duyệt

| ADR | Quyết định | Lý do / đánh đổi |
| --- | --- | --- |
| D01 | Giữ Activity Logs là nguồn chuẩn; chỉ thêm 2 cột ngữ cảnh nullable, không đổi action cũ | Có correlation/diff mà không nhân bản login/admin events hoặc đổi UI cũ |
| D02 | Thêm 3 bảng: security_events, security_alerts, security_alert_history; một view security_event_feed | Tách quyết định bảo mật, alert và lịch sử; chưa cần bảng rule/assignee/outbox |
| D03 | Gate/controller thu thập fact trong bộ nhớ; DB telemetry chỉ sau dispatcher kết thúc | Bảo toàn gate trước nghiệp vụ, không mất deny theo rollback |
| D04 | Vercel dùng waitUntil từ dependency đang có; local dùng task có theo dõi sau response | Không dùng promise bỏ mặc; vẫn không đảm bảo delivery khi process/DB/platform lỗi |
| D05 | Event persistence và alert detection ở hai transaction riêng, dùng connection rõ ràng | Detector lỗi không rollback event đã lưu; không tham gia transaction/advisory lock nghiệp vụ |
| D06 | Rule mặc định 5 login failures/10 phút, 5 permission denies/5 phút, 3 mismatch/10 phút; có rule thay đổi quyền nhạy cảm | Phù hợp đồ án; chưa phải ngưỡng được benchmark/tuning thực tế |
| D07 | Reuse activity.view cho đọc và role.manage cho thao tác quản lý, ánh xạ tại một policy chung | Hai quyền hiện chỉ Admin; không thêm permission IDs hoặc thay quyền mặc định |
| D08 | Detector online + đối soát thủ công có giới hạn; không thêm cron/queue trong bản đầu | Khôi phục việc đánh giá trên log đã lưu; không khôi phục được event chưa từng lưu |
| D09 | Log IP mới dưới dạng HMAC, không lưu raw Access identity/token/header/body | Giảm dữ liệu cá nhân; cần thêm secret HMAC và phân biệt actor với target |
| D10 | Giữ logs cũ, không backfill giả request ID/severity/diff | Legacy records được gắn nhãn thiếu ngữ cảnh; không dùng cho detector mới |

D07 là ánh xạ capability riêng cho module v1: tên quyền role.manage được tái sử dụng vì chỉ Admin có thể quản lý. Không đồng nghĩa alert cập nhật phân quyền. Nếu cần tách nhóm quản trị giám sát trong tương lai, bổ sung permission riêng bằng một thay đổi được duyệt; không mở rộng quyền Employee lúc này.

## 3. Luồng dữ liệu, transaction và lifecycle

### 3.1. Luồng tổng thể

```mermaid
flowchart TD
    P[Cloudflare Access / Worker<br/>giữ nguyên] --> A[API adapter hoặc server local]
    A --> C[Request observation context<br/>chỉ bộ nhớ, có UUID phía server]
    C --> G[Zero Trust gate / session / RBAC / CSRF]
    G -->|Deny| D[Fact nguyên nhân, không body/business DB]
    G -->|Allow| B[Transaction nghiệp vụ hiện hữu]
    B --> L[Activity Logs + ngữ cảnh tùy chọn<br/>cùng transaction hiện hữu]
    B --> R[COMMIT hoặc ROLLBACK hiện hữu]
    D --> F[Dispatcher kết thúc với response giữ nguyên]
    R --> F
    F --> O[Trả response, schedule task được quản lý]
    O --> E[Transaction telemetry 1<br/>INSERT security_events idempotent]
    E --> K[Transaction telemetry 2<br/>rule lock, count, upsert alert/history]
    L --> V[security_event_feed<br/>projection Activity + decision events]
    E --> V
    V --> U[Admin Overview / Events / export]
    K --> U
```

Cloudflare deny trước origin không đi qua luồng này. Sơ đồ không xác nhận policy hoặc dữ liệu live của Cloudflare/Vercel/Supabase.

### 3.2. Bảo toàn gate và test invariant

Source hiện gọi gate trước đọc body, requestTransaction và controller ([app.ts:59](../../backend/src/app.ts#L59)); test `blocked()` kiểm tra không có DB write/business transaction/controller, missing/invalid JWT không query DB và không đọc body ([zero-trust-dispatch.ts:66](../../tests/zero-trust-dispatch.ts#L66)).

Thiết kế giữ nguyên các assertion này khi kiểm tra dispatcher:

1. `observeRequest()` tạo AsyncLocalStorage context độc lập, không mở connection, không lookup actor thêm và không parse token chưa verify.
2. Hook chỉ ghi enum/fact đã có từ nhánh kiểm tra vào context. Không INSERT/await logger trong verify/gate/authorize hoặc trước gate.
3. Dispatcher giữ kiểu trả Response. Adapter lấy snapshot đã lọc sau khi dispatch promise settle rồi mới yêu cầu scheduler flush.
4. Test dispatcher dùng observer/scheduler giả chưa flush, kiểm tra đầy đủ boundary cũ. Test lifecycle riêng gọi flush sau đó và chỉ cho phép telemetry SQL đã liệt kê.
5. **Ngoại lệ kiến trúc được đề xuất rõ:** toàn bộ invocation có thể ghi bảng telemetry sau khi gate đã quyết định từ chối. Cam kết “không DB ở gate/dispatch reject” không được trình bày thành “invocation này tuyệt đối không ghi DB ở mọi thời điểm”. Không xóa assertion cũ để che thay đổi.

`waitUntil` không đảm bảo task bắt đầu sau khi client nhận byte cuối. Điều bảo đảm ở code là task được tạo sau khi dispatcher và transaction đã settle; không I/O telemetry trong gate hoặc transaction nghiệp vụ. Nếu yêu cầu tuyệt đối không ghi DB trong toàn bộ invocation có JWT sai, phải đổi sang external collector; không thể đồng thời giữ yêu cầu đó và lưu deny trực tiếp bằng backend.

### 3.3. Observation context và chuẩn hóa lỗi

Context giữ requestId, thời điểm server, method/route template đã chuẩn hóa, actor/target đã xác định, clientKey HMAC, fact list tối đa 8 và audit references. Không giữ Request, raw body/headers/token/session object trong snapshot cho task nền.

- Dùng UUID từ dispatcher làm requestId duy nhất; không nhận requestId tùy ý của caller. `App.tsx` useRef counter không tham gia correlation.
- JWT verifier giữ reason nội bộ chi tiết như JWT_EXPIRED nhưng public response vẫn IAP_TOKEN_INVALID/status cũ. Không sửa quyết định verify hoặc error body hiện tại.
- `AppError` có private observation fields, tách khỏi public code. `authorize()` chỉ gắn reason vào exception; controller chỉ record khi exception thực sự trở thành response lỗi.
- Không record từ mọi `authorize()` throw: `hasPermission()` có thể bắt exception để kiểm tra khả năng hiển thị bình thường. Những probe đó không phải request vượt quyền.
- Mỗi request có tối đa một primary terminal denial, chọn theo nhánh thực sự quyết định response; không thêm AUTHORIZATION_DENIED chung nếu đã có IAP_IDENTITY_MISMATCH. SMTP failure có thể là fact phụ độc lập.
- Không tạo event chỉ vì status >=400. Validation404/409/422 thông thường tiếp tục là diagnostic; chỉ nhánh kiểm tra bảo mật có fact mới được ghi event.

### 3.4. Activity Logs: context bổ sung và fail-safe

Đề xuất thêm `request_id uuid NULL`, `security_context jsonb NULL`. Action/resource/user_id/IP hiện tại giữ nghĩa cũ. Nhánh audit mới có thể truyền metadata được allowlist, gồm eventType, actor/target, role/status trước/sau hoặc tập permission thêm/bớt. Không truyền cả data/user object.

`audit()` hiện đã là phần bắt buộc của transaction nghiệp vụ; thiết kế không tự đổi semantics nếu legacy audit INSERT thất bại. Phần ngữ cảnh Monitoring mới phải không tạo thêm điểm làm request hợp lệ thất bại:

1. Khi capture tắt: dùng đúng legacy INSERT, không tham chiếu cột mới.
2. Khi capture bật: chuẩn hóa metadata trong bộ nhớ; lỗi chuẩn hóa chuyển metadata thành NULL và diagnostic hữu hạn.
3. Enhanced INSERT đặt trong SAVEPOINT riêng do backend tạo tên cố định/nội bộ an toàn. Nếu lỗi cột/constraint metadata, rollback về savepoint rồi thực hiện legacy INSERT một lần.
4. Không chạy lại legacy INSERT mù khi connection lỗi/COMMIT không rõ kết quả. Lỗi audit gốc/connection vẫn theo rollback hiện tại.
5. Dùng audit ID trả từ INSERT để tạo reference trong bộ nhớ. Chỉ dùng reference cho detector sau COMMIT đã xác nhận; SQL có SELECT lại ID/requestId để tránh dùng ref từ savepoint/transaction bị rollback.

Cơ chế SAVEPOINT tăng round trip trên request có audit khi capture bật; phải đo riêng, không hứa latency bằng 0. Giữ `GET /api/activity` bằng explicit legacy column projection thay vì SELECT l.*, để cột mới không tự lọt vào API/CSV cũ. Không cấp UPDATE log để enrich dữ liệu sau commit.

### 3.5. Flush và độ tin cậy

- Vercel: adapter đăng ký promise đã catch bằng `waitUntil`; import đang có trong `@vercel/functions`, không cần dependency mới. Local: task khởi động sau `res.finish`, tracked Set có giới hạn; SIGTERM drain tối đa trong thời gian shutdown hiện có.
- Có tối đa 4 batch đang chờ/chạy trên mỗi process, một batch chạy tại một thời điểm, tối đa 8 fact/batch. Overflow tạo diagnostic đếm dropped events, không lưu payload đầy đủ hoặc chặn nghiệp vụ. Đây không phải quota phân tán toàn deployment.
- Ngân sách khởi điểm 3 giây/batch, timeout câu lệnh 750ms, lock timeout 100ms; acquisition có deadline và release connection nếu được cấp sau deadline. Không dùng Promise.race rồi bỏ connection/query đang chạy.
- Dùng pool hiện hữu, lấy/release explicit client cho từng transaction; không gọi run()/transaction() nếu có nguy cơ join context nghiệp vụ. Không lấy global advisory lock `728341901` của business writes.
- Transaction 1 lưu events idempotent, commit trước. Transaction 2 đọc nguồn đã commit và đánh giá rules; lỗi detector chỉ rollback alerts/history, events vẫn còn. Tối đa một retry transient trong budget với cùng eventId/dedup key; không retry vô hạn.
- Diagnostic chỉ gồm code cố định, requestId/batch ID, số event, stage và error class/code allowlist; không raw exception message/SQL/connection string. Không đưa diagnostic vào chính recorder để tránh recursion.

**Assurance:** đây là best-effort collection, không phải exactly-once delivery hay durable queue. Process crash, overflow, DB lỗi hoặc function timeout có thể mất decision event. Auth/admin audit đã commit vẫn ở Activity Logs; đối soát có thể đánh giá lại các record đó. Không thể tái tạo fact chưa lưu bằng suy đoán.

Vercel nêu waitUntil dùng cùng timeout với Function và có thể bị hủy khi timeout; maxDuration trong repo hiện 30 giây. Không tăng maxDuration trong thiết kế v1. [Tài liệu waitUntil](https://vercel.com/docs/functions/functions-api-reference/vercel-functions-package#waituntil).

## 4. Event taxonomy, severity và nguồn chuẩn

### 4.1. Quy tắc nhận diện

`eventType` và `reasonCode` là enum do server gán ở nhánh quyết định, không parse từ message hoặc request body. Mỗi item có source key duy nhất: `a.ID` cho Activity Logs, `s.UUID` cho decision event. Không lưu thêm bản sao security_events cho một action đã có canonical audit row.

| Category / eventType | Nguồn và trigger chính xác | Severity mặc định | Attribution / giới hạn |
| --- | --- | --- | --- |
| AUTHENTICATION / LOGIN_SUCCESS | Activity action LOGIN đã commit | LOW | actor là user đăng nhập; không chứng minh SSO/MFA vừa xảy ra |
| AUTHENTICATION / LOGIN_FAILED | Activity LOGIN_FAILED khi user không tồn tại hoặc password sai | LOW | actor NULL; target là account bị thử nếu đã lookup được |
| AUTHENTICATION / LOGOUT | Activity LOGOUT đã commit | LOW | actor từ session trước logout |
| AUTHENTICATION / PASSWORD_RESET, PASSWORD_CHANGED | Activity RESET_PASSWORD/CHANGE_PASSWORD đã commit | LOW | không lưu token/password hoặc hash |
| AUTHENTICATION / AUTHENTICATION_REQUIRED | Protected request không resolve được session | LOW | reason SESSION_UNAVAILABLE; không khẳng định expired |
| AUTHENTICATION / AUTHENTICATION_DENIED | Login bị chặn do Pending/Locked/tạm khóa | LOW | reason ACCOUNT_PENDING/ACCOUNT_LOCKED/TEMPORARY_LOCKOUT đã biết từ auth branch |
| AUTHENTICATION / ACCOUNT_DISABLED | Login gặp account thực sự Disabled | MEDIUM | target account, không phải người gửi được xác minh |
| AUTHORIZATION / AUTHORIZATION_DENIED | Exception permission/staff-role trở thành final response | MEDIUM | có requiredPermission nếu là enum hợp lệ; không log capability probes |
| AUTHORIZATION / RESOURCE_ACCESS_DENIED | Nhánh kiểm tra resource kết luận truy cập bị từ chối/không tìm thấy trong scope | MEDIUM | reason ACCESS_OR_NOT_FOUND nếu source không phân biệt được hai nguyên nhân |
| ZERO_TRUST / ACCESS_JWT_MISSING | Gate yêu cầu assertion nhưng không có | MEDIUM | không query session để enrich actor |
| ZERO_TRUST / ACCESS_JWT_INVALID | Verifier thực sự reject signature/issuer/audience/claims | MEDIUM | không giữ JWT hoặc claims chưa verify |
| ZERO_TRUST / ACCESS_JWT_EXPIRED | Verifier bắt đúng jose.errors.JWTExpired | LOW | public error vẫn như hiện tại; không gán mọi INVALID thành EXPIRED |
| ZERO_TRUST / IAP_IDENTITY_MISMATCH | JWT đã verify, email không khớp session | MEDIUM | actor phản ánh session LUMINA, không khẳng định danh tính IdP là cùng người; không lưu hai email |
| ZERO_TRUST / ZERO_TRUST_POLICY_DENIED | Policy classifier DENY hoặc staff policy reject có reason rõ | MEDIUM | không suy posture failure |
| ZERO_TRUST / IAP_UNAVAILABLE | JWKS/config/session preflight service không sẵn sàng | MEDIUM | error vận hành, không tự tạo tấn công/CRITICAL |
| ADMINISTRATION / USER_CREATED | Activity REGISTER hoặc CREATE_USERS đã commit | LOW | target là hồ sơ mới; actor NULL cho đăng ký công khai, Admin cho tạo nội bộ |
| ADMINISTRATION / USER_DISABLED, USER_LOCKED, USER_ENABLED | UPDATE_USERS có status trước/sau thực sự khác | MEDIUM / MEDIUM / LOW | dựa snapshot trong transaction, không parse resource text |
| ADMINISTRATION / USER_DELETED | DELETE_USERS đã commit | MEDIUM | xóa mềm; không tạo thêm USER_DISABLED cho cùng row |
| ADMINISTRATION / ROLE_CHANGED | CHANGE_ROLE có oldRole khác newRole, target đã tồn tại | MEDIUM | role assignment không đổi không được gọi là ROLE_CHANGED |
| ADMINISTRATION / PERMISSION_CHANGED | CHANGE_PERMISSION có added/removed permission không rỗng | MEDIUM | chỉ lưu permission names allowlist, không arbitrary JSON |
| ADMINISTRATION / RECOVERY_EMAIL_CHANGED | CHANGE_RECOVERY_EMAIL đã commit | MEDIUM | không lưu email cũ/mới |
| ADMINISTRATION / MONITORING_DATA_READ, MONITORING_EXPORTED | Decision event khi API Monitoring chuẩn bị xong response đọc/export | LOW | chưa có audit nguồn cũ nên lưu security_events, không tạo Activity row; không đưa vào detector |
| ADMINISTRATION / ALERT_RECONCILIATION_REQUESTED | Decision event cho yêu cầu reconcile của Admin | LOW | chỉ run ID/range/row count; không request body tùy ý |
| OPERATIONAL / PASSWORD_RESET_DELIVERY_FAILED | Nhánh SMTP catch thực sự xảy ra | MEDIUM | fact phụ; không lưu địa chỉ SMTP/stack/credentials |
| OPERATIONAL / CSRF_DENIED, PROXY_REJECTED, REQUEST_SECURITY_REJECTED | Nhánh CSRF/proxy/origin/method security check xác định lý do | MEDIUM | chỉ reason enum; không coi mọi validation error là event |

SESSION_EXPIRED, OWNERSHIP_CHECK_FAILED chỉ được kích hoạt nếu sau này nguồn xác định riêng được nguyên nhân mà không làm đổi boundary. REPEATED_FORBIDDEN_REQUESTS là tên rule/alert, không phải event phát sinh thêm cho mỗi403. SECURITY_POLICY_CHANGED/SENSITIVE_CONFIGURATION_CHANGED ngoài app, DEVICE_TRUST_FAILED, Gateway events chưa hỗ trợ. Không sinh các loại này từ suy đoán.

### 4.2. Severity matrix

| Mức | Điều kiện | Ví dụ / sử dụng |
| --- | --- | --- |
| LOW | Hoạt động thông thường hoặc lỗi đơn lẻ thường gặp | login/logout, JWT hết hạn, yêu cầu session |
| MEDIUM | Quyết định deny hoặc thay đổi nhạy cảm cần xem xét | permission deny, JWT invalid, identity mismatch, thay role |
| HIGH | Rule có bằng chứng đủ ngưỡng hoặc cấp quyền đặc biệt | chuỗi failures/denies, cấp Admin thực sự |
| CRITICAL | Có bằng chứng xâm nhập/vô hiệu hóa bảo vệ đã được xác nhận | v1 không tự phát sinh; không đặt từ một403 hoặc request volume |

Severity của event không bị UPDATE sau khi ghi. Severity của alert là mức rule và snapshot tại thời điểm mở; không sửa lịch sử sự kiện để phản ánh kết quả điều tra. Một event không nhất thiết tạo alert.

### 4.3. Legacy mapping và tránh duplicate

- Activity rows cũ không có context: chỉ map các action có ý nghĩa chắc chắn như LOGIN/LOGIN_FAILED/LOGOUT; gắn `contextQuality=LEGACY`, requestId/method/status để NULL khi không biết. Các action CHANGE_ROLE cũ hiển thị LEGACY_ROLE_ASSIGNMENT, không khẳng định có thay đổi.
- Detector chỉ dùng nguồn mới có `schemaVersion=1` và ngữ cảnh đủ; không tạo hàng loạt cảnh báo từ dữ liệu cũ ngay khi bật feature. Không backfill fact/diff/UUID hoặc biến SYSTEM_SEED thành security event.
- Cùng request có thể có ROLE_CHANGED và USER_DISABLED nếu thực sự đổi cả role lẫn status; là hai facts khác nhau với hai audit rows, không phải đếm hai lần cùng fact.
- Một terminal deny có một decision row và một diagnostic console nếu cần; console không được ingest lại thành decision event thứ hai.

## 5. Data minimization và schema proposal

### 5.1. Contract của event chuẩn hóa

| Trường | Contract |
| --- | --- |
| eventKey | `a.<positive integer>` hoặc `s.<UUID>`; ID nguồn, không ID do browser quyết định |
| occurredAt / recordedAt | UTC ISO8601; decision event có thời điểm quan sát/ghi; Activity dùng created_at nguồn và recordedAt NULL vì không đo riêng ingestion/commit time |
| eventType/category/severity | enum chung cho recorder/query/UI; rule không dựa message |
| actorUserId / targetUserId | integer nullable, phân biệt người có session và account/resource bị tác động |
| actorAssurance | UNKNOWN, SESSION, IAP_ONLY, IAP_SESSION; không coi raw claim là verified |
| requestId | UUID backend; nullable với legacy, không tái tạo |
| method / routeTemplate / statusCode | enum method, canonical template không ID/query, HTTP status thực tế nếu quan sát được; legacy để NULL |
| source / decision / reasonCode | nguồn ACTIVITY_LOG/BACKEND_GATE/BACKEND_AUTHORIZATION/BACKEND_AUTHENTICATION/BACKEND_OPERATIONAL; ALLOW/DENY/ERROR; reason enum |
| clientKey / clientKeyVersion | HMAC-SHA256 của IP đã đi qua trust boundary, key version; không raw IP mới |
| metadata | JSON object allowlist tối đa 4 KiB; không nested object/array tùy ý |

Không chuyển nguyên safeUser/currentUser vào log: chúng vẫn có thể chứa CSRF hoặc thông tin không cần thiết. Không log JWT, password/hash, cookie, Authorization, API key, reset URL, connection URL, raw email đăng nhập hoặc arbitrary query/body/header. HMAC dùng domain separation `security-monitoring:client-ip:v1`; IP không hợp lệ/không biết thì clientKey NULL. Hash này là dữ liệu giả danh, không gọi là dữ liệu vô danh tuyệt đối.

`security_context` của Activity dùng schema riêng: schemaVersion, eventType nullable, actor/target user IDs, targetRoleId khi đổi quyền role, actorAssurance, method, routeTemplate, clientKey/version, role/status trước/sau, assignedRole khi tạo user, added/removed permission names. String giới hạn 64–160 ký tự tùy field; permission arrays tối đa50 phần tử enum. Nếu không giữ được metadata đầy đủ trong budget thì loại context với diagnostic, không cắt diff rồi coi là đủ bằng chứng. Không thu metadata từ body bằng object spread. Legacy `activity_logs.ip` giữ nguyên theo scope, không mở rộng thu IP thô sang bảng mới.

Activity created_at dùng CURRENT_TIMESTAMP của transaction hiện tại, không phải thời điểm COMMIT hoặc thời điểm client nhận response. Feed/rule ghi rõ dùng timestamp nguồn này; không tính ingestion latency cho Activity từ một timestamp không được đo. Với Activity, method/route chỉ có khi context có dữ kiện, statusCode vẫn NULL nếu không đo được final response. Không map action thành HTTP200 chỉ để làm đầy cột.

### 5.2. Migration dự kiến

**Chỉ là proposal.** Tên dự kiến `database/migrations/005_security_monitoring.sql`; kiểm tra lại số migration trước implementation. Không tạo file .sql trong giai đoạn này.

| Thay đổi | Chi tiết |
| --- | --- |
| activity_logs | ADD request_id uuid NULL; ADD security_context jsonb NULL, CHECK NULL hoặc JSON object <=4096 bytes |
| security_events | Bảng append-only cho facts chưa có canonical audit row |
| security_alerts | Bản ghi phát hiện, trạng thái và evidence snapshot giới hạn |
| security_alert_history | Audit append-only các lần tạo/chuyển trạng thái alert |
| security_event_feed | View UNION ALL projection activity hợp lệ và security_events; security_invoker=true |
| Quyền/RLS | Revoke quyền công khai, server-only policies, append-only grants, column grants cho alert |
| Permission records | Không thêm/sửa rows permissions/role_permissions; tái sử dụng quyền hiện có theo D07 |

PostgreSQL mục tiêu tối thiểu15 cho security_invoker view. Chưa query version Supabase production; phải xác minh ở staging trước khi dùng DDL, không tự suy phiên bản từ package pg hoặc tài liệu PostgreSQL current.

### 5.3. security_events

| Cột | Kiểu / ràng buộc |
| --- | --- |
| id | uuid PRIMARY KEY; UUID tạo từ recorder |
| dedup_key | varchar(160) NOT NULL UNIQUE; requestId + semantic slot chuẩn, cùng retry giữ nguyên |
| occurred_at | timestamptz NOT NULL, server timestamp |
| recorded_at | timestamptz NOT NULL DEFAULT clock_timestamp() |
| request_id | uuid NOT NULL |
| event_type, category, severity | varchar(64/32/8) NOT NULL, CHECK enum phù hợp |
| actor_user_id, target_user_id | integer NULL REFERENCES users(id) ON DELETE RESTRICT |
| actor_assurance | varchar(16) NOT NULL CHECK enum; default UNKNOWN |
| actor_role | varchar(16) NULL CHECK Admin/Employee/Guest; snapshot khi có session |
| method | varchar(8) NOT NULL CHECK GET/HEAD/POST/PUT/DELETE/OTHER |
| route_template | varchar(160) NOT NULL; chỉ template từ allowlist hoặc /api/:unmatched |
| status_code | smallint NOT NULL CHECK 100–599; status của response đã chọn |
| source, decision, reason_code | varchar(32/8/64) NOT NULL, enum/allowlist |
| client_key | char(64) NULL, CHECK lowercase hex |
| client_key_version | varchar(16) NULL; có đồng thời với client_key |
| metadata | jsonb NOT NULL DEFAULT '{}'; JSON object <=4096 bytes, app validate theo eventType |

Không có password/token/headers/body/user-agent/URL query columns, update_at, soft-delete hoặc event-edit API. FK RESTRICT không xóa lịch sử khi user bị xóa mềm; không dùng CASCADE hoặc SET NULL trên event.

### 5.4. security_alerts

| Cột | Kiểu / ràng buộc |
| --- | --- |
| id | uuid PRIMARY KEY |
| rule_id, rule_version | varchar(64/32) NOT NULL; snapshot rule version tại lần tạo |
| subject_key | varchar(96) NOT NULL: actor:ID, target:ID, role:ID hoặc ip:version:HMAC; không raw identifier |
| subject_kind, subject_user_id, subject_role_id | enum ACTOR/TARGET/ROLE/CLIENT; nullable integer FKs tới users(id)/roles(id), RESTRICT; ACTOR/TARGET có user_id, ROLE có role_id, CLIENT không có hai ID; CHECK loại trừ tổ hợp sai |
| severity | varchar(8) CHECK LOW/MEDIUM/HIGH/CRITICAL |
| status | varchar(16) CHECK OPEN/ACKNOWLEDGED/INVESTIGATING/RESOLVED/FALSE_POSITIVE |
| created_at, updated_at | timestamptz NOT NULL |
| first_matched_at, last_matched_at | timestamptz NOT NULL; từ source events, không update khi replay cùng evidence |
| trigger_count, latest_window_count | integer NOT NULL >=1; trigger_count giữ nguyên, latest_window_count là snapshot count, không phải cumulative counter |
| threshold_snapshot, window_seconds_snapshot | integer NOT NULL >0; điều kiện đã tạo alert |
| last_event_key | varchar(80) NOT NULL; watermark kết hợp last_matched_at |
| evidence_start, evidence_end | timestamptz NOT NULL; khoảng quan sát đã tạo/cập nhật evidence |
| sample_event_keys | jsonb array tối đa10 source keys, scalar allowlist; không toàn bộ payload |
| status_version | integer NOT NULL DEFAULT1, tăng khi đổi trạng thái, không tăng vì refresh evidence |
| last_reviewed_by | integer NULL FK users(id) RESTRICT |
| closed_at, resolution_code | timestamptz / varchar(64) NULL; bắt buộc khi terminal, NULL với active |

Title/description hiển thị từ template rule đã version hóa và facts, không cho browser lưu HTML/free text. Không có field token hoặc rule expression từ user. Alert evidence trỏ đa nguồn bằng eventKey nên không có FK đa hình giả; detail phải phân biệt source expired/not available thay vì bịa record.

### 5.5. security_alert_history

| Cột | Kiểu / ràng buộc |
| --- | --- |
| id | uuid PRIMARY KEY |
| alert_id | uuid NOT NULL FK security_alerts(id) ON DELETE RESTRICT |
| occurred_at | timestamptz NOT NULL DEFAULT clock_timestamp() |
| actor_user_id | integer NULL FK users(id) RESTRICT; NULL cho detector tạo OPEN |
| request_id | uuid NULL; cần có khi Admin thao tác HTTP |
| operation_id | uuid NOT NULL; idempotency key của command, UNIQUE(alert_id,operation_id) |
| command_hash | char(64) NOT NULL; hash của command đã chuẩn hóa, không request body tùy ý |
| from_status, to_status | enum status; from_status NULL chỉ ở lần tạo OPEN |
| reason_code | varchar(64) NOT NULL, enum gắn với transition |
| resulting_version | integer NOT NULL >0 |

Lịch sử này là audit chính thức của workflow, không ghi thêm bản sao ALERT_STATUS_CHANGED vào security_events/Activity Logs. Actor/timestamp/reason/requestId đủ để truy vết. V1 không nhận free-text note, attachment hoặc assignee tùy ý; dropdown reason tránh ghi nhầm secret vào log.

### 5.6. Index, view và giới hạn truy vấn

Index proposal, chỉ tạo trong migration được duyệt:

```sql
CREATE INDEX security_events_time ON security_events (occurred_at DESC, id DESC);
CREATE INDEX security_events_actor_type_time
  ON security_events (actor_user_id, event_type, occurred_at DESC);
CREATE INDEX security_events_client_type_time
  ON security_events (client_key, event_type, occurred_at DESC)
  WHERE client_key IS NOT NULL;
CREATE INDEX security_events_request ON security_events (request_id);
CREATE INDEX activity_security_time ON activity_logs (created_at DESC, id DESC)
  WHERE security_context IS NOT NULL;
CREATE INDEX activity_security_type_target_time
  ON activity_logs ((security_context->>'eventType'), user_id, created_at DESC)
  WHERE security_context IS NOT NULL;
CREATE INDEX activity_request ON activity_logs (request_id)
  WHERE request_id IS NOT NULL;
CREATE UNIQUE INDEX security_alerts_one_active
  ON security_alerts (rule_id, subject_key)
  WHERE status IN ('OPEN','ACKNOWLEDGED','INVESTIGATING');
CREATE INDEX security_alerts_status_time ON security_alerts (status, created_at DESC, id DESC);
CREATE INDEX security_alerts_subject_time ON security_alerts (rule_id, subject_key, created_at DESC);
CREATE INDEX security_alert_history_order ON security_alert_history (alert_id, occurred_at, id);
```

Activity target index dùng user_id vì LOGIN_FAILED hiện lưu target ở đó; role/status events lấy target từ security_context, chỉ thêm expression index cho targetUserId nếu EXPLAIN chứng minh cần. Chưa thêm GIN toàn metadata hoặc partition; index trên severity/category chỉ bổ sung theo benchmark. API dùng filters có giới hạn thời gian, không expose query DSL.

View projection không dùng SELECT * hoặc join password/session tables. User display name nếu cần lấy bằng ID trong query có phép; đánh dấu là tên hiện tại, không giả làm identity snapshot. Feed đọc hai nguồn với source key rõ ràng, không union cả raw Activity row và bản copy cùng fact. Rule/query share mapping tĩnh; legacy SYSTEM_SEED và audit nghiệp vụ không liên quan được loại khỏi security feed.

## 6. Quyền database, retention và bảo toàn lịch sử

### 6.1. Grants/RLS

Không thêm database credential/role hoặc direct Supabase REST access trong v1. Tái sử dụng runtime role lumina_app, nhưng app user luôn được authorize tại backend. RLS theo role server không thay thế Admin/Employee/Guest.

| Đối tượng | lumina_app | PUBLIC / anon / authenticated |
| --- | --- | --- |
| security_events | SELECT, INSERT; không UPDATE/DELETE/TRUNCATE/DDL | Không có quyền |
| security_alert_history | SELECT, INSERT; không UPDATE/DELETE/TRUNCATE/DDL | Không có quyền |
| security_alerts | SELECT, INSERT; UPDATE chỉ các cột mutable liệt kê dưới | Không có quyền |
| security_event_feed | SELECT, security_invoker=true; underlying tables vẫn có RLS | Không có quyền |
| activity_logs | Quyền hiện hữu SELECT/INSERT; giữ cấm UPDATE/DELETE | Không mở quyền mới |

Alert mutable columns: updated_at, last_matched_at, latest_window_count, last_event_key, evidence_start/end, sample_event_keys, status/status_version, last_reviewed_by, closed_at, resolution_code. Không cấp UPDATE id/rule_id/rule_version/subject/severity/created_at/trigger_count/threshold/window snapshot.

Mỗi bảng bật RLS, policy SELECT/INSERT TO lumina_app; alerts thêm policy UPDATE TO lumina_app. Không dùng policy PUBLIC USING(true), security-definer RPC, Supabase anon key hoặc schema exposure để lấy log. Không cấp ownership/BYPASSRLS/TRUNCATE. Database owner quản trị được dữ liệu; không tuyên bố WORM hoặc chống lại database owner.

`runtime-role.ts` hiện blanket GRANT rồi revoke một số bảng. Implementation phải thêm bước cuối xác lập lại quyền chính xác cho 3 bảng mới và view; nếu không, chạy lại db:role sẽ vô tình mở UPDATE/DELETE. Migration phải hỗ trợ role chưa tồn tại ở fresh DB; script runtime-role chạy sau thiết lập sẽ cấp quyền. Revoke các role Supabase có điều kiện tồn tại, không giả định Postgres local luôn có anon/authenticated.

RLS không điều khiển TRUNCATE và owner có quyền đặc biệt; vì vậy kiểm thử cả SQL grants và policy, không chỉ kiểm tra cờ rowsecurity. [PostgreSQL row security](https://www.postgresql.org/docs/current/ddl-rowsecurity.html).

### 6.2. Retention

| Nguồn | Chính sách đề xuất v1 |
| --- | --- |
| Decision events mới | 90 ngày |
| Alert active OPEN/ACKNOWLEDGED/INVESTIGATING | Không tự xóa theo tuổi, không tự RESOLVED |
| Alert terminal + toàn bộ history | 180 ngày sau closed_at, xóa history trước parent trong cùng maintenance transaction |
| Activity Logs đang có | Giữ chính sách hiện tại; thiết kế này không tự purge lịch sử cũ hoặc các context mới của audit |

Maintenance script mới mặc định dry-run, chỉ xác nhận scope/schema/cutoff và row counts. Apply chỉ với kết nối quản trị được cấp riêng, batch nhỏ tối đa1.000 row và explicit apply/confirm arguments. Không expose DELETE API, không cho lumina_app quyền cleanup và không tự tạo cron production. Giai đoạn implementation không chạy script vào Supabase production.

Khi purge event làm evidence source không còn, alert vẫn giữ rule/count/time window/tối đa10 event keys. UI ghi “Nguồn bằng chứng đã hết thời hạn lưu/không còn khả dụng” theo dữ kiện có thể xác minh; không tự tạo bản ghi thay thế. Nếu cần giữ evidence dài hơn90 ngày, phải điều chỉnh retention trước khi dùng cho nghiên cứu dài hạn.

## 7. Rules, concurrency, dedup và flooding

### 7.1. Rule mặc định

Rules nằm trong config TypeScript, có ruleId/version, enabled, event predicate, subject selector, threshold, window, alertSeverity và cooldown. UI chỉ đọc; đổi rule là thay cấu hình/source được review, chưa có rule editor hoặc bảng rules.

| Rule | Tín hiệu / grouping | Ngưỡng khởi điểm | Severity alert | Hạn chế / false positives |
| --- | --- | --- | --- | --- |
| R01 ACCOUNT_LOGIN_FAILURES | LOGIN_FAILED mới, target account đã biết | >=5 trong10 phút / targetUserId | HIGH | Người dùng quên mật khẩu; có sẵn lockout sau nhiều lần sai, không thay lockout |
| R01B UNKNOWN_LOGIN_SOURCE | LOGIN_FAILED mới, target NULL, clientKey biết | >=5 trong10 phút / clientKey | MEDIUM | NAT/mạng dùng chung; không gọi đây là cùng tài khoản hay cùng người |
| R02 REPEATED_FORBIDDEN_REQUESTS | AUTHORIZATION_DENIED với actor có session, không gồm IAP/CSRF/404 mơ hồ | >=5 trong5 phút / actorUserId | HIGH | UI/API lỗi hoặc test quyền; không đếm mọi HTTP403 |
| R03 REPEATED_IDENTITY_MISMATCH | IAP_IDENTITY_MISMATCH, actor là session LUMINA biết được | >=3 trong10 phút / actorUserId | HIGH | Sai account IdP trong browser; không tự khóa hoặc ghi hai email |
| R04 SENSITIVE_PRIVILEGE_CHANGE | ROLE_CHANGED sang Admin hoặc USER_CREATED nội bộ assignedRole Admin: target:UserID; PERMISSION_CHANGED thêm product.delete/order.edit/inventory.edit: role:RoleID | 1 semantic change | HIGH | Thao tác hợp lệ của Admin vẫn cần review; không gọi là xâm nhập |

Cooldown mặc định30 phút sau RESOLVED/FALSE_POSITIVE, cho cùng ruleId/subject. Mỗi predicate chỉ dùng source mới/context đủ; không đếm SYSTEM_SEED, legacy thiếu context, capability probes, các request đọc Monitoring hoặc diagnostic console. Không có rule CRITICAL và chưa bật volume-spike detector vì chưa có baseline traffic.

Các ngưỡng là proposal để kiểm thử, không kết luận phù hợp production. Tuning dựa traffic test/staging, số false positives và mục đích nghiên cứu; không thay đổi HTTP status hay quyền truy cập khi rule khớp.

### 7.2. Detector và chống race nhiều instance

1. Event transaction commit xong hoặc audit references được xác nhận commit thì mới chạy evaluation.
2. Lấy subject keys từ facts đã normalize, tối đa8 candidates/batch. Dùng transaction READ COMMITTED riêng; advisory transaction locks theo hash ruleId/subject, lấy theo thứ tự ổn định để tránh deadlock.
3. Lock namespace khác business lock. Không dùng session advisory locks trên Supabase transaction pooler. Hash collision chỉ làm serialize thừa, không trộn subject khi SELECT vì query vẫn có full key.
4. Sau lock mới COUNT DISTINCT source key trong cửa sổ xảy ra của event, đọc sources đã commit. Query dùng tham số và rule definitions đã review.
5. Khi chưa active và đủ ngưỡng: INSERT OPEN, snapshot count/rule/window/evidence và INSERT history tạo OPEN trong cùng transaction.
6. Khi đã active: update lastMatched/count/sample chỉ khi có evidence watermark mới; không tăng cumulative counter theo số lần evaluator được gọi. Giữ created severity/trigger count, không tự đổi status.
7. Partial unique index một active alert `(rule_id,subject_key)` là lớp bảo vệ DB, không chỉ dựa check-before-insert. Unique conflict được xử lý bằng đọc lại dưới lock.
8. Retry cùng eventId/dedup key, hoặc reconcile lại cùng dữ liệu không thêm event/alert/history hay làm count tăng giả. latest_window_count là count của snapshot query; trigger_count không đổi.

Các advisory lock gắn transaction tự giải phóng khi commit/rollback, phù hợp transaction pooling hơn session lock. [PostgreSQL advisory locks](https://www.postgresql.org/docs/current/explicit-locking.html#ADVISORY-LOCKS).

### 7.3. Watermark, cooldown và terminal alert

Watermark là cặp `(occurredAt,eventKey)` có thứ tự ổn định. Không tạo alert mới từ replay evidence <= watermark của alert terminal gần nhất. Trong cooldown, không mở alert mới cho cùng key; source events vẫn lưu. Sau cooldown chỉ mở khi có evidence mới và cửa sổ mới đạt ngưỡng; không mở lại chỉ vì query cùng dữ liệu cũ.

Active alert tiếp tục cần người xử lý dù không còn event mới. Nếu rule config thay version, active alert giữ snapshot/version đã tạo, không bị thay severity/threshold âm thầm. Cần review/đóng alert theo workflow trước khi phiên rule mới tạo incident mới; UI chỉ ra version cũ/hiện tại nếu khác.

### 7.4. Đối soát và giới hạn flooding

Admin có POST reconcile để đánh giá lại log đã lưu khi task detector từng thất bại. Mặc định lookback15 phút, tối đa24 giờ, tối đa100 subjects/1.000 candidate events mỗi lần. Chạy theo thứ tự event time, dùng watermark/lock/unique constraint như online detector. Nếu vượt giới hạn, trả partial=true và continuation cursor đã validate; không ghi “đã xử lý toàn bộ”. Reconcile không tạo lại event bị mất và không nhập log Cloudflare.

Mỗi run có UUID do server tạo; callback/response ghi số examined/evaluated/opened/updated/suppressed và phạm vi thật. Không chấp nhận rule expression hoặc actor tùy ý từ browser. Operator chủ động chạy tiếp khi partial, không có cron ẩn.

Chống flooding có nhiều lớp nhưng không tuyên bố chống DoS tuyệt đối:

- One active alert/key, cooldown sau terminal; refresh evidence không tạo notification/history từng request.
- Không phát email/Slack/push hoặc notifications per-event trong v1; badge tính từ alert query.
- Recorder buffer/task budget và SQL timeout hữu hạn; nguồn diagnostic không self-ingest.
- Throttle riêng Admin API: đọc120, export5, status30, reconcile4 requests mỗi15 phút/user, tái sử dụng rate_limits. Resume reconcile cũng tính request; UI hiển thị429 và thời gian thử lại, không tự retry vòng lặp.
- Không có sampling ẩn. Nếu overflow, diagnostic ghi số dropped; UI vẫn mô tả collection best effort. Process-local counters không đại diện tổng lost events toàn deployment.

## 8. Alert workflow và auditing

```mermaid
stateDiagram-v2
    [*] --> OPEN: Rule đủ điều kiện
    OPEN --> ACKNOWLEDGED: Admin nhận cảnh báo
    OPEN --> INVESTIGATING: Admin bắt đầu điều tra
    ACKNOWLEDGED --> INVESTIGATING: Admin bắt đầu điều tra
    OPEN --> FALSE_POSITIVE: Admin xác nhận lý do
    ACKNOWLEDGED --> FALSE_POSITIVE: Admin xác nhận lý do
    INVESTIGATING --> FALSE_POSITIVE: Admin kết luận
    INVESTIGATING --> RESOLVED: Admin xác nhận xử lý
    RESOLVED --> [*]
    FALSE_POSITIVE --> [*]
```

Không có auto-resolve, auto-reopen, DELETE hay thay severity thủ công. Đóng RESOLVED cần trạng thái INVESTIGATING và reason REMEDIATED hoặc REVIEWED_NO_FURTHER_ACTION; FALSE_POSITIVE cần USER_ERROR/EXPECTED_ADMIN_CHANGE/AUTHORIZED_TEST/DETECTION_TUNING. ACKNOWLEDGED/INVESTIGATING có reason enum tương ứng. Reason là quyết định của Admin, không chứng minh tấn công hoặc đã có biện pháp kỹ thuật ngoài hệ thống.

Contract command có operationId UUID, expectedVersion, toStatus và reasonCode; không actorUserId tự chọn, free-text note hoặc raw body metadata. Backend lấy actor từ session đã qua IAP/RBAC/CSRF.

Trong transaction của command, lấy cùng rule/subject lock, kiểm tra idempotency command hash trước expected status_version, áp transition, tăng version, append history rồi commit. Retry cùng operationId/payload trả receipt phiên bản đã áp dụng kèm trạng thái alert hiện tại; không đưa snapshot cũ thành trạng thái hiện tại. OperationId cùng nhưng payload khác trả409. Stale version/transition không hợp lệ trả409, UI tải lại. Detector cập nhật evidence không tăng status_version để giảm conflict không cần thiết.

History là phần bắt buộc của alert command: nếu history INSERT không thành công, status không được đổi. Đây là atomic audit của chức năng quản lý, khác telemetry best effort; không để trạng thái đã đổi nhưng lịch sử mất. Không ghi thêm bản copy status change vào decision events hoặc Activity Logs.

## 9. RBAC, routing và API contracts

### 9.1. Capability và enforcement

Policy map đặt một lần trong `shared/securityMonitoring.ts`:

| Capability | Quyền hiện có | Admin | Employee | Guest |
| --- | --- | --- | --- | --- |
| view / query / export / rules | activity.view | Allowed | Denied | Denied |
| manageAlert / reconcile | role.manage | Allowed | Denied | Denied |

Backend vẫn gọi authorize() và gate/session recheck, không chỉ ẩn menu. Hai quyền đang trong adminPermissions nên ngay cả Employee có row permission gán nhầm cũng bị authorize() từ chối như hiện tại. Không thêm quyền mới hoặc sửa quyền Guest/Employee ngoài module.

Các route mới được đưa vào apiPath và Zero Trust classifier dưới scope SENSITIVE / IAP REQUIRED, có mapping requiredApiPermission theo method/action. Canonical `/api/security-monitoring/*` và alias `/workspace/api/security-monitoring/*` đều chịu kiểm soát tương ứng, không có public collector/event ingestion API.

Controller mới chỉ được gọi sau currentUser/assertRequestAccess/user guard/CSRF trong controller chung. Mọi method/route ngoài contract bị policy deny/404/405 theo framework hiện tại; không mở wildcard hoặc bỏ grammar max3 segments.

`requestTransaction` cần case riêng **chỉ cho resource mới**: giữ transaction/CSRF/rollback nhưng không lấy global business advisory lock cho export/reconcile/alert commands. Chúng dùng lock riêng của Monitoring. Tất cả route nghiệp vụ cũ giữ cách khóa hiện tại. Model HTTP nhận explicit client của request transaction qua helper nội bộ; không mở connection thứ hai khi vẫn giữ request client. Model task nền nhận detached client riêng sau dispatch settle. Đây là điểm phải test để tránh cạn pool/deadlock.

### 9.2. Endpoints dự kiến

Tất cả API trả JSON, no-store, có X-Request-ID. IDs trong ví dụ là placeholder, không dữ liệu production.

| Method / canonical endpoint | Capability | Contract chính |
| --- | --- | --- |
| GET /api/security-monitoring/overview | view | from/to, bucket; counters + timeseries + nguồn/coverage |
| GET /api/security-monitoring/events | view | bộ lọc, limit/cursor; items/page/meta |
| GET /api/security-monitoring/events/:eventKey | view | detail a.ID hoặc s.UUID, metadata đã lọc |
| GET /api/security-monitoring/alerts | view | severity/status/rule/subject/date/cursor |
| GET /api/security-monitoring/alerts/:uuid | view | alert, history, evidence preview/availability |
| PUT /api/security-monitoring/alerts/:uuid | manageAlert | operationId, expectedVersion, toStatus, reasonCode |
| GET /api/security-monitoring/rules | view | rule config/version, không secret, chỉ đọc |
| POST /api/security-monitoring/export | export | filters/source, <=5.000 rows và <=2 MiB JSON |
| POST /api/security-monitoring/reconcile | reconcile | from/to hoặc continuation cursor; kết quả có partial flag |

Không dùng PATCH vì dispatcher/Worker hiện không hỗ trợ; không thêm `/alerts/:id/status` vì vượt grammar3 segments. Không đổi Worker hoặc rewrite Vercel; path mới nằm trong prefix đã được proxy/rewrite.

### 9.3. Filters, phân trang và lỗi

- Events: from/to bắt buộc sau áp default7 ngày; tối đa31 ngày mỗi query. UTC ISO8601 rõ timezone, from<to, không cho range tương lai; UI chuyển ngày Asia/Saigon sang UTC.
- Các filter enum: severity, category, eventType, source; actorUserId/targetUserId positive integer; requestId UUID; search tối đa80 ký tự chỉ cho Request ID/User ID/event hoặc reason code, không full-text arbitrary metadata.
- Alerts: default active statuses mọi thời điểm để không giấu incident cũ; terminal/all cần date range <=31 ngày. Date filter của Alerts áp createdAt; trạng thái là trạng thái hiện tại.
- limit mặc định25, tối đa100. Cursor base64url JSON tối đa2 KiB, validate kiểu `(time,eventKey)` hoặc `(time,alertId)` và filter hash. Cursor không được dùng làm tên cột/table/SQL fragment.
- Feed keyset theo occurredAt DESC/eventKey DESC. asOf và filters giữ qua các page; late-arriving events vẫn có thể làm thay đổi dataset giữa các HTTP requests. Không gọi đây là snapshot giao dịch tuyệt đối; refresh từ trang đầu để lấy dữ liệu mới.
- Export dùng một truy vấn/snapshot ngắn nhất quán, allowlist cột, không xuất history/metadata tùy ý. Hơn5.000 rows hoặc2 MiB trả413 EXPORT_LIMIT_EXCEEDED, không cắt mất dữ liệu âm thầm. Client tải JSON qua api(), chọn đúng các cột contract rồi dùng encoder downloadCSV hiện có.
- 400 INVALID_FILTER/CURSOR/ID; 401 thiếu session; 403 do gate/quyền/CSRF như hiện tại; 404 detail không còn/không tồn tại; 409 ALERT_VERSION_CONFLICT/INVALID_TRANSITION/IDEMPOTENCY_CONFLICT; 429 RATE_LIMITED; 503 MONITORING_DISABLED/UNAVAILABLE. Không trả200 với totals0 để che DB/query lỗi.

### 9.4. Response shapes

Ví dụ cấu trúc, không phải dữ liệu kiểm thử thành công:

```typescript
type EventPage = {
  items: SecurityEventDTO[];
  page: { limit: number; nextCursor: string | null; hasMore: boolean };
  meta: MonitoringMeta;
};

type MonitoringMeta = {
  asOf: string;
  coverage: 'BACKEND_ONLY';
  collectionMode: 'BEST_EFFORT';
  collectionStatus: 'ENABLED' | 'DISABLED' | 'CONFIG_ERROR';
  completeness: 'NOT_GUARANTEED';
  lastRecordedAt: string | null;
  externalSources: { cloudflare: 'NOT_CONNECTED'; vercelCdn: 'NOT_CONNECTED' };
};

type AlertCommand = {
  operationId: string;
  expectedVersion: number;
  toStatus: 'ACKNOWLEDGED' | 'INVESTIGATING' | 'RESOLVED' | 'FALSE_POSITIVE';
  reasonCode: AllowedTransitionReason;
};
```

Không gán lastRecordedAt cũ thành “sync failed” khi không có traffic. Meta không biết tổng dropped events toàn hệ thống; không trả số0 giả cho dữ liệu này. Chỉ hiện CONFIG_ERROR khi biết lỗi cấu hình hiện tại, UNAVAILABLE khi query thất bại; không báo hệ thống hoàn toàn khỏe chỉ vì SELECT1 được.

Overview metrics:

- Total Security Events/Auth Failures/Authorization Denied, severity/category/time series: chỉ các canonical persisted events trong from/to.
- Open Alerts: OPEN+ACKNOWLEDGED+INVESTIGATING ở thời điểm query, mọi thời điểm tạo; label nêu rõ phạm vi này.
- High/Critical Alerts: subset active tương ứng; không đổi event severity theo alert.
- Counts/range/retention/source coverage đi cùng nhau. Nếu query nguồn bắt buộc lỗi, toàn overview trả503, không tổng hợp một phần rồi coi đủ.

### 9.5. Kiểm toán truy cập Monitoring

Các API đọc/export/reconcile tạo fact riêng `MONITORING_DATA_READ`, `MONITORING_EXPORTED`, `ALERT_RECONCILIATION_REQUESTED` sau khi backend hoàn thành thao tác. Đây là hành vi chưa có audit nguồn cũ nên lưu security_events qua recorder best effort, không gọi legacy audit() và không thêm Activity row trùng. Event export có nghĩa backend đã chuẩn bị response xuất, không chứng minh browser lưu file thành công.

Ba loại self-monitoring này mặc định loại khỏi counters/timeseries/feed chính, có toggle xem riêng; không chạy detector hoặc tiếp tục sinh log khi đọc chính log bằng recorder. Không auto-poll UI v1, tránh chính màn hình tạo lưu lượng log liên tục. Command đổi status được audit bắt buộc bằng alert_history như mục8, không dùng fact best effort thay cho history.

## 10. Giao diện Admin và trạng thái dữ liệu

### 10.1. Tích hợp

Thêm menu **Security Monitoring** trong SYSTEM, chỉ khi feature enabled và allowed(user, activity.view), dùng icon Lucide sẵn có. Hash chính là `#security-monitoring`; tabs/detail dùng state trong component. Không truyền UUID vào bộ route ID dạng Number hiện tại hoặc sửa role routing storefront/workspace.

Dùng Table/Metric/Modal/ErrorBox/Empty/PageTitle và Recharts primitives hiện có. Pager hiện tại phụ thuộc total/page nên cần biến thể nhỏ dùng hasMore/cursor stack, tái sử dụng styles/icons; không tạo totalCount giả. Không dùng nguyên RevenueChart với nhãn VND/month; không thêm thư viện UI/chart mới. Không thay ActivityPage, Dashboard hoặc Reports hiện tại bằng số liệu security.

### 10.2. Bố cục

```text
SYSTEM / SECURITY MONITORING                  [Làm mới] [Xuất dữ liệu]
Nguồn: Backend | Best effort | Cloudflare logs: Chưa tích hợp
[Overview] [Security Events] [Security Alerts]

Overview
[Events trong kỳ] [Active Alerts] [High/Critical Active] [Permission Denied]
[Authentication Failures] [Events Over Time] [Severity / Categories]
[Sự kiện gần đây] [Cảnh báo cần xem xét]

Events
[Từ/đến] [Severity] [Type] [Category] [Source] [Request ID/User ID]
Time | Type | Severity | Actor/Target | Decision | Route | Request ID
[Bộ phân trang server]                       [Chi tiết]

Alerts
[Active / All] [Status] [Severity] [Rule] [Khoảng ngày tùy scope]
Opened | Rule | Subject | Severity | Status | Trigger count | Last matched
[Chi tiết: evidence, rule snapshot, history, action theo trạng thái]
```

Chi tiết event hiển thị nguồn/quality/actor assurance, request ID copy, template route, reason và metadata allowlist. User#ID hoặc tên hiện tại có chú thích, không giả tên lịch sử/IdP identity. Không hiện raw token/cookie/IP mới. Chi tiết alert hiển thị triggerCount khác latestWindowCount, evidence unavailable rõ ràng, status_version cho xử lý conflict.

### 10.3. State matrix

| State | Hiển thị / hành vi |
| --- | --- |
| Initial loading | Skeleton/loading, chưa có số; không dùng0 khi chưa query |
| Query thành công, 0 event | “Chưa ghi nhận sự kiện trong khoảng thời gian này”, source coverage rõ |
| Query thành công, 0 alert | “Chưa có cảnh báo phù hợp”, không suy ra không có tấn công |
| Chưa đủ dữ liệu chart | Empty chart có lý do; không tạo các điểm/số liệu giả |
| Capture tắt | Banner “Đang tắt thu thập”; lịch sử có thể xem nếu module enabled |
| Cloudflare chưa tích hợp | “Chưa đồng bộ nguồn Cloudflare”; không hiển thị0 posture failures |
| Query lỗi | ErrorBox + retry; giữ filter; số liệu cũ nếu giữ phải gắn “Dữ liệu cũ”, không giả thành dữ liệu hiện tại |
| Detail source hết retention | Giữ alert/history, chỉ ra evidence unavailable |
| Status conflict409 | Không optimistic success; tải lại alert và yêu cầu xem trạng thái mới |
| Export quá lớn | Yêu cầu thu hẹp range; không export file thiếu một phần |
| Reconcile partial/429 | Hiển thị phạm vi đã xử lý/chưa xử lý, nút tiếp tục có kiểm soát |
| IAP/session lỗi | Dùng flow APIError/access screen hiện có, không bypass để tải Monitoring |

Responsive bằng table-scroll, filters wrap, metrics grid và Modal hiện có; kiểm tra keyboard/focus/aria. Không tự refresh timer v1; refresh thủ công giúp người dùng biết asOf và giảm self-generated logs.

## 11. Cấu hình và các biện pháp bảo vệ

### 11.1. Cấu hình dự kiến

| Biến / cấu hình | Mặc định / sử dụng |
| --- | --- |
| SECURITY_MONITORING_ENABLED | false; bật API/UI module sau khi migration/grants được xác minh |
| SECURITY_MONITORING_CAPTURE_ENABLED | false; kill switch collection/automatic detector, không tắt IAP/session/RBAC; reconcile vẫn là command Admin chủ động trên dữ liệu đã lưu nếu module enabled |
| SECURITY_MONITORING_HMAC_KEY | Secret server-only, tối thiểu32 random bytes dạng base64url; cần khi capture bật; không đưa vào VITE_* |
| clientKeyVersion | v1 trong config có version; thay cùng quy trình xoay HMAC key |
| Rule definitions | Config TypeScript có defaults mục7, version hóa; không nhận rule qua body |
| Query/export/buffer/time budgets | Constants có validate và unit tests theo mục3/9; không thêm hàng loạt biến môi trường |

Capture chỉ hoạt động nếu module enabled, capture enabled và cấu hình HMAC hợp lệ. Nếu Monitoring config sai, collector dừng và có diagnostic hữu hạn; không throw để làm hỏng startup hoặc request nghiệp vụ hiện tại. API module trả cấu hình lỗi có kiểm soát hoặc lịch sử đọc được kèm capture CONFIG_ERROR; không mở endpoint công khai để sửa secret.

Feature off không query bảng/view mới, không INSERT cột context mới và không tạo nền tác vụ. Có thể deploy code ở trạng thái off trước khi database thay đổi. Không dựa vào feature flag để bypass authorization; feature enabled nhưng capture off vẫn phải bảo vệ API xem lịch sử.

Xoay key bằng thao tác vận hành được duyệt, không tự tạo/ghi key trong giai đoạn thiết kế. HMAC key mới làm clientKey không liên kết qua kỳ rotation; R01B khởi động cửa sổ mới, alert đang active của key cũ giữ nguyên. Không giữ raw IP mới để khôi phục liên kết. Legacy IP trong Activity/rate_limits nằm ngoài thay đổi này.

### 11.2. Kiểm soát bảo mật

- SQL dùng bound parameters; tên cột/order/filter lấy từ map code, không từ cursor hoặc query DSL. Validate UUID/source key/range/enum trước query.
- Không log request headers/body/query; metadata strict schema, strip CR/LF/control characters ở field hiển thị, encode JSON một lần; không parse HTML trong Table/Modal.
- CSV dùng cột allowlist và encoder chống formula injection hiện hữu, thêm data security tests cho =,+,-,@, tab/newline/quote; không đưa arbitrary metadata vào CSV.
- GET/POST export/PUT status đều kiểm tra IAP/session/RBAC; request ghi có CSRF. API event intake không tồn tại cho browser hoặc Guest.
- Alert history append-only, optimistic version/idempotency; không tự đổi role/khóa user theo alert; không sửa HTTP status của nghiệp vụ.
- Request ID chỉ để correlation, không là quyền truy cập. Event ID/alert UUID không thay ownership/authorization check.
- Không thu raw IdP email/subject hoặc posture state để “làm đủ dashboard”. IAP mismatch không phải bằng chứng account compromise.
- Diagnostic logging failure không gọi ngược recorder; không dump exception, SQL hoặc kết nối. Không phát thông báo ngoài ứng dụng khi chưa có yêu cầu riêng.

## 12. Hiệu năng và khả năng mở rộng vừa đủ

### 12.1. Ngân sách đề xuất để kiểm chứng

| Mục | Mục tiêu ban đầu, chưa đo |
| --- | --- |
| In-memory observation | p95 CPU <=2ms/request, không I/O trước gate |
| API nghiệp vụ không ghi audit | p95 tăng không quá max(10ms,5% baseline) |
| API có enhanced audit SAVEPOINT | p95 tăng không quá max(50ms,15% baseline); báo riêng chi phí DB round trip |
| Overview/events page, warm local/staging | p95 <=500ms ở bộ dữ liệu thử100.000 events |
| Detached batch | <=3 giây, tối đa8 facts, một retry transient trong budget |
| Reconcile HTTP | Budget5 giây và limits mục7; dừng sạch trước query tiếp theo, partial khi chạm budget |
| Bảo vệ response/data | Export <=5.000 rows/2 MiB, page <=100, metadata <=4 KiB |

Đây là acceptance targets cho test, không PASS hoặc cam kết production. Nếu không đạt, tối ưu scope/query/index/savepoint strategy và trình bày tác động; không tự nới ngưỡng, bỏ bảo vệ hoặc chạy load test production.

### 12.2. Tránh tranh chấp pool/transaction

Pool hiện max2; không thêm pool mới để âm thầm tăng số connection mỗi instance. Scheduler concurrency1 vẫn có thể chiếm một connection và ảnh hưởng request mới; phải đo tải đồng thời. Budget acquisition trả/bỏ qua đúng cách khi hết thời gian và release mọi client trong finally. Khi quá tải ưu tiên trả request nghiệp vụ, drop telemetry theo policy best effort có diagnostic; không tăng DATABASE_POOL_MAX nếu chưa có connection budget Supabase thực tế.

Các transaction telemetry không giữ business advisory lock. HTTP Monitoring write chỉ dùng lock namespace rule/subject; giữ transaction hiện tại để history và status commit cùng nhau. Online detector và command đều lấy lock theo cùng thứ tự để tránh race giữa đóng alert và cập nhật evidence.

Một SQL timeout làm transaction PostgreSQL lỗi thì rollback phần transaction đó; không trả partial thành công của transaction đã rollback. Reconcile partial chỉ khi dừng sạch trước budget và commit được nhóm đã làm; SQL/lock lỗi trả lỗi/rollback. Không chạy nhiều candidate queries sau khi hết deadline.

Query summary/count trên nguồn thật, tận dụng index có predicate; không tải toàn bộ logs vào React rồi lọc. Chưa cần partition, full-text GIN, cache số liệu hoặc materialized view refresh jobs. Đo kích thước row/index, query plan và p95 trước khi chọn thêm cơ chế.

## 13. Kế hoạch kiểm thử và bằng chứng cần có

Giai đoạn2 chỉ định nghĩa các bài kiểm tra sau. Không ghi PASS cho implementation chưa tồn tại. Lỗi tsx ENOMEM ở audit trước vẫn là BLOCKED chưa được xử lý bằng thay dependency/quyền trong giai đoạn này.

| Nhóm / mã | Kịch bản bắt buộc | Bằng chứng kỳ vọng |
| --- | --- | --- |
| F01 Normalize | Enum, bounded metadata, source key, route template, actor khác target | Unit assertions, không có dữ liệu nhạy cảm |
| F02 Canonical source | LOGIN/LOGIN_FAILED/admin từ Activity, decision từ bảng mới, legacy quality | Mỗi canonical fact chỉ xuất hiện1 lần trong feed/count |
| F03 Commit/rollback | Auth audit commit, mutation rollback, deny rollback, audit SAVEPOINT fallback | Không mất deny do business rollback; không báo thành công cho mutation rollback |
| F04 Persistence | Retry event ID, unknown commit outcome, decoder lỗi, missing schema/column | Idempotency; lỗi telemetry không đổi status/body nghiệp vụ; legacy audit còn nguyên |
| F05 Rules | Threshold-1/threshold/threshold+1, biên time window, target NULL, NAT key | Alert chỉ tạo đúng điều kiện/subject/severity; không suy identity |
| F06 Multi-instance | Đồng thời >=20 evaluators cùng subject; nhiều source events |1 active alert/key, count bằng distinct source keys, không duplicate history |
| F07 Replay/cooldown | Chạy lại batch/reconcile, terminal evidence cũ, evidence mới sau cooldown | Không alert flooding/reopen từ dữ liệu cũ |
| F08 Workflow | Mọi transition cho phép/cấm, expectedVersion stale, operationId retry/conflict |409 đúng; history atomic; không auto-resolve |
| F09 Query/UI | Filter/search/date/source/severity/status, next cursor, event/alert detail | Server pagination, không bỏ lỗi thành số0, late-event limitation rõ |
| F10 Export |0 rows, exact cap, cap+1, bytes cap, allowlist/formula characters | Không lộ field, không silently truncate,413 đúng |
| F11 Reconcile | Missing detector task, budget/row limit/partial, resume/429, SQL timeout | Chỉ đánh giá dữ liệu tồn tại; không giả xử lý toàn bộ khi partial |
| RB01 Backend matrix | Admin/Employee/Guest/anonymous cho mọi method mới, JWT hợp lệ và CSRF phù hợp | Admin allowed, Employee/Guest denied cả canonical và workspace alias |
| RB02 UI matrix | Menu/deep link/actions theo role; spoof role/query actor | UI đúng; backend không tin role gửi từ client |
| ZT01 JWT | Valid/invalid/expired/missing, issuer/AUD/signature sai, JWKS down | Quyết định/status cũ giữ nguyên; reason telemetry chính xác |
| ZT02 Boundary | Dispatcher blocked() trước DB/body/controller; snapshot rồi flush riêng | Giữ assertion gốc; telemetry chỉ dùng bảng security_*, Activity projection có giới hạn và rate-independent audit refs, không đọc users/sessions/orders/products |
| ZT03 Session | Missing/revoked/non-Active/mismatch/recheck race | Không gán EXPIRED khi chỉ biết NULL; không thêm lookup trước invalidJWT |
| DS01 Secret canaries | Inject fake JWT/password/cookie/API key/body/header/connection strings vào các input | Không có canary trong DB/console/export/history; fixtures ghi rõ TEST ONLY |
| DS02 Injection | SQL, CRLF, stored HTML/JS, CSV formulas, cursor tampering | Bound SQL, text encoding, không stored XSS/log injection |
| DS03 DB privileges | Runtime SELECT/INSERT hợp lệ; UPDATE/DELETE/TRUNCATE event/history, immutable alert field, anon/authenticated access | Bị từ chối theo grants/RLS; chạy lại runtime-role vẫn bị từ chối |
| DS04 Isolation | Hai request đồng thời khác session/UUID, rollback và retry | Không lẫn AsyncLocalStorage/actor/ref; không leak raw Request vào queue |
| LC01 Lifecycle | Vercel scheduler stub waitUntil, local res.finish, shutdown, queue overflow, pool acquire timeout | Promise tracked/caught; connection release; response không phụ thuộc flush |
| RG01 Regression | Guest storefront/checkout, Employee inventory/orders, Admin users/roles/reports, auth/products/customers/notifications/Activity | Suite liên quan và UI pass sau implementation |
| PF01 Performance |100.000 synthetic events, >=1.000 alerts, concurrent read/write/flood, EXPLAIN, DB failure | Baseline vs change p50/p95, index/size/dropped counts; không chạy production |
| OP01 Retention | Dry-run, active alert cũ, terminal cutoff/history FK, event hết retention | Không xóa active hoặc Activity cũ; evidence unavailable đúng |
| OP02 Feature off/rollback | Schema cũ, feature off; schema mới với code cũ; capture disable | Nghiệp vụ/Access không thay đổi, không query bảng mới khi off |

Các dataset/canaries ở đây chỉ tạo trong môi trường test tạm sau khi được duyệt implementation/testing. Không đưa chúng lên production hoặc gọi chúng là sự kiện thật.

Dùng PGlite cho phần functional/SQL phù hợp; grants/RLS/pooler/deadline và latency phải kiểm tra thêm trên PostgreSQL/staging phù hợp, không coi PGlite thay cho Supabase TLS/roles thực tế. Browser manual tests sau implementation: responsive, empty/error/disabled/external-not-connected, Access hết phiên, thao tác Admin có CSRF và export; lưu ảnh/log đã lọc secret nếu được yêu cầu.

Kết quả sau này ghi vào `03-test-report.md` theo PASS/FAIL/PENDING/NOT TESTED/BLOCKED. Chưa tạo báo cáo test thành công hoặc deployment plan production trong giai đoạn2.

## 14. Migration plan và rollback kỹ thuật

### 14.1. Tiền đề trước implementation/migration

- Người dùng duyệt bản thiết kế, gồm D01–D10, đặc biệt ngoại lệ telemetry sau gate và best-effort assurance.
- Kiểm tra lại branch/working tree, thỏa thuận branch feature/security-monitoring trước thay đổi lớn; không tự ghi đè baseline.
- Kiểm tra version PostgreSQL staging, schema thực tế/migrations đã apply, role owner/runtime/grants/RLS và quyền tạo view security_invoker. Chưa có kết quả kiểm tra production.
- Có backup và bản restore test trước khi bất kỳ migration production nào được yêu cầu riêng. Không sửa migration001–004 đã apply.

### 14.2. Thứ tự tương thích đề xuất

1. Viết implementation và migration005 trên branch đã xác nhận, flags mặc định off; chưa chạy production.
2. Test migration/grants ở database dùng một lần, kiểm tra fresh db:seed/db:role và database đang có001–004. Đặc biệt test db:role chạy lại không mở quyền sửa/xóa log mới.
3. Schema005 chỉ thêm cột nullable/bảng/view/index; không đổi rows nghiệp vụ, tài khoản, password, role assignment hoặc Access policies.
4. Thử code mới feature off trên schema cũ và mới; thử capture off/read on trên schema mới.
5. Thử bật capture ở môi trường test/staging được cho phép, chạy suites, fault injection và perf rồi báo cáo kết quả thật.
6. Chỉ sau khi kiểm thử đạt mới lập kế hoạch deployment Giai đoạn5; mọi push/deploy/apply migration production cần yêu cầu riêng.

Tạo index thường trong transaction có thể giữ lock trên Activity Logs; đánh giá row count và thời gian ở staging. Nếu cần CREATE INDEX CONCURRENTLY vì dữ liệu lớn, phải thiết kế bước ngoài transaction riêng được duyệt, không nhét vào migration runner hiện tại và không sửa checksum cũ.

### 14.3. Rollback

Ưu tiên disable capture, sau đó disable module bằng biến môi trường được vận hành phê duyệt và redeploy khi cần; không tắt Zero Trust. Hạ về code tương thích trước Monitoring, giữ schema005 để bảo toàn bằng chứng. Các cột mới nullable không làm hỏng INSERT cũ; xác minh API Activity của bản rollback trước khi áp dụng.

Không tự DROP bảng/view/cột hoặc xóa schema_migrations để “rollback”. Nếu sau này cần loại bỏ schema, phải có backup/export, xử lý FK/history/retention và migration tiến mới được review; không sửa hoặc xóa file005 đã apply. Nếu events/alerts ghi sai, dừng capture và điều tra; không UPDATE/delete audit để che sai sót. Đánh dấu đánh giá detector/alert bằng workflow hoặc báo cáo hiệu chỉnh riêng được duyệt.

Nếu chỉ detector lỗi, disable capture/detection rồi xem lịch sử đã lưu; reconcile có thể chạy sau khi sửa trên môi trường được cho phép. Không thể phục hồi decision events chưa lưu bằng cách tạo dữ liệu giả. Không có thao tác rollback Cloudflare Worker/Access/IdP vì thiết kế không thay các thành phần đó.

## 15. File mới và file cần sửa ở Giai đoạn3

Danh sách dưới là kế hoạch để duyệt, **không phải thay đổi đã thực hiện**. Tên có thể điều chỉnh nhỏ trong implementation nhưng không được tự mở rộng scope/database semantics.

### 15.1. File mới dự kiến

| File | Vai trò |
| --- | --- |
| shared/securityMonitoring.ts | Enum/DTO/capability map, không logic secret hoặc browser-side authorization thay backend |
| backend/src/config/securityMonitoring.ts | Flags, bounds, rule config/version, HMAC key validation không fail startup nghiệp vụ |
| backend/src/middleware/securityObservation.ts | Request-local context, facts/audit refs và snapshot đã lọc |
| backend/src/models/securityMonitoringModel.ts | Parameterized queries feed/events/alerts/history, explicit client và dedicated lock namespace |
| backend/src/services/securityEventService.ts | Normalize/dedup/sanitize, persist new decisions, select committed audit refs |
| backend/src/services/securityAlertService.ts | Rules, evidence watermark, concurrency/cooldown/reconcile |
| backend/src/services/securityMonitoringService.ts | API filters/overview/export/status command, data DTO và response meta |
| backend/src/services/securityMonitoringLifecycle.ts | Adapter scheduler, waitUntil/local task tracking, budgets/overflow/drain |
| backend/src/controllers/securityMonitoringController.ts | Route dispatch của module sau security checks chung |
| frontend/src/components/lumina/security-monitoring.tsx | Trang/tab/filter/load/error/empty/data coverage |
| frontend/src/components/lumina/security-monitoring-details.tsx | Event/alert detail, evidence/history/transition dialog và cursor pager nhỏ |
| database/migrations/005_security_monitoring.sql | 2 cột nullable, 3 bảng, view/index/constraints/RLS/grants đã duyệt |
| backend/scripts/security-monitoring-retention.ts | Dry-run mặc định, cleanup có explicit scope/apply cho operator được cấp quyền |
| tests/security-monitoring-unit.ts | Normalization/rules/context/privacy/dedup pure tests |
| tests/security-monitoring.ts | DB/API/permissions/concurrency/rollback/retention trên DB tạm |
| tests/security-monitoring-ui.tsx | Admin/Employee/Guest, filters, detail/workflow/error/export |
| tests/security-monitoring-performance.ts | Synthetic data, baseline/changed timings và query plans ở môi trường thử |

Không tạo 03-test-report.md trước kiểm thử hoặc thêm file SQL/script production ngoài schema proposal đã duyệt. Không cần package/dependency mới.

### 15.2. File hiện có dự kiến chỉnh sửa

| File | Thay đổi giới hạn | Mức tác động / bảo vệ |
| --- | --- | --- |
| backend/src/app.ts | Bind request UUID/facts vào observer, finalize sau response/transaction; không gọi sink I/O | Cao ở boundary; giữ thứ tự gate/body/controller và public status |
| api/index.ts | Wrapper observation + đăng ký task waitUntil sau dispatch settle | Trung bình; rewrite/IP source hiện tại giữ nguyên |
| backend/src/server.ts | Wrapper local lifecycle/res.finish và bounded shutdown drain | Trung bình; không đổi serving/routing nghiệp vụ |
| backend/src/models/database.ts | Commit/rollback observation, helper request client, skip business global lock chỉ cho resource Monitoring mới, SAVEPOINT helper nếu cần | Cao; rollback/throttle/lock route cũ phải regression |
| backend/src/middleware/security.ts | Private AppError reason, audit context tùy chọn/savepoint fallback, không log capability probes | Cao; authorize/CSRF/session quyết định giữ nguyên |
| backend/src/models/securityModel.ts | Enhanced audit INSERT có context + legacy fallback, lấy audit ID | Trung bình; không UPDATE audit hoặc thay session queries |
| backend/src/middleware/zeroTrustAccess.ts | Giữ reason nội bộ JWTExpired, không lưu token/claims chưa verify | Cao; verification và public code/status giữ nguyên |
| backend/src/middleware/zeroTrustGate.ts | Observation reason/assurance tại branch có dữ kiện, không thêm lookup/I/O | Cao; không nới policy/session mismatch |
| backend/src/config/apiPath.ts | Chấp nhận chính xác routes mới trong grammar hiện có | Cao; không wildcard hoặc route bypass |
| backend/src/config/zeroTrustPolicy.ts | SENSITIVE + capability mapping resource Monitoring | Cao; routes cũ/policy defaults không đổi |
| backend/src/controllers/apiController.ts | Dispatch module sau user/access/CSRF; bootstrap thêm feature flags tối thiểu; permission diff metadata | Trung bình; không làm nặng public bootstrap bằng DB Monitoring |
| backend/src/services/authService.ts | Context actor/target theo branch đã biết; new deny facts; không log raw login | Trung bình; auth responses/throttle/password logic không đổi |
| backend/src/services/catalogService.ts | Lấy role/status before snapshot, truyền semantic audit context | Trung bình; giữ CRUD/self-protection/soft-delete nguyên trạng |
| backend/src/models/catalogModel.ts | Query snapshot user role/status sau authorize, trong transaction hiện có | Thấp–trung bình; không mở quyền đọc user |
| backend/src/models/systemModel.ts | Explicit legacy activity columns, query permission snapshot theo role khi cần | Trung bình; API Activity cũ giữ shape |
| backend/src/services/mediaService.ts | Private reason ACCESS_OR_NOT_FOUND ở nhánh reject, không thêm existence query để suy ownership | Thấp;404 và checks hiện tại giữ nguyên |
| backend/scripts/runtime-role.ts | Curated grants/RLS cuối script cho bảng/view mới sau blanket GRANT | Cao; test chạy lại không mở sửa/xóa log |
| frontend/src/App.tsx | Menu/title/render, self-managed data loading cho page mới, bootstrap feature flag | Trung bình; không gọi api('security-monitoring') root không tồn tại; giữ role routing |
| frontend/src/styles.css | CSS scoped .security-monitoring, severity badges/filter/detail responsive | Thấp; không đổi Badge trạng thái nghiệp vụ toàn app |
| package.json | Chỉ thêm npm scripts test/maintenance tương ứng khi implementation được duyệt | Thấp; không đổi dependency/lockfile theo thiết kế này |
| tsconfig.json | Include các test TypeScript mới phù hợp | Thấp; không tự đổi strict hoặc refactor toàn repo |
| tests/embedded.ts | Mode security-monitoring sử dụng DB tạm, không .env/cloud | Trung bình; giữ test modes cũ |
| tests/zero-trust-dispatch.ts | Thêm observer/lifecycle assertions; giữ assertion gate hiện hữu | Cao về bằng chứng; không loại bỏ no business DB/body/controller |
| tests/navigation.tsx / tests/zero-trust-ui.tsx | Menu mới, deep-link guard và IAP flow không bị phá | Trung bình; giữ tests cũ |
| .github/workflows/ci.yml | Bổ sung checks phù hợp chỉ sau khi suite chạy ổn và dependency-free scope rõ | Trung bình; không tự bật kiểm thử dùng cloud |
| .env.example / .env.vercel.example | Thêm placeholder3 biến Monitoring sau phê duyệt implementation, không secret thật | Thấp; không đọc/đổi .env thực |
| README.md | Cách bật feature/giới hạn/commands/quyền và links docs | Thấp; không ghi tính năng đã deploy khi mới có source |

Không dự kiến sửa cloudflare/lumina-zt-demo/worker.mjs, wrangler.jsonc, vercel.json, migration001–004, business/shopping/storefront logic hoặc package-lock.json. Nếu implementation phát hiện cần các thay đổi đó, báo cáo lý do và xin duyệt phạm vi trước, không tự làm.

## 16. Rủi ro còn lại và điều kiện chấp nhận

| Rủi ro | Mức ưu tiên | Giảm thiểu / giới hạn phải chấp nhận |
| --- | --- | --- |
| Mất event khi timeout/crash/DB down/overflow | Cao | Best effort công khai; waitUntil/tracked tasks; diagnostic; reconcile chỉ log đã lưu. Không đáp ứng yêu cầu audit delivery tuyệt đối |
| Phá gate hoặc vô tình truy cập business DB trước JWT verify | Cao | In-memory hooks, adapter schedule sau dispatch, assertion boundary giữ nguyên và test SQL whitelist |
| Giảm availability vì context audit hoặc pool cạnh tranh | Cao | Legacy fallback/savepoint, deadlines, concurrency1/queue bounds; benchmark trước release |
| Role script blanket grants làm log mutable | Cao | Curated revoke/column grants cuối script, tests sau chạy lại db:role |
| Dedup/race/status history sai | Cao | Transaction locks + unique active + operation ID + status_version + atomic history |
| Quy trách nhiệm sai loginfail/mismatch hoặc403 | Cao | Actor/target/assurance tách biệt, exact branch reason, không suy posture/session expiry |
| Admin hợp lệ tạo false positives | Trung bình | Rule snapshots, semantic diff, cooldown, FALSE_POSITIVE workflow; không auto-block |
| Lộ dữ liệu qua metadata/export/comments | Cao | Strict schema, no free-text comments, cột export allowlist, canary/XSS/CSV tests |
| Thiếu edge/platform log và không biết lost count toàn hệ thống | Trung bình | Coverage BACKEND_ONLY/NOT_GUARANTEED; nguồn ngoài NOT_CONNECTED, không zero giả |
| Evidence hết retention trước alert | Trung bình | Lưu bounded rule/count/window/key snapshot; UI unavailable; điều chỉnh retention nếu nghiên cứu cần |
| Legacy permissions không phân tách operator Monitoring | Trung bình | V1 chỉ Admin theo capability map; nếu cần nhóm chuyên trách phải duyệt permission migration riêng |
| Schema/version Supabase hoặc behavior waitUntil khác staging | Cao trước production | Kiểm chứng version/grants/lifecycle ở staging; chưa có kết quả thực tế |

**Không có thay đổi lớn đang được áp dụng.** Rủi ro cao ở đây là những phần cần kiểm thử/duyệt, không phải kết luận đã có khai thác hoặc chức năng đã đạt.

Tham chiếu [OWASP Logging Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html) cho loại trừ secret, context, bảo vệ log và fault testing; nguyên tắc được cụ thể hóa trong mục3/5/6/13. Không dùng tham chiếu này thay bằng chứng kiểm thử LUMINA.

## 17. Đối chiếu phát hiện audit và trạng thái giai đoạn

| Audit finding | Phần thiết kế xử lý |
| --- | --- |
| F01 thiếu persisted decisions | Mục3–5, canonical feed + security_events |
| F02 rollback/logging failure | Mục3.4–3.5, SAVEPOINT fallback/transaction tách biệt |
| F03 gate invariant | Mục3.2 và ZT02; explicit telemetry-after-dispatch exception |
| F04 thiếu alerts | Mục7–8,3 bảng và workflow tối giản |
| F05 correlation | Mục3.3/5; server UUID, source keys và nullable legacy |
| F06 semantic/attribution | Mục4/5; target/actor, verified facts, reserved events |
| F07 role false positive | Semantic before/after; không detector từ CHANGE_ROLE raw |
| F08 latest1000/client filter | Mục9, server pagination/range/export cap |
| F09 retention/redaction | Mục5/6/11, không tự purge Activity cũ |
| F10 grants/RLS | Mục6/15, append-only/curated grants và compatibility tests |
| F11 access/export audit | Mục9.5, self-monitoring facts và atomic alert history |
| F12 edge blind spots | Mục1/9.4/10, source coverage rõ |
| F13 thiếu regression evidence | Mục13; tất cả test mới đang PENDING/NOT TESTED |
| F14 duplicate diagnostics | Mục4.3/7, không console ingestion hoặc fact kép |

Giai đoạn2 đã thực hiện đối chiếu source/lifecycle API và thiết kế contracts/schema/rules/UI/security/performance/testing/migration/rollback. Chưa chạy test mới, chưa có kết quả PASS cho Monitoring, chưa tạo schema hay đổi source. Typecheck PASS và tsx BLOCKED của Giai đoạn1 chỉ là kết quả lịch sử, không phải kiểm thử tính năng mới.

Chỉ file `docs/security-monitoring/02-architecture-design.md` được tạo trong giai đoạn này. Kết quả kiểm tra tài liệu: **112/112 file baseline giữ nguyên SHA-256**, branch/HEAD và các trạng thái Git có sẵn không đổi; chỉ thêm báo cáo thiết kế. Cả44 liên kết nội bộ/source/tham chiếu đều có cấu trúc hợp lệ,9 route API đề xuất phù hợp giới hạn3 segments, F01–F14 đều có mục đối chiếu và code fences cân bằng. Không tạo file SQL, test report hoặc manifest phụ. Những kiểm tra này không chứng minh schema/API/Monitoring đã hoạt động.

## 18. Điểm dừng 2 — Nội dung cần phê duyệt

Đề nghị duyệt **toàn bộ thiết kế v1 theo hướng B** với các quyết định trọng tâm:

1. 3 bảng +2 cột nullable +1 view; không sửa migration cũ hoặc permission rows.
2. Ghi telemetry độc lập sau dispatcher, best-effort delivery và giới hạn edge coverage; bảo toàn no-I/O gate.
3. Context Activity có legacy fallback, canonical source không ghi trùng; không sửa logic Admin/Employee/Guest.
4. Rules/cooldown/active-alert uniqueness và workflow có atomic history, không auto-block/auto-resolve.
5. API/UI Admin với capability map hiện có; HMAC secret và flags mặc định off.
6. Kế hoạch file changes/tests/performance/migration/rollback, kiểm tra staging trước production.

Sau khi thiết kế được duyệt mới chuẩn bị Giai đoạn3; trước thay đổi code lớn cần xác nhận branch như quy trình người dùng đã yêu cầu. Phê duyệt thiết kế không đồng nghĩa cho phép push, merge, production migration, deploy Vercel hoặc thay Cloudflare.

**DỪNG sau Giai đoạn2. Chờ người dùng phê duyệt; không tự implementation.**

## Phụ lục. Căn cứ kỹ thuật đã đối chiếu

| Nguồn | Điểm thiết kế dựa trên |
| --- | --- |
| [01-project-audit.md](01-project-audit.md) | Baseline, module catalog, schema, F01–F14 và giới hạn xác minh |
| [app.ts:21](../../backend/src/app.ts#L21) | UUID, finish/reply, gate và transaction boundary |
| [database.ts:46](../../backend/src/models/database.ts#L46) | AsyncLocalStorage, transaction/SAVEPOINT/request rollback, business advisory lock |
| [security.ts:10](../../backend/src/middleware/security.ts#L10) | Gate recheck/RBAC, audit:40, authorize:45, hasPermission:48, CSRF:52 |
| [zeroTrustGate.ts:24](../../backend/src/middleware/zeroTrustGate.ts#L24) | Mã gate, session NULL, mismatch và early returns |
| [zeroTrustAccess.ts:104](../../backend/src/middleware/zeroTrustAccess.ts#L104) | Verify claims/signature và collapse invalid reason |
| [apiPath.ts:2](../../backend/src/config/apiPath.ts#L2) | Canonical grammar tối đa3 segments |
| [api/index.ts:5](../../api/index.ts#L5) | Vercel adapter, trusted IP và điểm đăng ký lifecycle |
| [server.ts:15](../../backend/src/server.ts#L15) | Local response/shutdown integration |
| [authService.ts:7](../../backend/src/services/authService.ts#L7) | Auth events đã có, target semantics và SMTP branch |
| [catalogService.ts:30](../../backend/src/services/catalogService.ts#L30) | Role/status diff, soft-delete, audit action cũ |
| [apiController.ts:161](../../backend/src/controllers/apiController.ts#L161) | Permission save và Activity API |
| [runtime-role.ts:12](../../backend/scripts/runtime-role.ts#L12) | Blanket grants/RLS cần curated restrictions |
| [systemModel.ts:13](../../backend/src/models/systemModel.ts#L13) | SELECT l.* latest1000 cần giữ legacy API shape |
| [zero-trust-dispatch.ts:66](../../tests/zero-trust-dispatch.ts#L66) | Existing no-query/write/body/controller assertions |
| [frontend client.ts:10](../../frontend/src/lib/client.ts#L10) | APIError requestId, JSON client và CSV encoder |
| [App.tsx:16](../../frontend/src/App.tsx#L16) | Sidebar/hash router, self-managed pages và role routing |
| [system-pages.tsx:63](../../frontend/src/components/lumina/system-pages.tsx#L63) | ActivityPage cần bảo toàn |
| [ui.tsx:56](../../frontend/src/components/lumina/ui.tsx#L56) | Table/Pager hiện tại; cursor pagination cần biến thể |
| [package.json:42](../../package.json#L42) | @vercel/functions đã khai báo; bản cài local export waitUntil, không sửa dependencies |
| [Vercel waitUntil](https://vercel.com/docs/functions/functions-api-reference/vercel-functions-package#waituntil) | Lifecycle có timeout chung, không phải durable queue |
| [PostgreSQL advisory locks](https://www.postgresql.org/docs/current/explicit-locking.html#ADVISORY-LOCKS) | Transaction locks, không session locks trên transaction pooler |
| [PostgreSQL row security](https://www.postgresql.org/docs/current/ddl-rowsecurity.html) | Policies, owner và TRUNCATE limitations |
| [OWASP Logging](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html) | Context/minimization/protection và kiểm thử logging failure |

Các tài liệu PostgreSQL current có thể mô tả version khác production; feature được dùng phải kiểm chứng trên phiên bản Supabase thực tế trước migration. Không dùng source/config/tài liệu nền tảng làm bằng chứng deploy đã thành công.
