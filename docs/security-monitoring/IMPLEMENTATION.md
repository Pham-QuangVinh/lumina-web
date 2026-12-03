# Giai đoạn 3 — Security Monitoring v1, hướng B

> Cập nhật sau Giai đoạn4: kết quả kiểm thử mới và giới hạn nằm trong [03-test-report.md](03-test-report.md); các bước database thật nằm trong [04-real-database-runbook.md](04-real-database-runbook.md). Nội dung bên dưới là bản bàn giao Giai đoạn3 tại thời điểm hoàn thành.

Ngày bàn giao: 02/12/2026. Branch: `feature/security-monitoring`, tạo từ `research/zero-trust` tại commit `60490470bd8e5040c0587c906e1757399627a94e`, sau xác nhận của chủ dự án. Cơ sở triển khai: [thiết kế v1 B đã được duyệt](02-architecture-design.md). Đây là tài liệu triển khai và kiểm tra cục bộ trong Giai đoạn 3; chưa thay thế báo cáo nghiệm thu Giai đoạn 4.

## 1. Kết quả và phạm vi

Đã triển khai thu thập sự kiện backend, chuẩn hóa và lọc metadata, feed hợp nhất với Activity Logs, năm rule phát hiện, chống trùng/race, workflow cảnh báo kèm lịch sử bất biến đối với runtime role, API Admin và giao diện tích hợp vào LUMINA.

Migration `005_security_monitoring.sql` mới chỉ được áp dụng trong database PostgreSQL WASM tạm của bài kiểm tra. Chưa chạy migration/seed/retention trên Supabase, chưa push, merge, deploy hoặc thay đổi cấu hình Cloudflare/Vercel. Không thay đổi file môi trường thực tế; chỉ bổ sung giá trị mặc định tắt vào hai file `.env*.example`.

Các thay đổi chưa commit có trước Giai đoạn 3, bao gồm việc dọn tài liệu, README, `apiController.ts` và lockfile, được giữ lại. Diff Git tổng thể còn chứa thay đổi từ các yêu cầu trước; không coi mọi dòng trong diff là do Security Monitoring tạo ra. Không thêm dependency mới.

## 2. Luồng thực thi

```mermaid
flowchart TD
  A[Request đến adapter] --> B[Observation chỉ giữ dữ liệu chuẩn hóa]
  B --> C[Origin / Worker verification / Zero Trust Gate]
  C -->|Từ chối| D[Response giữ nguyên HTTP status]
  C -->|Cho phép| E[Session / RBAC / CSRF / Controller]
  E --> F[Transaction nghiệp vụ và Activity Logs chuẩn]
  F --> D
  D --> G[Adapter lên lịch telemetry sau dispatch]
  G --> H[Transaction 1: security_events idempotent]
  H --> I[Transaction 2: feed đã commit / detector / alerts và history]
  F --> J[security_event_feed projection]
  H --> J
  J --> K[API và giao diện Admin]
```

Các điểm nối cụ thể:

- [securityObservation.ts](../../backend/src/middleware/securityObservation.ts): `observeRequest`, `recordSecurityFact`, `auditContext` và `sanitizeSecurityMetadata`. AsyncLocalStorage riêng, tối đa8 facts/request; loại bỏ query string, ID động, header/body/token khỏi observation.
- [app.ts](../../backend/src/app.ts): `createDispatcher` gắn Request ID và outcome, ghi nhận quyết định sau khi gate đã quyết định. Không thêm truy vấn DB, đọc body hoặc gọi controller trước quyết định gate bị từ chối.
- [api/index.ts](../../api/index.ts): adapter Vercel chuyển promise telemetry vào `waitUntil`; [server.ts](../../backend/src/server.ts) lên lịch tại `res.finish`, drain có giới hạn lúc shutdown.
- [database.ts](../../backend/src/models/database.ts): `requestTransaction` đánh dấu commit/rollback để detector chỉ dùng audit refs thực sự đã commit. Các API nghiệp vụ cũ giữ nguyên điều kiện rollback và global write lock.
- [security.ts](../../backend/src/middleware/security.ts): `audit` dùng SAVEPOINT để bổ sung context; thiếu cột hoặc context không hợp lệ thì quay về ghi Activity Logs chuẩn. Không thay thế cơ chế audit bắt buộc cũ bằng cơ chế best effort.
- [securityEventService.ts](../../backend/src/services/securityEventService.ts): `flushObservation` tách transaction lưu sự kiện và detector. Tối đa một retry cho mỗi transaction khi lỗi transient xác định được, dùng lại ID và deadline ban đầu.
- [securityMonitoringLifecycle.ts](../../backend/src/services/securityMonitoringLifecycle.ts): tối đa4 batch/process, thực thi tuần tự, bắt lỗi, diagnostic giới hạn tần suất. Đây là hàng đợi trong bộ nhớ, không bền vững và không phân tán.

