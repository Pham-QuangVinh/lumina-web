# Giai đoạn 5 — Deployment Plan: Security Monitoring v1 B

Ngày lập: **02/12/2026**, Asia/Saigon. Phạm vi phiên làm việc: **chỉ lập kế hoạch và tài liệu, không thực thi triển khai**.

Tài liệu đi cùng: [thiết kế](02-architecture-design.md), [bàn giao implementation](IMPLEMENTATION.md), [báo cáo kiểm thử](03-test-report.md), [runbook database thật](04-real-database-runbook.md).

## 0. Trạng thái, điều kiện phát hành và quyền thực hiện

**Kế hoạch đã được chuẩn bị; Production hiện NO-GO cho đến khi các điều kiện bên dưới có bằng chứng và chủ dự án yêu cầu triển khai rõ ràng.** Giai đoạn4 có24 nhóm kiểm tra/build PASS trong DB ảo/cục bộ; các kiểm tra Supabase, TLS/pooler, Cloudflare và Vercel thật vẫn NOT TESTED. Không nâng các kết quả này thành PASS môi trường thật.

| Gate | Điều kiện để đi tiếp | Trạng thái lúc lập kế hoạch |
| --- | --- | --- |
| G0 — local evidence | Kiểm tra log/source checksum, review diff và giữ kết quả Giai đoạn4 | PASS cho snapshot kiểm thử cục bộ; release SHA chưa chốt |
| G1 — release candidate | Commit chứa đúng thay đổi đã duyệt, môi trường đích được định danh, automation Git/Vercel được kiểm soát | PENDING |
| G2 — compatibility trên staging riêng | PostgreSQL native/Supabase staging: baseline/backup/TLS/grants/RLS/pooler, transaction concurrency, API và lifecycle Vercel; luồng IAP tương thích | NOT TESTED; chỉ thực hiện khi được yêu cầu riêng |
| G3 — Production preparation | Đúng project/schema, backup/restore, migration/grants, runtime chỉ đọc đạt; giữ feature/capture off | NOT EXECUTED |
| G4 — activation | Bản phát hành đã qua smoke; chủ dự án cho bật đọc, sau đó bật capture | NOT EXECUTED |
| G5 — acceptance | Checklist mục10, theo dõi sau phát hành và người chịu trách nhiệm ký nhận | PENDING |

Không bỏ qua G2 chỉ vì dashboard chạy trong PGlite. Nếu chưa có staging thích hợp, dừng ở kế hoạch; đề xuất chuẩn bị staging riêng để duyệt, không dùng Production làm môi trường thử thay thế.

| Thao tác | Quyền trong phiên này |
| --- | --- |
| Đọc repository, đối chiếu bằng chứng, viết kế hoạch | Được phép |
| Commit/push/PR/merge, tạo Preview hoặc đổi biến môi trường thật | Chưa thực hiện; cần yêu cầu tiếp theo cho thao tác tương ứng |
| Apply migration/role script trên Supabase Production | Cần yêu cầu rõ ràng, xác nhận project/schema/window/backup |
| Deploy/promote/rollback Vercel Production | Cần yêu cầu rõ ràng, release SHA/deployment ID và đích được xác nhận |
| Đổi Cloudflare Access Policies hoặc Worker Production | Ngoài kế hoạch phát hành này; nếu phát sinh nhu cầu phải báo và xin duyệt riêng |

Các bước bên dưới đều là **kế hoạch tương lai**, không phải nhật ký đã thực hiện.

## 1. Git branch và release candidate

Baseline kiểm tra trong workspace:

| Trường | Giá trị / giới hạn |
| --- | --- |
| Branch hiện tại | `feature/security-monitoring` |
| HEAD hiện tại | `60490470bd8e5040c0587c906e1757399627a94e` |
| Branch gốc của tính năng | `research/zero-trust`, theo bàn giao Giai đoạn3 |
| Working tree | Có nhiều thay đổi chưa commit và file mới; implementation chưa có release commit riêng |
| Thay đổi có trước | README, việc dọn docs, apiController và lockfile từ các yêu cầu trước; cần review riêng trong diff tổng |
| Production branch trên Vercel | Chưa xác minh; không mặc định là main |

Trước khi tạo release candidate, review danh sách file ở IMPLEMENTATION và các thay đổi Giai đoạn4, đặc biệt helper timestamp `preciseTime`. Chọn rõ phạm vi commit; không stage toàn bộ working tree một cách máy móc, không bỏ/ghi đè thay đổi có sẵn. Giữ `.env`, `.dev.vars`, credentials, private keys, uploads và database dumps ngoài commit.

