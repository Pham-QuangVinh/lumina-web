# Báo cáo rà soát và khắc phục OWASP Top 10:2025

Ngày thực hiện: **17/10/2026**. Phạm vi: mã nguồn backend, frontend, API adapter Vercel, migration, dependency và CI của repository này. Đối chiếu [danh sách chính thức OWASP Top 10:2025](https://top10.owasp.org/2025/0x00_2025-Introduction/).

Đã sửa mã nguồn và kiểm thử trên PostgreSQL WASM/PGlite tạm, tách khỏi `.env` và database cloud. Kết quả này là rà soát mã nguồn và kiểm thử hồi quy, không phải kết luận đã pentest toàn bộ hệ thống đang triển khai. Phân biệt các lỗ hổng xác nhận trong mã, biện pháp gia cố và cấu hình vận hành chưa kiểm chứng ở các bảng dưới đây.

## 1. Những vấn đề đã sửa

Mức độ dưới đây là đánh giá định tính trong phạm vi ứng dụng, không phải điểm CVSS.

| Mã / nhóm | Vấn đề trước khi sửa và tác động | Khắc phục / vị trí |
|---|---|---|
| F01 — A07, A06 — Cao | Controller bỏ đoạn rỗng trong URL và bỏ qua hậu tố của auth, trong khi rate limiter chỉ khớp URL chính xác. Ví dụ `/api/auth//login`, `/api//auth/login`, `/api/auth/login/` và `/api/auth/login/extra` có thể vào login mà không tăng bộ đếm IP. Cơ chế khóa theo tài khoản vẫn còn nhưng không bảo vệ việc thử nhiều tài khoản khác nhau. | Thêm một bộ kiểm tra route chuẩn dùng chung, từ chối alias trước transaction. `backend/src/config/apiPath.ts`, `backend/src/models/database.ts`, `backend/src/controllers/apiController.ts`. Test alias trả 404; request login chuẩn thứ 16 cùng IP trả 429. |
| F02 — A01 — Trung bình | `/api/media/:key` chỉ kiểm tra có session. Một tài khoản biết URL ảnh có thể đọc ảnh upload/avatar của tài khoản khác, không cần quyền đối với bản ghi chứa ảnh. Tên ngẫu nhiên 256 bit làm việc đoán URL khó nhưng không thay thế kiểm tra quyền khi URL bị lộ. | Thêm bảng chủ sở hữu `uploaded_media` qua migration 003; owner được preview; kiểm tra ảnh theo quyền product/employee/user hoặc avatar chính mình. Kiểm tra quyền cả khi gán ảnh vào profile/catalog để ngăn nhận ảnh người khác làm avatar rồi đọc qua profile. `backend/src/models/mediaModel.ts`, `backend/src/services/mediaService.ts`, controller và `catalogService.ts`. |
| F03 — A01 — Trung bình | Employee không có `report.view` vẫn nhận doanh thu, dữ liệu theo tháng, sản phẩm bán chạy và số nhân viên từ dashboard; quyền của các API riêng chặt hơn đường truy cập này. | Dashboard trả chế độ giới hạn nếu không có `report.view`, dùng được nhánh UI giới hạn sẵn có. Thống nhất kiểm tra quyền order trong search bằng helper `hasPermission`. `backend/src/services/businessService.ts`, `backend/src/middleware/security.ts`, `backend/src/controllers/apiController.ts`. |
| F04 — A07 — Cao nếu token cũ bị lộ | Token reset chưa hết hạn vẫn sử dụng được sau khi người dùng đổi mật khẩu hoặc Admin sửa/reset/khóa tài khoản. Token cũ bị lộ có thể lấy lại quyền truy cập sau khi mật khẩu đã thay. Yêu cầu forgot mới cũng không hủy token trước. | Vô hiệu hóa token reset còn lại khi đổi mật khẩu, Admin chỉnh sửa/vô hiệu hóa user và khi phát hành token mới. Giữ cơ chế token một lần, hạn 15 phút, hash token trong DB và thu hồi session sau reset. `backend/src/services/authService.ts`, `backend/src/services/catalogService.ts`, dùng truy vấn `authQuery12` hiện có. |
| F05 — A02 — Trung bình khi bật proxy trust | HTTP server tin `x-forwarded-for` nếu `TRUST_PROXY=true`, nhưng không xác minh peer thuộc proxy tin cậy. Nếu truy cập trực tiếp được server, có thể giả IP để né giới hạn. | HTTP server lấy IP từ socket; cấu hình production từ chối `TRUST_PROXY=true` không được xác minh. Adapter Vercel tiếp tục dùng helper IP của nền tảng. `backend/src/server.ts`, `backend/src/config/runtime.ts`. |
| F06 — A04 — Gia cố đường truyền | SMTP dùng STARTTLS cơ hội: khi `secure=false`, cấu hình trước không bắt buộc nâng cấp TLS. Nếu server/đường truyền không cung cấp STARTTLS, email reset có thể đi qua kết nối không mã hóa. | `requireTLS: config.production`, thêm connection/greeting/socket timeout. SMTP production không đáp ứng TLS sẽ thất bại thay vì gửi reset token qua kết nối không mã hóa. `backend/src/services/mailService.ts`. Chưa kiểm chứng máy chủ SMTP live. |
| F07 — A10, A08 — Gia cố rollback | Mọi response lỗi ở đường dẫn kết thúc bằng `/auth/login` trước đây đều được miễn rollback, kể cả 500. Có thể giữ thay đổi dở dang nếu một bước JavaScript lỗi sau khi đã ghi thành công. | Chỉ cho phép giữ transaction của route login chuẩn ở các trạng thái 401/403/429 dự kiến; lỗi 500 phải rollback. Test chèn dữ liệu trong request login rồi trả 500 xác nhận dữ liệu không tồn tại. `backend/src/models/database.ts`. |
| F08 — A10 — Thấp | Body `null` khi mutate entity hoặc multipart hỏng có thể thành 500 thay vì lỗi đầu vào phù hợp. `old_password` chưa giới hạn chiều dài. | Validate object trước truy cập thuộc tính; multipart không parse được trả 400; mật khẩu cũ tối đa 128 ký tự. `backend/src/services/catalogService.ts`, `backend/src/controllers/apiController.ts`, `backend/src/services/authService.ts`. |
| F09 — A09, A02 — Gia cố ghi nhận và response | Các nhánh trả sớm của dispatcher như cross-site, method/content-type/body sai không đi qua phần log reject chung; header bảo mật khác nhau giữa các nhánh. Upload chưa có audit riêng. | Hoàn thiện header và log reject tại một hàm chung: request ID, method, status, resource/action hợp lệ; không ghi body/query/cookie/token. API có CSP hạn chế, no-store, no-referrer và HSTS production. Ghi `UPLOAD_IMAGE` cùng owner. `backend/src/app.ts`, `backend/src/services/mediaService.ts`, `backend/src/server.ts`. Chưa kết nối hệ thống cảnh báo bên ngoài. |
| F10 — A03 — Gia cố chuỗi cung ứng | CI dùng tag major có thể thay đổi; audit CI bỏ qua dependency build/dev. `node_modules` local thực tế lệch lockfile, nên kết quả kiểm thử ban đầu chưa đại diện dependency triển khai. | Pin checkout/setup-node bằng full SHA được xác minh qua `git ls-remote` từ repository chính thức; audit cả dev; chạy `npm ci`, xác nhận `npm ls --depth=0` hợp lệ rồi kiểm thử lại. `.github/workflows/ci.yml`. Không cần đổi phiên bản dependency trong package/lockfile. |

Gia cố thêm ở `backend/src/models/database.ts`: giới hạn POST change-password **15/IP/15 phút**, upload **30/IP/15 phút**, ngoài login 15 và register/forgot/reset 8 đã có. Rate limit ghi vào database qua transaction riêng; input sai cũng tiêu thụ lượt. Các giới hạn này không thay thế chống DDoS ở hosting.

## 2. Đối chiếu đủ 10 nhóm

| Nhóm OWASP 2025 | Kết quả rà soát và biện pháp | Bằng chứng / giới hạn |
|---|---|---|
| A01 Broken Access Control | Sửa F02/F03; kiểm tra quyền backend, ownership đơn/notification, profile lấy user từ session, projection public/Guest. | Test security đọc/gán ảnh khác owner bị 404; dashboard Employee không trả doanh thu; integration/checkout kiểm tra Admin/Employee/Guest và đơn cá nhân. |
| A02 Security Misconfiguration | Sửa F05/F09; production bắt HTTPS origin, TLS DB có kiểm chứng certificate, cấm demo, key upload allowlist, private storage. | Kiểm tra response header qua dispatcher; production suite kiểm tra cookie. Chưa xác minh lại cấu hình Vercel, Supabase Storage, reverse proxy và secrets trên hosting. |
| A03 Software Supply Chain Failures | F10; lockfile, npm ci, Dependabot, CI audit đầy đủ và action SHA. | `npm audit --json`: 0 advisory tại lần chạy này; `npm ci`: thành công, 0 vulnerabilities; `npm ls --depth=0`: không còn dependency invalid. Đây không phải bảo đảm không có lỗ hổng chưa công bố. |
| A04 Cryptographic Failures | F06; PBKDF2-HMAC-SHA256 600.000 vòng, salt/token ngẫu nhiên, session/reset token hash SHA-256, cookie HttpOnly/Secure/SameSite. | Production suite kiểm tra Secure cookie; integration kiểm tra reset/login. SMTP TLS live và TLS database live không được suy ra từ PGlite. |
| A05 Injection | Chưa xác nhận thêm SQL injection/XSS có thể khai thác qua các đường đã rà soát. Giữ bound parameters, identifier allowlist, Zod, React escape, bảo vệ CSV và ảnh decode/re-encode. | Test mới: login với `' OR 1=1 --` trả 401; chuỗi SQL/HTML trong tên category được lưu nguyên dạng, bảng users vẫn tồn tại. Integration từ chối HTML giả PNG. Test này không phải kiểm tra XSS bằng browser đầy đủ. |
| A06 Insecure Design | Sửa bypass rate limit; giới hạn upload/change-password; giữ quote server, idempotency, trạng thái đơn, transaction/constraint/revision. | 74 lượt checkout/public API và integration kiểm tra tồn kho, retry, ownership, rollback. Chưa load test hoặc triển khai WAF/rate limit cho mọi API công khai. |
| A07 Authentication Failures | Sửa F01/F04; giữ hash password, account lock, session expiry/thu hồi, token reset một lần. | Test alias, login IP limit, reset cũ sau change-password/Admin edit/forgot mới; integration kiểm tra logout, reset và khóa tài khoản. Chưa có MFA/SSO. |
| A08 Software or Data Integrity Failures | Ownership media trong DB, xác minh trước gán ảnh; validation đầu vào, checksum migration, giá/tổng tiền từ DB, fail rollback. | Test security kiểm tra gán ảnh trái quyền; integration/checkout kiểm tra giả total/buyer, file hỏng; không sửa migration 001/002 đã áp dụng. |
| A09 Security Logging & Alerting Failures | Sửa F09; audit login/CRUD/order/role/upload; log reject có request ID, không ghi secrets. | Test có `UPLOAD_IMAGE`; kiểm tra response header trên các request bảo mật. Cần cấu hình lưu giữ log, ngưỡng cảnh báo và kênh nhận cảnh báo tại môi trường vận hành. |
| A10 Mishandling of Exceptional Conditions | Sửa F07/F08; giữ body 3 MiB, file 2 MiB, pixel limit, JSON/content-type errors, generic DB errors, rollback. | Test multipart hỏng 400, null entity 422, login 500 rollback; integration kiểm tra JSON/body/MIME/constraint. Chưa kiểm thử đầy đủ lỗi mạng và storage live. |

## 3. Kiểm thử đã thực hiện

- `npm ci`: cài lại đúng lockfile; dev server được khởi động lại tại backend port 3000 và Vite port 5173.
- `npm ls --depth=0`: thành công, không còn dependency invalid.
- `npm audit --json`: 0 lỗ hổng đã biết ở cả dependency production và development tại thời điểm chạy.
- `npm run test:embedded`: build/typecheck và các suite integration **183**, checkout/public API **74**, production **9**, DB role **7** đạt. Suite security đã được thêm vào harness.
- `npm run test:security`: **58 lượt** đạt sau bổ sung SQL injection và tách model media. Tổng các suite backend hiện tại: **331 lượt** (183 + 74 + 58 + 9 + 7), ngoài các assertion nội bộ.
- Test được thêm tại `tests/security.ts`; `package.json` có lệnh `test:security`; `tests/embedded.ts` chạy suite này trong CI qua `test:embedded`.
- `npm run test:shopping`, `npm run test:storefront`, `npm run test:navigation`: đạt; `npm run test:request-url`: 55 kiểm tra đạt. UI tests dùng JSDOM/mock API, không thay thế tương tác browser với cloud thật.

Build vẫn có cảnh báo bundle frontend lớn hơn 500 kB; đây là cảnh báo hiệu năng, không phải bằng chứng về một lỗ hổng OWASP đã khai thác được.

## 4. Áp dụng khi triển khai

**Bản vá media cần migration `003_media_ownership.sql` trước khi phục vụ traffic bằng phiên bản mới.** Lần rà soát này không chạy migration lên Supabase/database dùng chung và không deploy Vercel.

1. Dùng connection quản trị migration của đúng database, chạy `npm run db:migrate` theo quy trình triển khai hiện có. Runtime role thường không có quyền tạo bảng. Không đưa mật khẩu quản trị vào báo cáo hay frontend.
2. Migration 003 giữ dữ liệu hiện có, tạo bảng media ownership, bật RLS, thu hồi quyền PUBLIC; nếu `lumina_app` đã tồn tại thì cấp SELECT/INSERT và policy server_only cho bảng mới. Với cài đặt mới, chạy quy trình `npm run db:role` sau migration/khởi tạo như tài liệu dự án.
3. Triển khai backend/API mới. File cũ đã được tham chiếu bởi product/avatar được kiểm tra qua bản ghi đó; không suy đoán owner cho file cũ chưa gắn bản ghi. Các file cũ chưa gắn sẽ không đọc được bởi tài khoản thường; cần upload lại khi cần.
4. Thử trên staging: A upload/preview được; B biết URL vẫn nhận 404, không gán được vào profile; product Active hiển thị ảnh public; product Draft không lộ cho Guest. Kiểm tra private bucket và quyền anon/authenticated trực tiếp ở Supabase.
5. Nếu dùng container sau reverse proxy, cấu hình hiện tại dùng IP peer và production từ chối `TRUST_PROXY=true`. Cần thiết kế allowlist proxy peer rõ ràng trước khi hỗ trợ forwarded IP; không bật lại tin cậy header tùy ý. Trên Vercel giữ adapter IP nền tảng.
6. Kiểm tra SMTP production có TLS, log chứa request ID, cảnh báo khi nhiều 401/403/429/5xx; xác minh HSTS/CSP/cookie trên domain thật. Cấu hình retention/backup/rotation secrets thuộc môi trường vận hành.

Ảnh được ghi vào storage ngoài transaction PostgreSQL; nếu bước ghi DB thất bại có thể còn file mồ côi. File mới đó không tự công khai và không có quyền owner trong DB; cần chính sách dọn file mồ côi/quota ở môi trường vận hành.

## 5. Điểm cần trình bày khi bảo vệ

“Em đối chiếu theo OWASP Top 10:2025. Em đã tìm và sửa lỗi né rate limit bằng alias URL, thiếu quyền sở hữu ảnh, lộ dữ liệu dashboard vượt quyền và token reset chưa bị thu hồi sau đổi mật khẩu. Em cũng gia cố TLS email, rollback, input, log/header và CI. Các bản vá có kiểm thử trên database tạm; cấu hình cloud và migration mới phải được xác nhận khi triển khai. Em không kết luận ứng dụng an toàn tuyệt đối hoặc đạt chứng nhận OWASP chỉ từ các test này.”

Nếu hội đồng dùng OWASP 2021: Injection là A03:2021 tương ứng A05:2025; SSRF là nhóm riêng A10:2021 và được gộp vào A01:2025. Trong các luồng đã rà soát, không thấy URL do người dùng cung cấp được dùng làm đích fetch ở backend; các đích Supabase/SMTP đến từ cấu hình máy chủ. Không tuyên bố đã sửa SSRF khi chưa xác nhận có đường khai thác.