Telemetry dùng client rõ ràng từ pool hiện tại, không dùng lại transaction nghiệp vụ qua AsyncLocalStorage và không lấy global business write lock. Pool vẫn dùng cấu hình cũ; telemetry acquire giới hạn200 ms, query750 ms, lock100 ms, batch3 giây. Request kéo dài sẽ giảm budget telemetry. Lỗi detector không rollback sự kiện đã lưu ở transaction1.

## 3. Nguồn dữ liệu và taxonomy

Contract dùng chung: [shared/securityMonitoring.ts](../../shared/securityMonitoring.ts), đặc biệt `eventDefinitions`, `reasonCodes`, `monitoringPermissions`, `allowedTransitions` và `exportColumns`.

| Nhóm | Nguồn chuẩn và nhận diện |
| --- | --- |
| Authentication | LOGIN_SUCCESS, LOGIN_FAILED, LOGOUT, PASSWORD_RESET, PASSWORD_CHANGED chiếu từ Activity Logs; các nhánh từ chối xác định được ghi AUTHENTICATION_REQUIRED, AUTHENTICATION_DENIED hoặc ACCOUNT_DISABLED |
| Authorization | AUTHORIZATION_DENIED khi `authorize` thực sự chặn; RESOURCE_ACCESS_DENIED cho kiểm tra sở hữu/tài nguyên với nguyên nhân ACCESS_OR_NOT_FOUND |
| Zero Trust | ACCESS_JWT_MISSING/INVALID/EXPIRED, IAP_IDENTITY_MISMATCH, ZERO_TRUST_POLICY_DENIED, IAP_UNAVAILABLE từ quyết định gate có bằng chứng |
| Administration | USER_CREATED/DISABLED/LOCKED/ENABLED/DELETED, ROLE_CHANGED, PERMISSION_CHANGED, RECOVERY_EMAIL_CHANGED từ Activity Logs; thao tác đọc/xuất/đối soát Monitoring có event riêng |
| Operational | CSRF_DENIED, PROXY_REJECTED, REQUEST_SECURITY_REJECTED, PASSWORD_RESET_DELIVERY_FAILED |

Không tạo thêm bản sao security_events cho LOGIN/LOGOUT hoặc thay đổi quản trị đã có nguồn Activity Logs. `CHANGE_ROLE` chỉ thành ROLE_CHANGED nếu vai trò thực sự thay đổi; lưu permissions giống hệt không phát sinh PERMISSION_CHANGED. Context trước/sau chỉ lấy sau authorization, theo các truy vấn và enum hiện có.

Legacy được đánh dấu `contextQuality=LEGACY`, không suy diễn HTTP status, Request ID hoặc vai trò lịch sử không tồn tại. LOGIN_FAILED có tài khoản đích đã tìm thấy nhưng actor không được coi là người đăng nhập. Không suy ra SESSION_EXPIRED từ mọi trường hợp thiếu session hoặc DEVICE_TRUST_FAILED từ HTTP403.

Severity event là cấu hình rõ ràng trong `eventDefinitions`: thông tin thường LOW, quyết định bất thường MEDIUM; alert theo rule có thể HIGH. Không tự sinh CRITICAL chỉ từ HTTP403. SOURCE và severity của event khác với kết luận của detector.

## 4. Database và quyền

[005_security_monitoring.sql](../../database/migrations/005_security_monitoring.sql) là migration cộng thêm; các migration001–004 không bị sửa.

