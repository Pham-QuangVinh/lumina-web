# Giai đoạn 4 — Testing & Security Verification

Ngày: **02/12/2026**, múi giờ Asia/Saigon. Branch: `feature/security-monitoring`. Phạm vi được chủ dự án xác nhận: **chỉ database ảo; không kết nối hoặc thay đổi database thật**.

## 1. Kết luận trong phạm vi được kiểm tra

**PASS trên môi trường ảo/cục bộ** cho các bài kiểm tra có bằng chứng bên dưới. Đã sửa một lỗi so sánh timestamp/watermark phát hiện trong kiểm tra cooldown. Các bộ hồi quy và mục tiêu latency cục bộ đã đạt sau sửa.

Kết luận này **không phải nghiệm thu Supabase/Vercel/Cloudflare Production**. Cấu hình TLS, pooler, quyền trên Supabase thật, Access/MFA/Device Posture thật và hành vi serverless khi bị kết thúc vẫn NOT TESTED theo phạm vi người dùng yêu cầu.

Giới hạn đã quan sát: cơ chế best effort có thể mất sự kiện khi burst. Ở phép đo40 request đồng thời,20 request bị từ chối tạo facts; scheduler nhận5 envelope, bỏ15 do giới hạn hàng đợi,4 sự kiện được lưu. Một envelope đã nhận cũng không được lưu khi tranh chấp/acquire timeout. Response nghiệp vụ vẫn giữ đúng trạng thái. Đây là bằng chứng giới hạn thu thập, không được diễn giải thành “không có hành vi bị chặn” hoặc “log đầy đủ”.

## 2. Môi trường, cách cô lập và khả năng tái lập

- Node `v24.16.0`, Windows/PowerShell; TypeScript, tsx, PGlite và jsdom theo lockfile hiện có. Không thêm dependency.
- PGlite trong bộ nhớ, socket chỉ bind `127.0.0.1`, database tên `lumina_test`; mỗi mode tạo database mới rồi đóng. Bài migration upgrade dùng PGlite trực tiếp trong bộ nhớ, không có kết nối mạng.
- [embedded.ts](../../tests/embedded.ts) đặt DATABASE_URL từ socket tạm, cố định schema test và tắt các nguồn Supabase Storage/SMTP/Worker cấu hình ngoài. DOTENV_CONFIG_PATH trỏ vào đường dẫn không tồn tại và được assert trước khi import runtime. Không đọc `.env` thật hoặc CA file kế thừa từ shell.
- Chrome headless dùng profile tạm riêng, HTTP và DevTools chỉ loopback. Request trang ra origin ngoài bị chặn. Zero Trust được tắt **chỉ trong process browser fixture** để kiểm tra UI local; JWT/gate/RBAC được kiểm tra riêng bằng chữ ký RSA và JWKS giả cục bộ, không đổi source hay chính sách IAP thật.
- Fixture/canary/screenshot đều TEST ONLY. Không seed dữ liệu giả lên hệ thống thật, không sử dụng credentials thật. Log được lưu sau khi lọc chuỗi có dạng JWT/connection URL.

Chạy lại từ thư mục gốc:

```powershell
npm.cmd run test:security-monitoring:stage4
```

Runner [security-monitoring-evidence.mjs](../../scripts/security-monitoring-evidence.mjs) chạy tuần tự để benchmark không tranh CPU với suite khác. Dùng `npm.cmd` khi PowerShell chặn npm.ps1. Script test không cần file `.env`. Chrome/Edge cục bộ là điều kiện của bài native browser; không có browser thì bài này phải ghi BLOCKED/FAIL, không tự coi PASS.

Có thể chạy riêng một bài bằng các scripts `test:security-monitoring:unit`, `:ui`, `:migration`, `:verification`, `:browser`, `:perf`; các bài cần DB vẫn tự tạo DB ảo. Không đổi TEST_DATABASE_URL sang Supabase.

## 3. Bằng chứng và kết quả lệnh

[manifest.json](evidence/2026-12-02/manifest.json) chứa exit code, trạng thái, thời gian chạy và SHA256 của từng log; [source-sha256.json](evidence/2026-12-02/source-sha256.json) ghi checksum source/test liên quan. Manifest giữ kết quả cuối của từng bài sau những lần chạy lại có lý do; không phải tất cả entry được tạo trong cùng một lượt process duy nhất.

