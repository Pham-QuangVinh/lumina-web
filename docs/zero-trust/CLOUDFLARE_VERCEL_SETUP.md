# Tích hợp không cần domain: Worker lumina-zt-demo → Vercel

Ngày cập nhật: 23/10/2026, Asia/Saigon. Phương án đang dùng là Worker `workers.dev` đã có, không yêu cầu mua domain. Mã nguồn và kiểm thử được chuẩn bị trong workspace; chưa đăng nhập tài khoản Cloudflare/Vercel để triển khai thay người vận hành.

| Thành phần | Địa chỉ |
| --- | --- |
| Worker / origin trình duyệt nội bộ | `https://lumina-zt-demo.phamquangvinh26122005.workers.dev` |
| Vercel upstream | `https://lumina-web-wine.vercel.app` |
| Workspace nhân viên | `https://lumina-zt-demo.phamquangvinh26122005.workers.dev/workspace` |

Cloudflare hỗ trợ bảo vệ URL Worker `workers.dev` bằng Access; xem [workers.dev và Access](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/).

## 1. Các file đã chuẩn bị

- `cloudflare/lumina-zt-demo/worker.mjs`: ES-module Worker, có thể deploy bằng Wrangler hoặc dán vào editor của Worker hiện có.
- `cloudflare/lumina-zt-demo/wrangler.jsonc`: tên Worker hiện có, upstream/public origin đúng theo hai URL trên; giữ các biến dashboard chưa được khai báo lại.
- `backend/src/config/workerProxy.ts`: chỉ chấp nhận origin Worker khi shared secret khớp; không tin `X-Forwarded-Host` hoặc `Origin` đơn thuần.
- `scripts/setup-worker-proxy.mjs`: tạo khóa ngẫu nhiên một lần, giữ lại khóa khi chạy lại, không sửa `.env` và không in khóa ra terminal.

Đã chạy `npm run worker:setup`, tạo hai file **được Git bỏ qua**:

| File local | Mục đích |
| --- | --- |
| `cloudflare/lumina-zt-demo/.dev.vars` | Secret để upload vào Worker |
| `.env.worker-vercel.local` | Các giá trị cần nhập vào Vercel Production, cùng secret và issuer/AUD từ `.env` local |

Không commit hai file này hoặc dán secret vào chat/tài liệu. Chạy lại `npm run worker:setup` không xoay khóa hiện có. Nếu sau này xoay khóa, cập nhật đồng thời Worker và Vercel.

## 2. Cập nhật Vercel trước

Tại project `lumina-web-wine`, Settings → Environment Variables → Production, nhập các giá trị từ `.env.worker-vercel.local`:

```dotenv
NODE_ENV=production
APP_ORIGIN=https://lumina-web-wine.vercel.app
ZERO_TRUST_ENABLED=true
CF_ACCESS_TEAM_DOMAIN=https://lumina-zt-lab.cloudflareaccess.com
CF_ACCESS_AUD=THE_ACTUAL_ACCESS_APPLICATION_AUD
WORKER_ORIGIN=https://lumina-zt-demo.phamquangvinh26122005.workers.dev
WORKER_PROXY_SECRET=THE_SAME_RANDOM_SECRET_AS_THE_WORKER
```

Các giá trị placeholder ở trên chỉ minh họa; dùng AUD/secret thật trong file local đã tạo và xác nhận AUD thuộc ứng dụng Access bảo vệ Worker hiện có. Giữ các biến DB/Storage/SMTP hiện có. `APP_ORIGIN` là Vercel upstream, **không đổi thành Worker URL**; `WORKER_ORIGIN` khai báo riêng origin trình duyệt được phép qua proxy.

Deploy mã backend/frontend mới lên Vercel và redeploy sau khi đổi biến. Backend sẽ kiểm tra transport URL vẫn là `APP_ORIGIN`; chỉ sau khi shared secret và proxy origin khớp mới xây URL nghiệp vụ theo Worker origin. Nhờ đó CSRF được so với origin trình duyệt thật mà không mở quyền cho header giả.

## 3. Bảo vệ Worker hiện có bằng Access

Ở Workers & Pages → `lumina-zt-demo`, kiểm tra Access đang bảo vệ production `workers.dev` URL. Với phương án demo này, bảo vệ **toàn bộ hostname Worker**, bao gồm `/workspace`, `/workspace/api/*`, `/api/*` và assets mà trang tải. Vercel storefront vẫn là nơi khách mua truy cập công khai.