| Thành phần | Nội dung |
| --- | --- |
| `activity_logs` | Thêm `request_id uuid` và `security_context jsonb` nullable; JSON object tối đa4096 byte |
| `security_events` | UUID, dedup key duy nhất, thời gian nguồn/ghi nhận, actor/target, Request ID, route template, outcome/reason và metadata giới hạn |
| `security_alerts` | Rule/version, subject, severity/status, threshold/window snapshot, count/watermark, evidence range và tối đa10 reference keys |
| `security_alert_history` | Transition, actor, Request ID, operation ID, command hash và resulting version; unique alert/operation |
| `security_event_feed` | View `security_invoker=true`, UNION ALL nguồn mới với projection Activity Logs, không sao chép dữ liệu |

Indexes bao gồm thời gian sự kiện, actor/type/time, HMAC client/type/time, Request ID, thời điểm ghi nhận; Activity context/type/target/time; alert status/time và rule/subject/time; history theo alert/time. Partial unique index giới hạn một alert active/rule/subject.

RLS bật trên ba bảng mới. PUBLIC, anon, authenticated không được cấp quyền đọc/ghi; runtime chỉ SELECT/INSERT events/history, UPDATE các cột lifecycle/evidence được chỉ định của alerts, SELECT view. Runtime không UPDATE/DELETE/TRUNCATE event hoặc history, không sửa severity/threshold/subject của alert. Owner/DB administrator vẫn có quyền quản trị: đây không phải lưu trữ WORM hay chống sửa bởi DBA.

[runtime-role.ts](../../backend/scripts/runtime-role.ts) thu hẹp quyền mới **sau** blanket grant để chạy lại script không làm log mutable. Bài kiểm tra chạy script hai lần rồi kiểm tra quyền thực tế. RLS ở đây phân tách server runtime với client Supabase; RBAC người dùng cuối được thực thi trong API. Không có cấu hình cho frontend đọc trực tiếp bảng bảo mật.

Retention ở [security-monitoring-retention.ts](../../backend/scripts/security-monitoring-retention.ts): decision events90 ngày, terminal alerts/history180 ngày, active alerts không tự xóa. Activity Logs cũ không bị cleanup. Một lần apply tối đa1000 events và1000 terminal alerts; xóa history cùng terminal alert trong transaction. Script không chạy tự động, mặc định dry-run; apply yêu cầu khớp schema/host/database và quyền bảo trì riêng. Chưa chạy script với database được cấu hình trong workspace.

## 5. Rules và workflow

Nguồn cấu hình: [securityMonitoring.ts](../../backend/src/config/securityMonitoring.ts). Detector: [securityAlertService.ts](../../backend/src/services/securityAlertService.ts), hàm `subjectFor`, `evaluateCandidates`, `changeAlertStatus`.

| Rule | Đối tượng / điều kiện | Cửa sổ / ngưỡng | Severity alert |
| --- | --- | --- | --- |
| R01 | Tài khoản đích đã tồn tại, LOGIN_FAILED |5/10 phút | HIGH |
| R01B | Đích không xác định, cùng HMAC client IP |5/10 phút | MEDIUM |
| R02 | Danh tính session, AUTHORIZATION_DENIED thực sự |5/5 phút | HIGH |
| R03 | Danh tính session, IAP_IDENTITY_MISMATCH |3/10 phút | HIGH |
| R04 | Cấp Admin thật sự hoặc thêm product.delete/order.edit/inventory.edit; subject target user hoặc role |1 lần | HIGH |

Chỉ xét context CAPTURED. Lock giao dịch theo rule/subject và thứ tự ổn định, kết hợp partial unique index. Evidence và watermark dùng timestamp PostgreSQL giữ microsecond cùng event key. Replay không tăng count/lịch sử vô cớ. Cooldown30 phút sau terminal; alert active được cập nhật bằng chứng, không tạo thêm alert cùng subject. Không tự khóa tài khoản, tự đóng hoặc tự mở lại terminal alert.

Workflow:

