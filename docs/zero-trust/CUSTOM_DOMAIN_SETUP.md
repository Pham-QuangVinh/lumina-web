# Tích hợp Cloudflare Access với Vercel

Ngày đối chiếu tài liệu: 23/10/2026. Các bước dưới đây cần người vận hành thực hiện trên tài khoản Cloudflare/Vercel thật; mã nguồn đã chuẩn bị các đường tương ứng.

## 1. Domain và TLS

Dùng một domain bạn quản lý, ví dụ `shop.example.com`, thêm nó vào Vercel project và hoàn tất xác minh domain/chứng chỉ. Tại Cloudflare DNS, dùng chính record Vercel yêu cầu và bật proxy cho hostname phục vụ ứng dụng. Không thể tạo Access policy cho một tên `*.vercel.app` thuộc zone bạn không sở hữu. Điều kiện zone/domain của Access được mô tả trong [hướng dẫn self-hosted](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/).

Khi origin có chứng chỉ hợp lệ cho domain, dùng SSL/TLS Full (strict) để xác minh chứng chỉ origin. [Cloudflare Full (strict)](https://developers.cloudflare.com/ssl/origin-configuration/ssl-modes/full-strict/). Không sửa Host sang hostname khác trong proxy vì backend yêu cầu origin chính thức.

## 2. Một ứng dụng Access cho khu vực nhân viên

Trong Cloudflare Zero Trust → Access controls → Applications, tạo ứng dụng self-hosted và thêm public hostname/path. Trong **cùng một ứng dụng**, cấu hình hai đích:

| Hostname | Path |
| --- | --- |
| `shop.example.com` | `/workspace` |
| `shop.example.com` | `/workspace/*` |

Hai đích cần dùng cùng Application Audience (AUD), vì backend nhận một AUD duy nhất. Wildcard `/workspace/*` không bao gồm `/workspace`; rule có path cụ thể hơn có thể thay đổi policy. Không tạo một app riêng cho API với AUD khác, hoặc rule Bypass ghi đè nhánh con. [Quy tắc path/wildcard của Cloudflare](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/app-paths/).

Thêm Allow policy cho danh tính nhân viên phù hợp, chọn IdP và yêu cầu MFA nếu đó là yêu cầu của tổ chức. Không dùng Allow Everyone. Đảm bảo email IdP khớp email tài khoản Admin/Employee Active trong LUMINA. Email OTP đơn lẻ không tự chứng minh đã có MFA. Cách tạo policy/IdP nằm trong [tài liệu self-hosted](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/).

Để storefront và `/api/*` ngoài ứng dụng Access này; Guest vẫn cần dùng sản phẩm, giỏ hàng, profile, checkout và thông báo. Browser của nhân viên sẽ tự gọi alias `/workspace/api/*`, được bảo vệ cùng `/workspace/*`. Backend vẫn kiểm tra IAP ở API quản lý canonical.

## 3. Biến môi trường trên Vercel

```dotenv
NODE_ENV=production
APP_ORIGIN=https://shop.example.com
ZERO_TRUST_ENABLED=true
CF_ACCESS_TEAM_DOMAIN=https://YOUR_TEAM.cloudflareaccess.com
CF_ACCESS_AUD=YOUR_APPLICATION_AUD
```

Lấy team domain và AUD thật từ ứng dụng Access; AUD nằm ở phần cài đặt ứng dụng theo [hướng dẫn xác minh JWT](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/). Không dùng client ID, policy ID, Storage key hoặc JWT mẫu thay cho AUD.

Giữ các biến database TLS/runtime role, Storage private và SMTP theo `.env.vercel.example`. `APP_ORIGIN` chỉ chứa scheme + hostname + port nếu cần, không có path, credential, query hoặc fragment. Production thiếu flag, flag false/giá trị sai, issuer không hợp lệ hay AUD rỗng đều lỗi lúc khởi động. `VERCEL_ENV=production` cũng bật kiểm tra production.

Redeploy sau khi đổi biến. Build chạy typecheck/Vite và không migrate/seed. Mã không đọc JWT từ localStorage hay nhận header danh tính do frontend tự gắn. Không cần Cloudflare API token trong runtime để xác minh chữ ký theo JWKS công khai.

Nếu môi trường Preview chạy `NODE_ENV=production`, các kiểm tra production cũng áp dụng. Một hostname preview khác `APP_ORIGIN` sẽ bị từ chối tại API; muốn kiểm chứng preview cần origin/domain và Access app phù hợp, không tắt gate để đi vòng qua cấu hình này.

## 4. Kiểm chứng sau deploy

| Tình huống | Kết quả cần quan sát |
| --- | --- |
| Ẩn danh mở `/`, `/api/store/products` | Xem được cửa hàng, không bị yêu cầu Access |
| Guest đăng nhập, thêm giỏ/đặt COD | Luồng tài khoản, CSRF và quyền sở hữu hoạt động |
| Mở `/workspace` và `/workspace/api/zero-trust/verify` khi chưa có Access | Cloudflare challenge/deny trước origin |
| Admin/Employee đã đăng nhập LUMINA, bấm “Tiếp tục qua Cloudflare” | Đăng nhập IdP; nếu email khớp, workspace tải dữ liệu |
| GET `/workspace/api/zero-trust/verify` sau cả hai bước đăng nhập | JSON `authenticated: true`, đúng role; không trả raw JWT/email |
| Access đúng nhưng thiếu session LUMINA | API verify trả 401 |
| Access email khác tài khoản LUMINA | 403 `IAP_IDENTITY_MISMATCH`; UI có đường đổi tài khoản Cloudflare |
| Access hết hạn, request ghi đang thực hiện | Không tự gửi lại; UI yêu cầu xác thực lại và người dùng quyết định thao tác tiếp |
| Employee có IAP hợp lệ gọi API dành riêng Admin | 403 do quyền ứng dụng |
| Thiếu/sai CSRF, truy cập đơn/ảnh/thông báo của người khác | Bị chặn theo kiểm tra ứng dụng |
| URL Vercel origin khác `APP_ORIGIN` truy cập API | 403 hoặc bị cơ chế bảo vệ deployment chặn trước đó |
| Gọi API quản lý qua `/api/...` hoặc rewrite selector trực tiếp | Thiếu JWT vẫn bị backend chặn |

Trên Windows có thể kiểm tra từ chối không cần credential:

```powershell
curl.exe -i https://shop.example.com/api/zero-trust/verify
curl.exe -i https://shop.example.com/api/inventory
```

Kỳ vọng 403 `IAP_REQUIRED` từ backend khi không gửi JWT; không dán session/JWT thật vào tài liệu hoặc lịch sử lệnh. Kiểm tra trường hợp thành công bằng trình duyệt đã đăng nhập và DevTools Network.

## 5. Đọc lỗi

| Mã / dấu hiệu | Cách xử lý |
| --- | --- |
| `IAP_REQUIRED` | Đi qua `/workspace`; xác nhận Access bảo vệ cả parent và wildcard |
| `IAP_TOKEN_INVALID` | Kiểm tra team issuer, cùng AUD, thời gian máy và ứng dụng Access đang xử lý URL |
| `IAP_IDENTITY_MISMATCH` | Đổi IdP account hoặc sửa email LUMINA theo quy trình được phép |
| `IAP_UNAVAILABLE` / 503 | Kiểm tra cấu hình, kết nối HTTPS đến JWKS và log request ID |
| `SESSION_EXPIRED` / 401 | Đăng nhập lại LUMINA; Access và session ứng dụng là hai phiên khác nhau |
| `CSRF_INVALID` / 403 | Tải lại bootstrap, không gửi lại thao tác ghi một cách tự động |
| HTML/redirect thay cho JSON trong API riêng | Access cần xác thực lại hoặc policy/path đang cấu hình sai |
| 403 RBAC không có mã IAP | Cần quyền ứng dụng; đăng nhập lại Cloudflare không cấp thêm quyền |

## 6. Local và bằng chứng

Development có thể dùng `ZERO_TRUST_ENABLED=false`; production không có tùy chọn này. `npm run test:zero-trust:unit` không dùng DB: sinh RSA, JWKS giả lập, request/session giả và jsdom. `npm run test:zero-trust` chạy thêm PGlite tạm. `npm run test:zero-trust:evidence` chạy bộ kiểm thử/build/hồi quy và ghi log, mã thoát, thời gian, SHA-256 source vào thư mục bằng chứng.

Các test cục bộ không xác nhận DNS, TLS thật, policy MFA/IdP hay khả năng Cloudflare chuyển header đến Vercel. Chỉ đánh dấu hoàn thành tích hợp trên môi trường thật sau khi bảng kiểm chứng ở mục 4 đã được thực hiện và có bằng chứng được phép lưu.