Sau khi được phép, tạo commit/PR theo quy trình của dự án, ghi SHA và checksum migration005. Đối chiếu với [source-sha256.json](evidence/2026-12-02/source-sha256.json); nếu source khác snapshot đã kiểm thử thì chạy lại các suite liên quan trên DB ảo và cập nhật evidence trước G2. Tên branch không thay cho bằng chứng commit đã được kiểm tra.

**Kiểm tra automation trước bất kỳ push/merge nào:** Vercel Git integration có thể tự deploy khi push branch hoặc merge production branch. Vì vậy push không được xem là chỉ lưu code. Phải xác minh Production Branch, preview triggers, môi trường DB và quyền deploy trước khi cho thao tác Git tạo deployment. Không tự sửa project settings hay tắt integration trong phiên này. Tham khảo [Vercel Git deployments](https://vercel.com/docs/git).

CI hiện có `npm ci`, typecheck, Monitoring unit/UI và `npm audit --audit-level=high`; CI remote và dependency audit remote chưa được xác nhận PASS trong phiên lập kế hoạch. Xem [.github/workflows/ci.yml](../../.github/workflows/ci.yml). Full DB ảo/native-browser không tự có trong CI chỉ vì có evidence local.

## 2. Migration plan

Migration duy nhất của tính năng: [005_security_monitoring.sql](../../database/migrations/005_security_monitoring.sql). Không sửa001–004 hoặc checksum của migration đã apply.

| Thay đổi | Tác động dự kiến |
| --- | --- |
| activity_logs thêm request_id/security_context nullable | Bản ứng dụng cũ tiếp tục INSERT các cột cũ; legacy context giữ NULL |
| security_events | Quyết định backend mới, dedup key/Request ID và metadata giới hạn |
| security_alerts/security_alert_history | Trạng thái, watermark/evidence, optimistic version và audit transition |
| security_event_feed | View security-invoker hợp nhất canonical Activity với events mới |
| Indexes/FK/check constraints/RLS/grants | Kiểm soát toàn vẹn, quyền runtime và truy vấn |

Thực hiện G2 trên database staging riêng trước. Với Production, chỉ bắt đầu G3 khi được yêu cầu rõ ràng:

1. Xác nhận project/host/database/schema và identity owner; kiểm tra version, baseline001–004/checksum, Users/Roles/Permissions có sẵn, dung lượng và backup/restore.
2. Giữ ứng dụng hiện tại và cả hai flags off. Chọn cửa sổ bảo trì phù hợp kích thước Activity Logs; thông báo tác động theo quy trình được duyệt, không tự gửi tin nhắn ra ngoài.
3. Chạy preflight **chỉ đọc** trong [runbook mục4](04-real-database-runbook.md#4-preflight-chỉ-đọc-trước-migration). Sai đích/checksum/version/role thì dừng.
4. Dùng owner chạy migration runner, sau đó runtime-role script theo [runbook mục5](04-real-database-runbook.md#5-chạy-migration-và-cập-nhật-grants). Không chạy SQL005 rời để bỏ qua ledger. Không gọi migration/seed từ HTTP, Vercel build hay request.
5. Kiểm tra005 đã ghi ledger đúng checksum, đủ bảng/view/constraints/indexes; Users/Activity/nghiệp vụ cũ không bị mất hoặc đổi dữ liệu.
6. Kết nối lại bằng `lumina_app`, chạy kiểm tra chỉ đọc quyền hiệu lực và view ở [runbook mục6](04-real-database-runbook.md#6-kiểm-tra-bằng-tài-khoản-runtime). Chỉ qua G3 khi đạt.

Migration chứa ALTER TABLE và CREATE INDEX thông thường, không phải online/concurrent migration. Trên bảng Activity lớn có thể chờ/giữ lock; phải đo thời gian/lock trên staging có kích thước phù hợp trước khi chốt maintenance window. Không tự đặt con số downtime hoặc tăng timeout để bỏ qua vấn đề. Runner [migrate.ts](../../backend/src/models/migrate.ts) đang dùng transaction và statement timeout của [database.ts](../../backend/src/models/database.ts); nếu không đủ budget, dừng để review phương án được duyệt.

Nếu migration lỗi, xác nhận transaction/ledger đã rollback bằng truy vấn chỉ đọc trước khi thử lại. Không sửa bản005 đã apply, không seed lại, không drop/truncate để “làm sạch”. Nếu migration đã commit nhưng grants/runtime check thất bại, để flags off và sửa vấn đề quyền theo phạm vi được duyệt; chưa đưa traffic Monitoring vào sử dụng.

## 3. Environment variables và secret management

Các scope Development/Preview/Production phải được kiểm tra riêng; Preview không dùng DB hoặc secret Production. Không đọc/xuất giá trị secret vào kế hoạch. Chỉ lưu reference/version của secret manager và người chịu trách nhiệm.

| Biến | Trạng thái phát hành dự kiến | Kiểm tra |
| --- | --- | --- |
| SECURITY_MONITORING_ENABLED | false lúc deploy ban đầu; true khi cho phép đọc | Server bootstrap điều khiển menu/API, không phải VITE_ |
| SECURITY_MONITORING_CAPTURE_ENABLED | false ban đầu; true sau smoke đọc và duyệt capture | false vẫn cho xem lịch sử nếu module enabled |
| SECURITY_MONITORING_HMAC_KEY | Secret server, ít nhất32 byte ngẫu nhiên base64url | Không dùng khóa fixture hoặc Worker secret; không in giá trị |
| DATABASE_URL | Runtime role lumina_app, đúng đích theo scope | Owner URL không nằm trong Vercel runtime |
| DATABASE_SCHEMA | Schema đã xác minh; mặc định code là lumina | Không tự đổi schema đang dùng |
| DATABASE_SSL / DATABASE_CA_PEM | SSL=true, CA/trust chain phù hợp môi trường thật | Giữ rejectUnauthorized; không trỏ CA_FILE local trên Vercel |
| DATABASE_POOL_MAX | Giữ2 trừ khi có connection budget được duyệt | Tổng connection phụ thuộc số instance, không chỉ từng process |
| ZERO_TRUST_ENABLED | true trên Production và môi trường phát hành có cùng yêu cầu | Không tắt để vượt qua lỗi JWT/origin |
| CF_ACCESS_TEAM_DOMAIN / CF_ACCESS_AUD | Cấu hình đúng Access Application hiện có | Không tự đổi issuer/audience hoặc policy |
| APP_ORIGIN | HTTPS upstream origin chính xác của deployment/alias được chọn | Không có path/query; phải khác WORKER_ORIGIN |
| WORKER_ORIGIN / WORKER_PROXY_SECRET | Đúng Worker đang dùng, có đồng thời | Shared secret khớp; không rotate trong release này |
| SUPABASE_URL / SUPABASE_STORAGE_KEY / SUPABASE_BUCKET | Giữ private storage đã xác minh theo scope | Storage key server-only; không nhầm với PostgreSQL password |
| DEMO_MODE | false | Không seed demo hoặc chèn fake security events |
| INIT_ADMIN_* / INIT_RUNTIME_PASSWORD | Chỉ ở bước thiết lập/bảo trì được duyệt | Không đưa vào runtime Vercel |
| SMTP và cấu hình nghiệp vụ còn lại | Giữ theo baseline môi trường | Không đổi kèm tính năng Monitoring |

Nguồn validation thực tế: [readMonitoringConfig](../../backend/src/config/securityMonitoring.ts), [runtime.ts](../../backend/src/config/runtime.ts), [readZeroTrustConfig](../../backend/src/config/zeroTrust.ts), [readWorkerProxyConfig](../../backend/src/config/workerProxy.ts).

Khóa HMAC thiếu/sai khi yêu cầu capture làm collectionStatus=CONFIG_ERROR và capture tắt; không coi đây là trạng thái thu thập tốt. Giữ cùng khóa giữa các deployment/instance cùng môi trường. Rotation là thao tác riêng: subject R01B mới không liên kết khóa cũ; không xóa lịch sử để che sự thay đổi.

Thay biến môi trường trên Vercel không cập nhật deployment đang chạy; phải tạo deployment mới tương ứng. Mỗi lần bật/tắt flags trong kế hoạch này bao gồm bước rollout/redeploy được phép và xác minh deployment ID mới. Không giả định có kill switch tức thời chỉ bằng sửa Project Settings. Tham khảo [Vercel environment variables](https://vercel.com/docs/environment-variables).

## 4. Vercel deployment plan

### 4.1. Cấu hình repository và giới hạn đã biết

[vercel.json](../../vercel.json) khai báo `npm ci`, `npm run build`, output `frontend/dist`, Node function `api/index.ts` có maxDuration30 giây; rewrite `/api/*` và `/workspace/api/*` vào cùng entry point. [api/index.ts](../../api/index.ts) lên lịch telemetry qua waitUntil sau dispatch, không migrate/seed. Các giá trị này là cấu hình **trong repository**, không chứng minh Project Settings live giống hệt.

Kiểm tra trong project đích: Node24.x theo package.json, build settings/runtime/function limits áp dụng thực tế, deployment protection, routing/headers và scope environment. Gói/quota thực tế chưa được xác minh; không mặc định waitUntil bền vững hoặc chạy được sau platform termination.

Không dùng `/healthz` làm bằng chứng API Production Vercel: route này nằm trong Node local server, không được khai báo thành Vercel health endpoint riêng. Smoke phải gọi bootstrap/Monitoring API và xác nhận JSON thực, tránh nhầm frontend HTML hoặc trang đăng nhập Access thành API200.

### 4.2. Preview/staging phải có topology tương thích

Preview cần DB staging riêng và các origin/Access/Worker tương thích. Không dùng Preview với Production DATABASE_URL để tiện thử.

Có hai ràng buộc từ source cần giải quyết trước G2:

- [createDispatcher](../../backend/src/app.ts) kiểm tra origin Production theo APP_ORIGIN. Candidate URL ngẫu nhiên không tự trở thành origin được phép; một403 do hostname không phải chứng cứ JWT/RBAC đã hoạt động trên candidate.
- [Worker settings](../../cloudflare/lumina-zt-demo/worker.mjs) ghim PUBLIC_ORIGIN vào mẫu hostname `lumina-zt-demo.*.workers.dev` và upstream vào `*.vercel.app`. [wrangler.jsonc](../../cloudflare/lumina-zt-demo/wrangler.jsonc) hiện trỏ về origin Production được ghi trong repo. Clone Worker với tên mới hoặc đổi hostname tùy ý không mặc định dùng được code hiện tại.

Do đó, cần xác nhận một topology staging độc lập đã được cho phép và đáp ứng các validator hiện tại. Nếu cần sửa validator hoặc thêm Access Application/Worker staging, trình bày diff và xin duyệt riêng; không tự chuyển Worker Production sang Preview, không thêm wildcard host và không tắt IAP. Nếu chưa có topology này thì G2 chưa đạt.

### 4.3. Thứ tự phát hành có kiểm soát

| Bước tương lai | Đầu vào / thao tác được duyệt | Điều kiện qua bước |
| --- | --- | --- |
| V0 | Chốt release SHA, project, environment, DB reference và deployment rollback | G1 và kế hoạch hồi phục được duyệt |
| V1 | Tạo Preview/staging riêng theo topology được xác nhận, flags off | Build/routing/nghiệp vụ cũ đạt; không chạm DB Production |
| V2 | Migration/grants staging, bật đọc rồi capture staging, test native DB + full IAP | G2 đạt; lưu bằng chứng mới, không chỉ ảnh UI |
| V3 | Owner chuẩn bị Production migration/grants theo mục2 khi được yêu cầu | G3 đạt; flags Production vẫn off |
| V4 | Phát hành release đã chốt lên Production, module/capture false | Nghiệp vụ, auth và Zero Trust cũ qua smoke |
| V5 | Rollout bản cấu hình module=true/capture=false | Admin đọc được, non-admin bị chặn, Activity cũ giữ nguyên |
| V6 | Sau duyệt, rollout module=true/capture=true với HMAC hợp lệ | Meta ENABLED, sự kiện tự nhiên được đối chiếu và hiệu năng chấp nhận |
| V7 | Theo dõi, hoàn tất checklist và ký nhận | G5 đạt hoặc rollback theo mục8 |

Không bắt đầu V3/V4 chỉ vì có tài liệu này. Trước mỗi thao tác ghi/rollout phải có yêu cầu của chủ dự án cho đúng đích/phạm vi. Không chạy push, merge, CLI deploy hoặc promote trong phiên lập kế hoạch.

Nếu dùng chức năng promote Preview, kiểm tra cơ chế build/environment của đường promote đã chọn: tài liệu Vercel mô tả Preview→Production có thể rebuild bằng Production variables. Không coi byte/code/config của Preview đã thử là deployment Production đã được kiểm tra; ghi ID mới và chạy smoke lại. Tham khảo [Vercel promote Preview](https://vercel.com/docs/deployments/promote-preview-to-production).

## 5. Supabase compatibility

| Điều kiện cần kiểm tra ở G2/G3 | Bằng chứng cần giữ |
| --- | --- |
| PostgreSQL hỗ trợ schema005/security-invoker view; baseline001–004 đúng checksum | Version, schema và ledger checksum; không có URL/password |
| Đúng owner/runtime và project; TLS có xác minh chứng chỉ | Preflight identity, kết quả TLS từ client; không suy TLS chỉ từ một chỉ số pooler |
| View SELECT bằng lumina_app, RLS bật, runtime không phải owner/superuser/bypassrls | Kết quả quyền hiệu lực và role attributes |
| Events/history append-only; alert chỉ UPDATE cột lifecycle/evidence được phép | Kiểm tra grants/column privileges; anon/authenticated không đọc được |
| Script role chạy lại không mở UPDATE/DELETE/TRUNCATE log | Test trên staging dùng một lần; Production ưu tiên kiểm tra quyền chỉ đọc |
| Session/transaction pooler thực tế và SET LOCAL/savepoint/advisory xact lock | Kết quả trên PostgreSQL native qua đúng mode/role; không suy từ PGlite |
| Nhiều instance/pool và detector/status race | Một active alert/rule/subject, history atomic, không leak connection |
| Dung lượng, index build time, query plan và latency | Đo staging phù hợp dữ liệu dự kiến; không load test Production |
| Backward compatibility của build rollback với schema005/grants | Activity/login/inventory/checkout và explicit Activity columns vẫn hoạt động |

Lấy endpoint/port/mode từ Connect của project, không đoán từ ví dụ. Custom role qua shared pooler có định dạng username riêng; CA phải được driver sử dụng, không chỉ tải file về. Các điều kiện này cần xác minh riêng trên đích thật. Tham khảo [Supabase connections](https://supabase.com/docs/guides/database/connecting-to-postgres), [SSL enforcement](https://supabase.com/docs/guides/platform/ssl-enforcement).

Không thay REST exposed schemas, anon/service-role permissions hoặc Storage bucket để Monitoring đọc được. Không chạy initialization/seed cho tính năng bổ sung vào hệ thống đang có dữ liệu. Retention90 ngày cho decision events và180 ngày cho terminal alerts/history là chính sách thiết kế, không phải cron đã triển khai; mọi cleanup là bảo trì riêng được duyệt.

## 6. Zero Trust compatibility

Giữ luồng hiện tại được source hỗ trợ: Browser → Cloudflare Access → Worker → Vercel dispatcher/gate → session/RBAC/controller → PostgreSQL. Access Policy, SSO/MFA và posture phải được người có quyền xác minh ở môi trường đích; source không đủ để kết luận cấu hình Cloudflare live.

| Lớp / kiểm tra | Kỳ vọng khi phát hành |
| --- | --- |
| Access/SSO/MFA/Device Posture | Chính sách đã hoạt động vẫn giữ nguyên; thiết bị không đạt bị chặn trước backend |
| Worker | Cùng PUBLIC_ORIGIN/VERCEL_ORIGIN/secret được xác nhận; không deploy Worker mới trong release này |
| Backend JWT | Issuer/audience/signature/expiration được kiểm tra; raw claims/token không lưu log |
| Proxy/origin | APP_ORIGIN là upstream chính xác; WORKER_ORIGIN khác và secret khớp; không tin forwarded header tùy ý |
| Session binding | Access identity khớp session; missing/revoked session không trở thành người dùng đã xác minh |
| RBAC | Admin dùng activity.view/role.manage theo capability map; Employee/Guest bị từ chối ở backend |
| CSRF | Export/reconcile/status PUT có kiểm tra CSRF; không bỏ middleware để smoke thành công |
| API aliases | `/api/security-monitoring/*` và `/workspace/api/security-monitoring/*` cùng policy, method lạ bị từ chối |
| Log boundaries | Request bị Cloudflare chặn có thể không đến LUMINA; không tạo DEVICE_TRUST_FAILED từ mọi403 |

Nguồn: [zeroTrustPolicy.ts](../../backend/src/config/zeroTrustPolicy.ts), [zeroTrustGate.ts](../../backend/src/middleware/zeroTrustGate.ts), [security.ts](../../backend/src/middleware/security.ts), [securityMonitoringController.ts](../../backend/src/controllers/securityMonitoringController.ts).

Không bổ sung Logpush/API Cloudflare hoặc Vercel CDN ingestion trong đợt phát hành này. LUMINA Request ID không được mặc định là Cloudflare Ray ID hay ID của Access logs. Nếu đối chiếu thủ công, ghi thời gian UTC, deployment ID và các ID riêng có sẵn; không tuyên bố đã có correlation xuyên nền tảng tự động.

## 7. Smoke tests

Chạy đầy đủ ma trận trên staging bằng account/fixture TEST ONLY thuộc staging được phép. Production chỉ dùng lượt kiểm tra nhỏ được duyệt và thao tác tự nhiên; không brute-force login, tự nâng role, tạo alert giả hoặc load test để đạt threshold.

| ID | Thời điểm / kiểm tra | Kỳ vọng |
| --- | --- | --- |
| SM01 | V4: storefront, login/logout, Employee inventory/orders, Admin users/roles/reports | Hành vi cũ giữ nguyên, không tăng lỗi bất thường |
| SM02 | V4: Admin gọi Monitoring khi module=false |503 MONITORING_DISABLED; menu ẩn, nghiệp vụ vẫn chạy |
| SM03 | V5: bootstrap qua browser path đúng, rồi Admin GET overview/events/alerts/rules | JSON đúng contract; dữ liệu thật/legacy/empty state đúng, capture DISABLED |
| SM04 | V5/V6: Employee/Guest deep link/API với session/Access hợp lệ cho tình huống | Backend403; không chỉ ẩn menu |
| SM05 | Staging: missing/invalid/expired Access JWT và valid JWT thiếu LUMINA session | Bị chặn; HTTP/reason theo gate; không đọc body/chạy controller để vượt gate |
| SM06 | Staging: identity mismatch, revoked/non-Active session | Bị chặn; không gán EXPIRED khi chỉ biết session unavailable |
| SM07 | V6: một denied request được phép thử, ghi Request ID rồi xem event | Nếu persisted: đúng actor/route/status/reason, không raw JWT/cookie/body/IP mới |
| SM08 | V5/V6: Activity Logs và feed của login/logout tự nhiên | Canonical nguồn Activity, không có bản sao auth/admin vô ý |
| SM09 | Admin export phạm vi nhỏ, filter/date/cursor/event detail | Đúng bộ lọc/contract, CSV allowlist; query lỗi không hiển thị số0 |
| SM10 | Staging: alert transition/version conflict/idempotency/CSRF | Status và history atomic; retry không ghi trùng;403/409 đúng |
| SM11 | Production: alert thật nếu có cần xử lý | Chỉ thao tác được duyệt, giữ history; không tạo dummy alert để thử |
| SM12 | Staging: res.finish/waitUntil/pool failure, concurrent native DB | Response không phụ thuộc flush; không lẫn actor hoặc leak connection; giới hạn best effort được ghi rõ |
| SM13 | Staging và V6 theo traffic tự nhiên: latency/errors/configuration | Trong budget đã chốt; collectionStatus=ENABLED, BACKEND_ONLY/BEST_EFFORT/NOT_GUARANTEED |
| SM14 | Staging: build rollback trên schema005 | Nghiệp vụ/Activity/Access cũ vẫn hoạt động, không cần down migration |

Không có sự kiện hoặc alert là trạng thái có thể hợp lệ; không tự đánh PASS collection khi chỉ thấy số0. Kiểm tra HTTP content-type/body để phân biệt Access login HTML, platform403 hoặc lỗi backend. Không dùng raw Cookie/JWT trong ảnh hoặc báo cáo smoke.

Kết quả mỗi mục dùng PASS/FAIL/PENDING/NOT TESTED/BLOCKED, kèm deployment ID, release SHA, thời điểm, vai trò test và Request ID khi có. Chỉ nâng trạng thái sau khi thực sự chạy.

## 8. Rollback strategy

Chuẩn bị trước phát hành: một deployment đã hoạt động tốt, cấu hình/secret references còn hợp lệ, quyền rollback của operator, backup/restore đã xác nhận và kết quả SM14. Không xóa deployment rollback hoặc đổi secret cùng đợt tính năng.

| Sự cố | Hành động tương lai cần được phép | Xác minh sau hồi phục |
| --- | --- | --- |
| Chỉ capture/detector gây lỗi hoặc tăng latency | Rollout capture=false, giữ module để xem lịch sử nếu an toàn | Deployment mới thực sự phục vụ traffic; response/latency trở lại baseline |
| Module Monitoring lỗi rộng | Rollout cả module=false/capture=false hoặc dùng build trước đã xác minh | Menu/API off, nghiệp vụ và Access bình thường |
| Auth/RBAC/session sai, secret xuất hiện trong log hoặc access bypass | Dừng phát hành và dùng rollback deployment đã được duyệt; xử lý incident theo quy trình | Không còn bypass/leak; giữ chứng cứ, không hạ bảo vệ |
| Migration đã commit nhưng app/grants chưa đạt | Giữ flags off; ưu tiên build cũ tương thích, kiểm tra quyền đúng đích | Ledger/schema giữ nguyên, dữ liệu cũ không mất |
| Dữ liệu Monitoring ghi sai | Tắt capture và điều tra, bảo toàn bản ghi | Không UPDATE/delete audit để che lỗi; hiệu chỉnh có bằng chứng riêng |

Sửa Project Settings sang false không tắt ngay code đang chạy; cần rollout/redeploy hoặc chuyển sang deployment tốt đã được xác nhận. Với Instant Rollback, deployment cũ có thể dùng bộ biến môi trường trước đó; phải kiểm tra DB target, TLS và secret references của build đích. Không khẳng định rollback code tự rollback environment, schema, grant hoặc dữ liệu. Tham khảo [Vercel Instant Rollback](https://vercel.com/docs/instant-rollback).

Nếu deployment cũ tham chiếu secret đã thu hồi hoặc sai DB, không chọn nó một cách máy móc; chuẩn bị bản build tương thích với cấu hình hiện hành theo quy trình được duyệt. Không tắt IAP để giải quyết mismatch sau rollback. Kiểm tra trạng thái auto-assign/promote của project sau rollback trước các lần phát hành tiếp theo.

Database rollback trong đợt này là **giữ schema005 cộng thêm** và quay về ứng dụng tương thích. Không down/drop bảng/view/cột, sửa ledger/checksum hoặc xóa events/history. Restore backup chỉ dành cho sự cố cần phục hồi dữ liệu, có quyết định riêng vì có thể mất dữ liệu nghiệp vụ phát sinh sau backup; không dùng restore như bước rollback app thường lệ.

Cloudflare Worker/Access không đổi trong kế hoạch nên không có bước rollback các thành phần đó. Nếu cần sửa production Worker/policy, phải lập thay đổi riêng và được yêu cầu rõ ràng trước.

## 9. Post-deployment monitoring

Các mốc dưới là **lịch theo dõi đề xuất sau một rollout được duyệt**, không phải lịch tự động đã tạo. Chỉ định một operator và một người có quyền quyết định rollback trước V4.

| Khoảng theo dõi | Việc thực hiện | Bằng chứng / hành động |
| --- | --- | --- |
| Trước V4 | Ghi baseline lỗi/latency, deploy ID, scope config và DB target | Không dùng benchmark WASM làm SLA Production |
|0–15 phút sau mỗi V4/V5/V6 | Xem runtime errors, auth/403/5xx, capture meta và request nghiệp vụ tự nhiên | Có bypass/leak hoặc regression tái hiện được thì dừng/rollback ngay |
|15–60 phút | Kiểm tra pool contention, timeout, denied event đã lưu, alerts/history và query latency | So với baseline cùng loại request/khối lượng; không đủ mẫu thì ghi PENDING |
| Ngày làm việc tiếp theo | Review event/alert bất thường, false positives và dung lượng tăng | Giữ nguyên rule v1 nếu chưa có thay đổi được duyệt; không tự auto-resolve |
| Sau chu kỳ sử dụng đại diện | Review khả năng thu thập và ngưỡng, quyết định có cần cải tiến độ bền | Đề xuất riêng nếu mất log không đáp ứng mục tiêu nghiên cứu |

Theo dõi diagnostic `BUFFER_FULL`, `FLUSH_FAILED`, `DETECTION_PARTIAL`, `AUDIT_CONTEXT_UNAVAILABLE`; kiểm tra collectionStatus=CONFIG_ERROR và API MONITORING_UNAVAILABLE/429. Diagnostic có sampling/giới hạn tần suất: số log console không chứng minh tổng số sự kiện đã mất. Không có bộ đếm global đầy đủ hay queue bền vững trong v1.

Kết quả đã có ở DB ảo: burst40 requests,20 denial facts, scheduler nhận5 và chỉ4 được lưu. Phải chấp nhận rõ giới hạn này trước khi bật capture thật; nếu yêu cầu không được mất log thì **NO-GO với thiết kế v1 hiện tại** và cần thiết kế độ bền riêng, không chỉ tăng pool hoặc gọi dữ liệu thiếu là đầy đủ.

`lastRecordedAt` chỉ là max thời điểm decision event đã ghi; không phải heartbeat/checkpoint cho toàn bộ Activity/Cloudflare. Không có event mới không chứng minh hệ thống an toàn hoặc capture còn sống. Reconcile chỉ xét dữ liệu đã persist; partial tiếp tục thủ công trong quota4 lần/15 phút, không chạy vòng lặp bypass429 và không tái tạo facts đã mất.

Chưa có polling/timer/SIEM/email alert/Cloudflare ingestion bổ sung. Có thể xem thủ công theo mốc phù hợp, không tạo lịch tự động hoặc gửi thông báo ra ngoài trong phiên này. Retention apply, cron hoặc Logpush phải là công việc riêng được duyệt.

## 10. Production verification checklist

Mọi ô dưới hiện **chưa được xác nhận**. Dùng checklist này lúc thực thi sau; mỗi ô cần evidence/reference và người xác minh, không tick từ kết quả PGlite.

### 10.1. Trước thao tác ghi hoặc deploy

- [ ] Chủ dự án yêu cầu rõ ràng thao tác/đích/phạm vi; có operator và người quyết định rollback.
- [ ] Release SHA/diff được review; thay đổi có trước đã xử lý rõ; không commit secret/artifact nhạy cảm.
- [ ] Production Branch/auto-deploy Git được xác minh; Preview không trỏ DB/secret Production.
- [ ] G2 staging native DB + topology IAP tương thích có bằng chứng; không bypass hostname/gate để đạt test.
- [ ] Vercel project/team/environment/deployment protection/Node/function settings được xác nhận.
- [ ] Supabase project/host/database/schema đúng; baseline/checksum/version/owner/runtime đã xác minh.
- [ ] Backup và restore test phù hợp; biết deployment rollback/config/secret references còn dùng được.
- [ ] Window migration/index lock được chốt từ đo staging; flags Production off.

### 10.2. Sau migration và trước bật capture

- [ ]005 có đúng checksum trong ledger; đủ bảng/view/FK/constraints/indexes; không đổi/mất dữ liệu nghiệp vụ.
- [ ] TLS/CA thực tế đạt; runtime là lumina_app, không owner/superuser/bypassrls.
- [ ] RLS và quyền hiệu lực đúng; events/history không UPDATE/DELETE/TRUNCATE, cột alert bất biến không UPDATE.
- [ ] anon/authenticated không đọc được bảng/view bảo mật; không mở schema client để sửa lỗi.
- [ ] Runtime config đúng scope, không owner URL/INIT_*/VITE_ secret; HMAC đúng và chưa in log.
- [ ] Worker/Access/SSO/MFA/Device Posture production không đổi, origin/issuer/AUD/secret khớp baseline.
- [ ] Deployment V4 flags off qua smoke nghiệp vụ cũ; đã ghi ID thực phục vụ traffic.
- [ ] V5 read-only Monitoring đạt: Admin200, Employee/Guest403, Activity không bị ảnh hưởng.
- [ ] Giới hạn best effort và thiếu external logs đã được người vận hành chấp nhận rõ ràng.

### 10.3. Sau bật capture và nghiệm thu

- [ ] V6 được duyệt và rollout hoàn tất; meta ENABLED/BACKEND_ONLY/NOT_GUARANTEED đúng.
- [ ] Một luồng tự nhiên/được phép có Request ID đã đối chiếu với dữ liệu lưu, không lộ secret.
- [ ] Không duplicate canonical auth/admin; denied requests có outcome/reason đúng khi được lưu.
- [ ] Status/history của alert thật hoặc bài staging đã xác minh atomic/version/idempotency/CSRF.
- [ ] Smoke routing/cache/JSON/Access/RBAC đạt; không dùng healthz local thay cho Vercel API.
- [ ] Lỗi/latency/pool/lifecycle và diagnostics được theo dõi đủ mốc; không lấy số0 giả hoặc thiếu mẫu làm PASS.
- [ ] Rollback đã có bằng chứng staging và đường thực hiện còn hợp lệ; lịch sử được giữ nguyên.
- [ ] Báo cáo Production có release SHA, deployment ID, schema/checksum, thời gian, kết quả từng mục và người ký nhận; không có token/password.

## 11. Bàn giao và trạng thái cuối Giai đoạn5

Đầu ra của giai đoạn này là kế hoạch có10 nội dung yêu cầu, sequence/gates và checklist; không phải một deployment thành công. Hướng dẫn lệnh owner/runtime chi tiết đã có trong file04 để tránh sao chép nhiều phiên bản SQL/secret handling.

Trong phiên lập kế hoạch: chỉ tạo file này và liên kết tài liệu. Không đổi source, schema/migration, dependencies, test evidence, file môi trường thật hoặc cấu hình deploy. Không commit/push/merge/deploy, không kết nối database thật, không đổi Cloudflare.

Việc tiếp theo cần yêu cầu riêng là chuẩn bị/xác minh môi trường staging và chốt release candidate. Chỉ sau khi các gate tương ứng đạt và có chỉ định cho từng thao tác mới chuyển sang Production. Giữ các mục cloud/DB thật trong báo cáo03 ở NOT TESTED cho đến khi có kết quả thực tế.