Giữ Allow policy cho email/IdP nhân viên, yêu cầu MFA nếu cần. Email Access phải khớp email tài khoản LUMINA Active. Lấy đúng Application AUD của ứng dụng bảo vệ Worker đưa vào `CF_ACCESS_AUD` trên Vercel. Không dùng ứng dụng Access khác AUD cho một nhánh con. [Cloudflare Access cho Workers](https://developers.cloudflare.com/workers/configuration/cloudflare-access/), [xác minh JWT ở origin](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/).

Worker chỉ yêu cầu có Access assertion để chuyển tiếp; backend vẫn xác minh chữ ký và claim JWT thật trước dữ liệu nội bộ. Shared secret chứng minh request qua proxy đã cấu hình, không cấp quyền thay JWT/session/RBAC/CSRF.

## 4. Deploy vào lumina-zt-demo

Từ thư mục gốc dự án, sau khi backend Vercel đã được cập nhật:

```powershell
npx wrangler login
npm run worker:deploy
```

Lệnh deploy tương đương:

```powershell
npx wrangler deploy --config cloudflare/lumina-zt-demo/wrangler.jsonc --secrets-file cloudflare/lumina-zt-demo/.dev.vars
```

Lệnh này cập nhật **Worker hiện có `lumina-zt-demo`**. Cấu hình `keep_vars=true` giữ biến dashboard khác; `--secrets-file` nạp secret local khi deploy và không đưa nó vào `vars` công khai. [Hướng dẫn secret của Cloudflare](https://developers.cloudflare.com/workers/configuration/secrets/).

Nếu dùng dashboard: mở Edit code của `lumina-zt-demo`, dán toàn bộ `worker.mjs`; đặt hai biến `VERCEL_ORIGIN`, `PUBLIC_ORIGIN` theo `wrangler.jsonc`, và thêm `WORKER_PROXY_SECRET` dưới loại Secret bằng đúng giá trị local. Sau đó Deploy. Không tạo Worker thứ hai và không xóa ứng dụng/policy Access hiện có.

## 5. Vì sao proxy cả API và assets

Trình duyệt mở `/workspace` trên Worker; frontend tải `/assets/*`, đăng nhập qua `/api/auth/login`, đọc `/api/bootstrap`, rồi gọi `/workspace/api/*`. Worker phải proxy các đường này cùng hostname để không vướng CORS và giữ phiên.

Cookie đăng nhập Vercel không tự xuất hiện trên `workers.dev`. Vì vậy hãy **đăng nhập LUMINA lại trên trang Worker** sau khi qua Access. Cookie do backend trả sẽ được gắn ở hostname Worker, giữ Secure/HttpOnly/SameSite. Worker chỉ chuyển cookie `lumina_session` đến Vercel; cookie Access ở lại Cloudflare. Logout LUMINA và logout Access là hai thao tác riêng.

Worker giữ JWT, Origin, CSRF, query, multipart/binary body và status/security headers; không tự theo redirect upstream. Redirect cùng upstream được đổi về Worker origin; redirect ra hostname khác trả 502. Origin trình duyệt sai bị chặn, không được sửa thành origin hợp lệ. Mục tiêu proxy chỉ lấy từ cấu hình, không từ `?url=...` hay Host do client chọn.

## 6. Kiểm chứng sau deploy

1. Mở [workspace Worker](https://lumina-zt-demo.phamquangvinh26122005.workers.dev/workspace) trong cửa sổ riêng tư: Access phải yêu cầu đăng nhập trước khi vào ứng dụng.
2. Đăng nhập LUMINA bằng Admin/Employee có email trùng Access. Frontend chỉ tải workspace sau khi `/workspace/api/zero-trust/verify` trả `authenticated: true`.
3. Trong Network, xác nhận assets/API/ảnh nội bộ gọi cùng Worker hostname; không chuyển trình duyệt sang Vercel cho request nội bộ.
4. Thử cập nhật profile hoặc thao tác ghi được phép: CSRF không lỗi chỉ vì qua proxy. Thiếu/sai CSRF vẫn trả 403; sửa session/email/JWT sai vẫn bị từ chối.
5. Logout LUMINA rồi đăng nhập lại; cookie ứng dụng không có `Domain=vercel.app`, không lộ cookie Access trong request tới upstream.
6. Gọi thẳng `https://lumina-web-wine.vercel.app/api/inventory` không JWT: backend vẫn trả 403. Gửi header proxy giả không có đúng secret cũng bị chặn trước transaction.
7. Truy cập Vercel storefront bằng Guest: luồng khách mua vẫn hoạt động trên Vercel.

## 7. Lỗi thường gặp

| Dấu hiệu | Kiểm tra |
| --- | --- |
| Worker 503 “chưa được cấu hình” | Hai origin và Secret trong Worker; `.dev.vars` local không tự upload nếu không deploy kèm secret |
| Backend `PROXY_FORBIDDEN` | Secret phải giống ở hai nền tảng; WORKER_ORIGIN phải đúng hostname trên |
| Trang Worker có Access nhưng vẫn thấy login LUMINA | Bình thường: cookie Vercel không chia sẻ với workers.dev; đăng nhập LUMINA tại Worker |
| `IAP_TOKEN_INVALID` | Issuer/AUD trên Vercel phải thuộc đúng ứng dụng Access của Worker |
| `IAP_IDENTITY_MISMATCH` | Email IdP và tài khoản LUMINA phải trùng |
| 502 redirect ra ngoài | Kiểm tra Vercel deployment protection/redirect; không mở proxy tự theo redirect mang cookie/JWT |
| CSRF 403 | Backend mới và WORKER_ORIGIN/secret đã deploy đồng bộ; không đổi Origin sang Vercel trong Worker |

## 8. Kiểm thử cục bộ

```powershell
npm run test:zero-trust:unit
npm run test:zero-trust:evidence
```

Có test Worker không dùng mạng/DB và test Worker → dispatcher → PGlite tạm cho đăng nhập/cookie, verify, CSRF, IP audit, JWT sai và proxy giả. Kết quả ở [thư mục bằng chứng](evidence/2026-10-23/README.md). Kiểm thử cục bộ không chứng minh Worker/Vercel thật đã được deploy; cần thực hiện mục 6 sau khi cấu hình hai tài khoản.

Phương án có custom domain vẫn được giữ tại [CUSTOM_DOMAIN_SETUP.md](CUSTOM_DOMAIN_SETUP.md).