- OPEN → ACKNOWLEDGED / INVESTIGATING / FALSE_POSITIVE.
- ACKNOWLEDGED → INVESTIGATING / FALSE_POSITIVE.
- INVESTIGATING → RESOLVED / FALSE_POSITIVE.
- RESOLVED và FALSE_POSITIVE kết thúc vòng đời.

Lệnh thay đổi gồm `operationId`, `expectedVersion`, `toStatus`, `reasonCode` trong allowlist. Gửi lại cùng lệnh trả receipt đã áp dụng; dùng lại operation ID với nội dung khác hoặc version cũ trả409. Status và history cùng transaction/savepoint; lỗi ghi history rollback status. Không có comment tự do để giảm nguy cơ lưu secret trong dữ liệu điều tra.

## 6. API contracts

Base `/api/security-monitoring/`; alias `/workspace/api/security-monitoring/` có cùng policy. Các route hợp lệ được khai báo qua `monitoringRoutePermission`, [apiPath.ts](../../backend/src/config/apiPath.ts) và [zeroTrustPolicy.ts](../../backend/src/config/zeroTrustPolicy.ts). Các method/path không hỗ trợ bị từ chối; không nới parser API chung vượt3 segment.

| Method/path | Permission | Kết quả chính |
| --- | --- | --- |
| GET `overview` | activity.view | counts, bySeverity, byCategory, overTime, recentEvents/Alerts, meta |
| GET `events` | activity.view | items, page.nextCursor/hasMore, filters, meta |
| GET `events/a.ID` hoặc `events/s.UUID` | activity.view | event, meta;404 nếu không còn dữ liệu |
| GET `alerts` | activity.view | items, page, meta; mặc định mọi alert active không giới hạn ngày tạo |
| GET `alerts/UUID` | activity.view | alert, evidence với available flag, history, meta |
| GET `rules` | activity.view | rules cấu hình chỉ đọc, editable=false |
| PUT `alerts/UUID` | role.manage + CSRF | alert hiện tại và operation receipt |
| POST `export` | activity.view + CSRF | columns, scalar rows, filters, meta; frontend tạo CSV |
| POST `reconcile` | role.manage + CSRF | runId, examined/evaluated/opened/updated/suppressed, partial, range, nextCursor |

`Admin` được xử lý theo RBAC hiện tại; `Employee`/`Guest` vẫn bị chặn kể cả cố gán activity.view/role.manage. Kiểm soát cả gate, middleware và controller; ẩn menu không phải biện pháp phân quyền duy nhất.

Bộ lọc event: from/to ISO8601, severity, category, eventType, source, actorUserId, targetUserId, requestId, q và includeSelf. q nhận Request UUID, user ID hoặc mã event/reason, không tìm toàn văn body/header/email. Giới hạn tối đa31 ngày, page mặc định25/tối đa100, keyset cursor giữ range/fingerprint. Alert có status/ruleId/subject/severity và range phù hợp; alert active mặc định không bỏ sót do ngày tạo quá cũ. Không chấp nhận field lạ, query trùng key hoặc cursor khác filter.

Export tối đa5000 hàng/2 MiB; vượt giới hạn trả413 và yêu cầu thu hẹp bộ lọc. Các cột scalar trong `exportColumns` loại metadata, HMAC client và raw payload; frontend dùng `downloadCSV` hiện có với escaping/chống công thức CSV.

Quota đọc120, export5, status30, reconcile4 requests/15 phút/user, dùng `rate_limits`. Controller đặt SAVEPOINT **sau quota**; khi action lỗi chỉ rollback action, quota vẫn commit. Nhánh commit lỗi này chỉ áp dụng namespace Monitoring mới; request nghiệp vụ cũ giữ rollback cũ. Cách này tránh giữ thêm một kết nối pool trong transaction mở và giữ quota kể cả query400/export413. Kiểm thử xác nhận history failure không commit status và request400 vẫn tiêu quota trước429.

Reconcile chỉ đọc nguồn đã lưu, mặc định15 phút, tối đa24 giờ,1000 events/100 subjects và budget5 giây. Partial trả cursor để Admin tiếp tục; không khẳng định dữ liệu đầy đủ. Không phục hồi được facts đã mất trước khi persist, không tự backfill Cloudflare. Khóa toàn bộ subject được chọn theo cùng thứ tự trước khi xử lý từng event, tránh đảo thứ tự lock giữa các slice.