| Suite / log | Kết quả cuối quan sát |
| --- | --- |
| [TypeScript](evidence/2026-12-02/build.txt), [Vite build](evidence/2026-12-02/vite-build.txt) | PASS; không lỗi type/build; Vite còn warning chunk lớn hơn500 kB |
| [Monitoring unit](evidence/2026-12-02/monitoring-unit.txt) | PASS69 assertions |
| [Monitoring UI/jsdom](evidence/2026-12-02/monitoring-ui.txt) | PASS36 assertions |
| [Monitoring integration](evidence/2026-12-02/monitoring-integration.txt) | PASS143 assertions |
| [Migration upgrade](evidence/2026-12-02/monitoring-migration.txt) | PASS18 assertions, database có001–004 và dữ liệu cũ, role runtime/anon/authenticated tồn tại trước005 |
| [Stage4 verification](evidence/2026-12-02/monitoring-verification.txt) | PASS174 assertions trong lần lưu cuối; số assertion resume có thể thay đổi theo số slice cần xử lý |
| [Chrome native browser](evidence/2026-12-02/monitoring-browser.txt) | PASS26 assertions,1440×1000 và390×844 |
| Zero Trust9 suites: access/policy/gate/JWKS/routing/security/client/UI/Worker | PASS361 checks; log riêng trong [thư mục bằng chứng](evidence/2026-12-02/) |
| [Regression database](evidence/2026-12-02/regression-db.txt) | PASS9 modes,520 assertions: integration183, checkout74, accounts67, security58, OWASP10, registration3, production-mode local9, runtime role7, Zero Trust dispatch109 |
| [Navigation](evidence/2026-12-02/navigation.txt), [shopping](evidence/2026-12-02/shopping.txt), [storefront](evidence/2026-12-02/storefront.txt), [accounts UI](evidence/2026-12-02/accounts-ui.txt), [request URL](evidence/2026-12-02/request-url.txt) | PASS toàn bộ suite hiện có |
| [Performance](evidence/2026-12-02/monitoring-performance.txt) | PASS các target cục bộ được đo, chi tiết mục6 |

Các dòng “Applied migration”, “Created initial admin”, role setup, permission-denied hoặc API rejected trong log đều thuộc DB/process test tạm; không phải thao tác trên Supabase hoặc bằng chứng Production.

## 4. Ma trận chức năng và bảo mật

| Mã | Kịch bản đã kiểm tra | Trạng thái / bằng chứng |
| --- | --- | --- |
| F01 | Enum, bounded metadata, route template, actor/target, HMAC và secret canaries | PASS, unit + integration |
| F02 | LOGIN/LOGIN_FAILED/admin canonical từ Activity; quyết định mới từ security_events; legacy mapping | PASS, integration + migration upgrade |
| F03 | Business rollback, audit commit, missing-context SAVEPOINT fallback; status/history atomic | PASS, integration; trigger lỗi history không commit status |
| F04 | Transient retry với cùng ID, commit thành công nhưng mất receipt08006, pool failure, missing view/column | PASS, unit + verification; không duplicate event sau unknown commit outcome |
| F05 | Threshold−1/threshold/threshold+1, exact lower-bound bị loại, actor/target, unknown target và NAT/HMAC khác nhau, legacy không thành evidence | PASS, verification group F05 và integration R01–R04 |
| F06 |20 detector transactions tranh cùng subject; unique active/history và count | PASS trong PGlite, verification F06; không thay thế kiểm tra nhiều PostgreSQL session thật |
| F07 | Replay/watermark, terminal cooldown, evidence mới sau cooldown; không tự reopen từ evidence cũ | PASS sau sửa timestamp, verification F06 |
| F08 |25 cặp trạng thái, allowed/forbidden, version conflict, idempotency retry/conflict, history failure rollback | PASS, verification F08 + integration + UI + Chrome |
| F09 | Date/source/category/severity/event/reason/user/request filters, event/alert keyset cursor, active alert cũ hơn7 ngày | PASS, verification F09 + integration + UI |
| F10 | Export0/5000/5001 hàng và giới hạn2 MiB, scalar allowlist, CSV quoting/formula prefix | PASS, verification F10 + UI36 assertions |
| F11 | Nguồn đã lưu nhưng detector chưa chạy;1001 events, row/budget partial và resume, evidence sample10, missing view503 | PASS, verification F11; partial không được gọi là xử lý toàn bộ |
| RB01 | Admin/Employee/Guest, anonymous có valid Access JWT nhưng thiếu LUMINA session; read/export/status/reconcile và alias workspace | PASS, integration + verification anonymous matrix |
| RB02 | Menu/deep link bị chặn cho non-admin, read-only controls, client không tự cấp quyền | PASS, unit/UI/Chrome |
| ZT01 | Valid, missing/invalid/expired JWT, issuer/audience/signature, JWKS failure | PASS,9 Zero Trust suites + verification đối chiếu event/reason thực đã lưu |
| ZT02 | Gate rejection trước DB/body/controller, telemetry flush sau dispatch; Request ID đối chiếu | PASS, integration + Zero Trust dispatch109 checks |
| ZT03 | Session revoked/expired/non-Active/mismatch/recheck; thiếu session không bị gán SESSION_EXPIRED | PASS, Zero Trust suites + verification SESSION_UNAVAILABLE |
| DS01 | Password/JWT/cookie/API-key/body/header canaries không vào metadata/context/history/export | PASS, unit + integration + verification; không khẳng định legacy raw IP đã được xóa |
| DS02 | SQL/query injection, duplicate query key, cursor tamper, text/HTML escaping, CSV formula | PASS, verification + UI; bảng users vẫn nguyên sau probe |
| DS03 | Runtime read/insert hợp lệ; UPDATE/DELETE/TRUNCATE event/history, immutable alert columns và anon/authenticated access bị chặn; chạy role script hai lần | PASS, verification + migration/integration |
| DS04 | AsyncLocalStorage actor/UUID isolation, event replay và rollback | PASS, unit + integration |
| LC01 | Vercel adapter gọi waitUntil qua request-context stub, local res.finish persist, buffer overflow/drain, acquire timeout/release, lỗi detector không mất event transaction1 | PASS local/stub, verification + unit + Chrome; lifecycle nền tảng thật NOT TESTED |
| RG01 | Guest storefront/checkout, Employee inventory/orders, Admin users/roles/reports, auth/products/customers/notifications/Activity | PASS,9 DB regression modes và UI suites |
| OP01 | Dry-run calculation, event90 ngày, terminal180 ngày/history, active retained, runtime không xóa history | PASS, integration + grants; CLI không được chạy bằng cấu hình DB thật |
| OP02 | Flags off, không còn tên bảng/view Monitoring/context; Activity/login/inventory cũ vẫn dùng được | PASS, verification OP02 và migration upgrade |