Lỗi SQL/query Monitoring chuyển thành503 MONITORING_UNAVAILABLE; module tắt trả503 MONITORING_DISABLED. Không trả số0 thay lỗi truy vấn. Dữ liệu đọc có meta.asOf, BACKEND_ONLY, BEST_EFFORT, NOT_GUARANTEED, collectionStatus, lastRecordedAt và externalSources NOT_CONNECTED. lastRecordedAt chỉ là thời điểm decision event mới ghi gần nhất, không phải checkpoint đồng bộ.

## 7. Giao diện và cách dùng

[security-monitoring.tsx](../../frontend/src/components/lumina/security-monitoring.tsx), [security-monitoring-details.tsx](../../frontend/src/components/lumina/security-monitoring-details.tsx), tích hợp [App.tsx](../../frontend/src/App.tsx) và CSS có scope `.security-monitoring`.

Khi module được bật trên môi trường đã chuẩn bị và Admin đăng nhập, mục **Security Monitoring** xuất hiện ở SYSTEM, hash route `#security-monitoring`.

1. Tổng quan: xem số liệu sự kiện trong kỳ, active alerts toàn thời gian, các nhóm và biểu đồ. Chưa đủ dữ liệu biểu đồ có trạng thái riêng.
2. Security Events: lọc rồi bấm áp dụng; xem chi tiết actor/target, source/context quality, reason và Request ID; dùng phân trang để xem tiếp.
3. Security Alerts: lọc trạng thái/rule, mở chi tiết evidence mẫu/lịch sử; tham chiếu hết retention hiển thị không còn khả dụng.
4. Xử lý cảnh báo: chọn transition/lý do hợp lệ và xác nhận; lỗi tạm cho phép thử lại cùng operation ID,409 tải lại version.
5. Xuất sự kiện CSV theo phạm vi đã áp dụng; không có dữ liệu và vượt giới hạn hiển thị thông báo khác nhau.
6. Đối soát15 phút; nếu partial, dùng nút tiếp tục để xử lý cursor. Không có timer tự chạy hoặc polling.

Có loading, empty, insufficient-data, disabled/config-error, query error, collection-disabled và coverage states; dates hiển thị giờ Việt Nam. Data cũ được bỏ khi tải tab mới để không render response sai loại. Không chèn dữ liệu demo vào dashboard.

## 8. Bảo mật dữ liệu và giới hạn quan sát

- Observation/facts không giữ raw Request, JWT, token, password, cookie, Authorization/header bất kỳ, body tùy ý, raw email hoặc raw IP mới. Route được chuẩn hóa. Metadata allowlist enum/ID/counter, tối đa4 KiB.
- IP dùng HMAC-SHA256 với khóa server và domain separation. Đây là định danh giả danh, vẫn cần hạn chế truy cập. Xoay key làm đứt liên kết R01B qua kỳ; không lưu raw IP để khôi phục.
- Activity Logs/rate_limits đã có raw IP từ trước vẫn theo cơ chế cũ; không tuyên bố đã xóa hoặc ẩn danh toàn bộ dữ liệu lịch sử.
- Không thu thập Access/Device Posture/Gateway bị chặn trước backend. Cloudflare Admin Activity, Vercel CDN/Runtime không tự có trong database LUMINA.
- Ghi event là best effort: process kết thúc, queue đầy, acquire timeout hoặc query lỗi có thể mất event. Reconcile chỉ bù detector trên nguồn đã commit, không đảm bảo đầy đủ. Diagnostic không in SQL/input/secret.
- Rules v1 có ngưỡng cố định trong mã cấu hình đã version; UI chỉ đọc, chưa có chỉnh rule, cron, Logpush, webhook, email alert, SIEM hoặc cơ chế lưu trữ chống sửa bởi DBA.

## 9. Danh sách file triển khai

File mới:

| Nhóm | File |
| --- | --- |
| Contract/config | `shared/securityMonitoring.ts`; `backend/src/config/securityMonitoring.ts` |
| Observation/storage | `backend/src/middleware/securityObservation.ts`; `backend/src/models/securityMonitoringModel.ts` |
| Services | `backend/src/services/securityEventService.ts`; `securityAlertService.ts`; `securityMonitoringService.ts`; `securityMonitoringLifecycle.ts` |
| Controller | `backend/src/controllers/securityMonitoringController.ts` |
| Database/maintenance | `database/migrations/005_security_monitoring.sql`; `backend/scripts/security-monitoring-retention.ts` |
| UI | `frontend/src/components/lumina/security-monitoring.tsx`; `security-monitoring-details.tsx` |
| Checks | `tests/security-monitoring-unit.ts`; `security-monitoring-ui.tsx`; `security-monitoring.ts`; `security-monitoring-performance.ts` |
| Documentation | `docs/security-monitoring/IMPLEMENTATION.md` |

File sửa trong Giai đoạn3:

| Nhóm | File và tác động |
| --- | --- |
| Adapters | `api/index.ts`, `backend/src/server.ts`, `backend/src/app.ts`: observation/lifecycle, giữ HTTP response |
| Routing/policy | `backend/src/config/apiPath.ts`, `zeroTrustPolicy.ts`: chỉ thêm namespace mới |
| Authentication/security | `backend/src/middleware/security.ts`, `zeroTrustAccess.ts`, `zeroTrustGate.ts`: nguyên nhân riêng và audit context, không bỏ middleware |
| Database | `backend/src/models/database.ts`: commit marker/request client, lock/savepoint semantics chỉ cho API mới; `systemModel.ts`: explicit cột Activity cũ |
| Business hooks | `backend/src/controllers/apiController.ts`, `services/authService.ts`, `catalogService.ts`, `mediaService.ts`: facts và context của nhánh kiểm soát hiện có |
| Runtime DB grants | `backend/scripts/runtime-role.ts`: thu hẹp grants mới sau blanket grant |
| Frontend | `frontend/src/App.tsx`, `styles.css`: menu/route/feature flag và style mới |
| Test/CI | `tests/embedded.ts`, `tsconfig.json`, `package.json`, `.github/workflows/ci.yml`: modes/scripts/includes, CI unit/UI không DB |
| Documentation/examples | `README.md`, `.env.example`, `.env.vercel.example` |

Không sửa dependency versions, Worker source/config, `vercel.json` hoặc các migration cũ. `package-lock.json` có thay đổi từ trước, không thuộc lần triển khai này. Audit và thiết kế giữ nguyên nội dung lịch sử đã bàn giao.

## 10. Kiểm tra triển khai đã chạy

Tất cả dữ liệu fixture đều ghi rõ TEST ONLY, dùng database WASM mới ở loopback hoặc mock API. Không gọi các URL Production trong đề bài, không dùng Supabase live. Trạng thái bên dưới chỉ áp dụng phạm vi bài kiểm tra đã chạy.

| Lệnh/kiểm tra | Kết quả đã quan sát |
| --- | --- |
| `npm run typecheck` | PASS, TypeScript không lỗi |
| `npm run build` | PASS; Vite còn cảnh báo bundle vượt500 kB, không phải lỗi build |
| `npm run test:security-monitoring:unit` | PASS69 assertions: chuẩn hóa/secret canary/actor/route/RBAC/config, transient retry, rollback/release, deadline và logging failure containment |
| `npm run test:security-monitoring:ui` | PASS26 assertions: guard, disabled, loading/error/empty, query không giả0, XSS text escaping, cursor/filter/export và status retry idempotency |
| `npm run test:security-monitoring` | PASS143 assertions: canonical Activity source, R01/R01B/R02/R03/R04, concurrent detector replay, API Admin/Employee/Guest hai alias, CSRF, cursor/export/reconcile, status atomicity, quota lỗi, grants chạy lại, retention và legacy audit fallback |
| `npm run test:zero-trust:unit` | PASS361 checks trong9 suites |
| `npm run test:embedded` | PASS build và9 modes: integration, checkout, accounts, security, OWASP, registration, production-mode local, runtime role, Zero Trust dispatch |
| Zero Trust dispatch trong embedded | PASS109 checks; production-mode ở trên vẫn là local, không phải Production deployment |
| `test:navigation`, `test:shopping`, `test:storefront`, `tests/accounts-ui.tsx` | PASS các suite UI hiện có |
| `npm run test:security-monitoring:perf` | Local warm p50≈230 ms, p95≈284 ms cho overview **và** một event page trong cùng lần đo;100.000 events/1.000 alerts,3 warmup và10 mẫu; cold≈250 ms ở lần đo cuối |