Nguồn kiểm tra mới: [security-monitoring-verification.ts](../../tests/security-monitoring-verification.ts), [security-monitoring-migration.ts](../../tests/security-monitoring-migration.ts), [security-monitoring-browser.ts](../../tests/security-monitoring-browser.ts). Các module nghiệp vụ/bảo mật được kiểm tra giữ trong [bàn giao Giai đoạn3](IMPLEMENTATION.md).

## 5. Vấn đề phát hiện và xử lý

| ID | Phát hiện | Xử lý / kiểm tra lại |
| --- | --- | --- |
| BUG-01 | Timestamp có offset ngoài UTC hoặc số chữ số thập phân khác nhau có thể được so sánh từ điển sai, khiến replay bị coi là evidence mới sau cooldown | Sửa `preciseTime` tại [securityAlertService.ts:25](../../backend/src/services/securityAlertService.ts#L25): chuyển offset về UTC và cố định6 chữ số, giữ microsecond. Verification F06 đã tái hiện FAIL trước sửa và PASS sau sửa; integration/Zero Trust/regression chạy lại đạt |
| LIMIT-01 | Hàng đợi4 batch/process và acquire200 ms có thể làm mất telemetry khi burst | Giữ thiết kế best effort đã duyệt; ghi số liệu mất thực tế ở mục6, không tăng pool/bỏ gate/tạo dữ liệu bù giả |
| TEST-01 | Dồn20 jobs qua telemetry acquire200 ms có thể bị drop trước khi kiểm chứng dedup | Tách bài20 detector transactions khỏi chính sách admission: dùng transaction test với pool acquire thông thường. Deadline/drop200 ms được kiểm tra riêng bằng unit/LC01/burst. Không nới timeout Production |
| LIMIT-02 | Vite cảnh báo chunk≈784 kB minified | Build vẫn PASS; không mở rộng scope sang thay kiến trúc bundle trong Giai đoạn4 |

Chỉ sửa source thực thi tại helper timestamp; không đổi schema005, dependency, chính sách RBAC, Cloudflare/Worker hoặc deployment configuration. Harness được bổ sung kiểm tra dotenv path, schema/CA isolation và coi child bị signal là lỗi.

## 6. Hiệu năng và tải cục bộ

[security-monitoring-performance.ts](../../tests/security-monitoring-performance.ts) chạy paired off/on luân phiên35 vòng, bỏ5 warmup, đo30 mẫu mỗi nhóm. Thời gian flush được chờ **sau** khoảng đo response; burst riêng đo cạnh tranh pool thực tế. Các con số chỉ thuộc PGlite/loopback trên máy hiện tại.

| Chỉ tiêu | Kết quả cuối | Target thiết kế / kết luận |
| --- | --- | --- |
| In-memory observation p95 |≈0,040 ms |≤2 ms: PASS |
| Inventory response p95 capture off/on |≈14,99 /17,92 ms; tăng≈2,94 ms | Tăng≤max(10 ms,5% baseline): PASS |
| Logout có audit p95 off/on |≈20,37 /23,45 ms; tăng≈3,08 ms | Tăng≤max(50 ms,15% baseline): PASS |
|100.000 events +1.000 alerts, overview và event page cùng lượt đo | Warm p50≈293 ms, p95≈329 ms; cold≈394 ms;3 warmup/10 mẫu | Warm≤500 ms: PASS |
|40 requests đồng thời:20 hợp lệ/20 bị RBAC chặn | Response p95≈366,75 ms; status đúng cả40 | Không đặt SLA cho burst; kiểm tra outcome PASS |
| Telemetry trong burst trên | Accepted5, queue dropped15, persisted4/20 denial facts | Chứng minh mất dữ liệu khi quá tải; không phải retention hay “không có sự kiện” |
| Kích thước synthetic | security_events≈52.027.392 byte, security_alerts≈548.864 byte | Bao gồm indexes tại thời điểm đo; không suy ra dung lượng Supabase thật |

EXPLAIN trong log xác nhận event page dùng `security_events_time` và nhánh Activity dùng `activity_time`; overview dùng GROUPING SETS từ Giai đoạn3 để giảm quét feed. Đây không phải phép đo trên PostgreSQL native/pooler hoặc kiểm thử tải Production.

## 7. Kiểm tra trình duyệt và ảnh

Chrome headless chạy ứng dụng build thực qua `createAppServer`, database ảo và cookie/CSRF thực của fixture. Có click chuột, Tab/Escape, trả focus, non-admin deep link, HTTP denial ghi tại res.finish và thao tác ACKNOWLEDGED tạo history thực. Trạng thái query lỗi được gây có chủ đích ở fetch trong browser test, không sửa API sản phẩm hoặc trả số0 thay lỗi.

- [Desktop overview1440×1000](evidence/2026-12-02/browser-desktop-overview.png).
- [Mobile events390×844](evidence/2026-12-02/browser-mobile-events.png).
- [Mobile query error](evidence/2026-12-02/browser-mobile-error.png).
- [Mobile alert và lịch sử](evidence/2026-12-02/browser-mobile-alert.png).

Ảnh có nhãn TEST ONLY. Automated native-browser PASS; kiểm thử thao tác thủ công của người sử dụng, screen reader và nhiều engine trình duyệt vẫn NOT TESTED. Không gọi đây là kiểm thử SSO/MFA thật.

## 8. Hạng mục chưa kiểm tra và bước tiếp theo

| Hạng mục | Trạng thái | Lý do |
| --- | --- | --- |
| Supabase thật: TLS/CA, owner/custom role, inherited grants, RLS/pooler và baseline migrations | NOT TESTED | Người dùng yêu cầu chỉ DB ảo |
| Cloudflare Access/Google SSO/MFA/Device Posture/Gateway thật | NOT TESTED | Không thay đổi hoặc gọi môi trường thật |
| Vercel waitUntil khi freeze/terminate, nhiều instance và pool cạnh tranh thực | NOT TESTED | Chỉ contract stub và local server |
| Multi-session PostgreSQL native và race giữa instance khác nhau | NOT TESTED | PGlite tuần tự hóa transaction;20 jobs không chứng minh native concurrency |
| Tuning false positives dựa trên lịch sử sử dụng thật, traffic distribution/NAT thực | PENDING | Không dùng hoặc thu thập dữ liệu thật ở giai đoạn này |
| Production migration, push/merge/deploy, retention apply | NOT TESTED / NOT EXECUTED | Chưa được yêu cầu thực hiện |

Trong các bài local đã chạy không còn FAIL/BLOCKED ở manifest cuối. Các mục NOT TESTED/PENDING ở trên vẫn giữ nguyên, không gộp thành PASS.

Theo yêu cầu mới, đã viết [hướng dẫn thao tác với database thật](04-real-database-runbook.md) để người vận hành dùng sau. File đó không được thực thi trong phiên kiểm thử này. Trước nghiệm thu môi trường thật cần xác nhận riêng đích, backup, baseline và quyền; không có thao tác cloud/DB thật tự động tiếp nối báo cáo này.