Phép đo đầu trước tối ưu (chưa warmup riêng) có p95≈1939 ms; gộp thống kê thành GROUPING SETS quét feed một lần và thêm index thời điểm ghi nhận đã cải thiện kết quả. Kết quả warm cuối đáp ứng target local500 ms trong lần đo này, không suy ra SLA Supabase/Vercel, không thay cho kiểm thử tải/latency nghiệp vụ và false positives ở Giai đoạn4.

Các script npm trên PowerShell có thể cần `npm.cmd` khi chính sách chặn npm.ps1; không thay Execution Policy. CI được bổ sung hai suite unit/UI không DB. Không tuyên bố CI remote đã chạy; chưa push.

## 11. Chuẩn bị sử dụng và rollback

Trên database local/staging **riêng đã được cho phép**, cần kiểm tra PostgreSQL hỗ trợ security-invoker view, baseline migration001–004 và runtime role; sau đó mới chạy migration005 bằng owner và cập nhật grants với script hiện có. Không dùng HTTP request để chạy migration. Các bước này chưa thực hiện trên hệ thống live.

Ba biến server:

| Biến | Mặc định / ý nghĩa |
| --- | --- |
| SECURITY_MONITORING_ENABLED | false; bật menu/API mới |
| SECURITY_MONITORING_CAPTURE_ENABLED | false; bật observation/capture khi module cũng bật |
| SECURITY_MONITORING_HMAC_KEY | trống; cần tối thiểu32 byte ngẫu nhiên base64url để capture hoạt động |

Key không hợp lệ khiến capture tắt và collectionStatus=CONFIG_ERROR; không làm các chức năng cũ không khởi động. Có thể bật đọc lịch sử trong khi capture tắt. Không đưa key qua VITE_, bootstrap, logs hoặc frontend.

Rollback vận hành theo thiết kế đã duyệt: tắt capture trước, tắt module nếu cần; quay về build trước sau khi được phép. Giữ migration cộng thêm và lịch sử; không chạy down/drop để rollback ứng dụng, không sửa checksum migration đã apply. Context nullable và explicit Activity columns giữ compatibility với ứng dụng cũ. Retention không phải rollback và chỉ chạy bằng quyết định bảo trì riêng.

## 12. Việc còn lại trước nghiệm thu

Giai đoạn3 đã có implementation và các kiểm tra cục bộ nêu trên. Chờ xác nhận trước khi mở Giai đoạn4 và tạo `03-test-report.md`.

| Hạng mục | Trạng thái |
| --- | --- |
| Manual browser responsive/keyboard/focus trên các kích thước thật | NOT TESTED |
| Supabase PostgreSQL/RLS với tài khoản và baseline thực tế | NOT TESTED |
| Cloudflare Access/Google SSO/MFA/Device Posture thật | NOT TESTED trong lần triển khai này |
| Vercel waitUntil/runtime termination/burst queue trên môi trường được cấp phép | NOT TESTED |
| Phân vị latency API nghiệp vụ capture on/off, detector burst, cooldown/time-boundary đầy đủ và false-positive tuning | PENDING Giai đoạn4 |
| Test matrix bảo mật đầy đủ và báo cáo03 | PENDING phê duyệt Giai đoạn4 |
| Kế hoạch triển khai Giai đoạn5 | PENDING; chưa lập kế hoạch triển khai khi chưa nghiệm thu |

Không suy diễn PASS cho các mục chưa chạy. Việc bật tính năng trên môi trường sử dụng thật, chạy migration/retention, push/merge/deploy hoặc thay đổi Cloudflare vẫn cần yêu cầu rõ ràng của chủ dự án.
