# Kiến trúc tích hợp Cloudflare Access

## Đường đi của request

```mermaid
flowchart LR
    G[Khách mua] --> P[Storefront và /api/*]
    E[Admin / Employee] --> C[Cloudflare Access: /workspace và /workspace/*]
    C --> F[Frontend /workspace]
    F --> A[/workspace/api/*: API và ảnh riêng]
    A --> C
    C --> V[Vercel api/index.ts]
    P --> V
    V --> N[Chuẩn hóa path và kiểm tra origin]
    N --> J[Policy và xác minh Access JWT]
    J --> S[SELECT session trước BEGIN]
    S --> T[requestTransaction: throttle và transaction]
    T --> R[Controller: kiểm tra lại IAP/session, RBAC, CSRF]
    R --> B[Service: sở hữu, audience, dữ liệu và trạng thái nghiệp vụ]
    B --> D[(PostgreSQL / Storage)]
```

Cloudflare quyết định chính sách trước khi gửi request có `Cf-Access-Jwt-Assertion` đến origin. Backend tự xác minh token theo [hướng dẫn Cloudflare](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/); chỉ nhận tên header không đủ làm bằng chứng danh tính.

Vercel rewrite giữ dấu hiệu đường workspace bằng `path=workspace/api/...`; adapter từ chối selector trùng lặp và giữ nguyên query của search/reports. Dispatch chuyển `/workspace/api/...` thành `/api/...` cho routing, throttle và service dùng một grammar duy nhất. Với đường workspace, mọi route hợp lệ đều yêu cầu IAP và session nội bộ, kể cả profile/bootstrap. Các đường `/api/...` vẫn chịu policy theo tài nguyên/phương thức/vai trò. [Cơ chế rewrite của Vercel](https://vercel.com/docs/routing/rewrites).

## Tách hai loại phiên

- **Cloudflare Access:** cookie do Cloudflare quản lý. Proxy đính kèm JWT; JavaScript không đọc/lưu JWT và không tự tạo header danh tính.
- **LUMINA:** cookie HttpOnly chứa session token ngẫu nhiên, hash SHA-256 lưu trong DB; user phải Active, session chưa hết hạn và có đúng một role.
- **Liên kết:** Employee/Admin cần JWT có email trùng email session, không phân biệt hoa/thường. `iss`, `aud`, `sub` lấy từ token đã kiểm tra chữ ký. Chưa có bảng liên kết bền vững `(issuer, subject)`.
- **CSRF:** giữ kiểm tra Origin và `X-CSRF-Token` trên thao tác ghi; có JWT không được bỏ qua CSRF. Đăng xuất LUMINA hủy session ứng dụng; đổi tài khoản Cloudflare là thao tác riêng.

JWT được kiểm tra RS256, chữ ký/JWKS, issuer, audience, subject, exp, iat và nbf nếu có. Không chấp nhận iat ở tương lai quá 5 giây hoặc exp không sau iat. Timeout JWKS 5 giây, cache 10 phút, cooldown tải lại 30 giây, không theo HTTP redirect. JWKS lấy từ team domain cấu hình, không từ issuer/URL do client lựa chọn. Lỗi dịch vụ JWKS trả 503; token sai trả 403.

Preflight session là một SELECT có tham số với schema tường minh ngoài `BEGIN`. REQUIRED thiếu/sai JWT bị từ chối trước SELECT. Khi gate từ chối, callback nghiệp vụ, `requestTransaction`, throttle và đọc body trong dispatch không chạy. Controller đọc lại session và so ID/role/email trước nghiệp vụ để chặn thay đổi giữa preflight và transaction. Adapter Node local vẫn đọc/giới hạn HTTP body trước khi tạo Web Request.

## Luồng trình duyệt

1. Người dùng đăng nhập LUMINA qua storefront; bootstrap công khai chỉ cung cấp trạng thái user và flag `zeroTrust.enabled`.
2. Guest tiếp tục mua hàng. Admin/Employee thấy nút “Tiếp tục qua Cloudflare”, dẫn đến đường cố định cùng origin `/workspace`.
3. Cloudflare cho phép đăng nhập theo policy. Frontend gọi `GET /workspace/api/zero-trust/verify` với cookie LUMINA; endpoint xác minh cả IAP lẫn session và chỉ trả trạng thái/role.
4. Chỉ sau xác minh thành công mới dựng workspace và tải dữ liệu. Các API riêng và `<img>` nội bộ dùng `/workspace/api/*`; URL ảnh được đổi lại về canonical khi gửi form để giữ validation/quyền sở hữu hiện có.
5. Access hết hạn, HTML đăng nhập, redirect hoặc mã lỗi IAP: ẩn dữ liệu workspace và hiển thị cách xác thực lại. Lỗi RBAC/CSRF giữ là lỗi ứng dụng. API client không tự redirect theo URL từ server, không phát lại POST/PUT/DELETE và bỏ qua lỗi IAP của phiên frontend cũ.

Login/register/forgot/reset, bootstrap, logout và storefront vẫn gọi `/api/*` để đăng nhập/thoát được khi Access hết phiên. Hash navigation chỉ dùng bên trong SPA; cấu hình Access bảo vệ path `/workspace`, không dựa vào `#dashboard`.

## Phạm vi bảo vệ origin

### Phương án Worker không có custom domain

Worker `lumina-zt-demo` proxy `/workspace`, `/workspace/api/*`, `/api/*`, `/assets/*` và favicon đến Vercel origin cố định. Access bảo vệ toàn bộ Worker hostname; khách mua tiếp tục dùng storefront Vercel. Người dùng nội bộ đăng nhập LUMINA trên Worker để có cookie host-only tại hostname đó.

`APP_ORIGIN` giữ URL Vercel; `WORKER_ORIGIN` khai báo browser origin riêng. Worker và Vercel dùng cùng `WORKER_PROXY_SECRET` ngoài Git. Sau khi kiểm tra transport origin, backend xác minh secret và proxy origin, mới xây URL request theo Worker để giữ CSRF chính xác. Header proxy bị xóa trước controller; IP client chỉ được nhận từ proxy đã xác thực. JWT và session vẫn phải hợp lệ như trước. Header Origin/Forwarded giả không có secret không được đổi browser origin.

Worker không chuyển cookie Access đến Vercel, không nhận upstream tùy ý từ query/Host, không theo redirect mang credential ra ngoài và không cache dữ liệu phiên. Xem [hướng dẫn triển khai Worker hiện có](CLOUDFLARE_VERCEL_SETUP.md).

Production yêu cầu origin HTTPS chính xác và IAP bật. Vercel adapter kiểm tra URL origin; Node local kiểm tra Host thực tế trước khi xây URL từ cấu hình. Không lấy IP hay danh tính từ header Cloudflare chưa xác minh. URL Vercel mặc định khác `APP_ORIGIN` không được truy cập API. Gửi trực tiếp `/api/inventory` hoặc `/api/index?path=inventory` cũng không bỏ được yêu cầu JWT của tài nguyên quản lý.

Frontend tĩnh không chứa dữ liệu nội bộ và không phải ranh giới cấp quyền. API công khai vẫn phải phục vụ khách mua. Gate không thay thế firewall ở mức mạng, rate limit tại edge hoặc chính sách MFA/thiết bị tại IdP. Access JWT được xác minh offline theo hạn dùng; backend không gọi Access để introspect thu hồi token ở từng request. Session/user LUMINA vẫn được kiểm tra lại mỗi request.

## Các file chính

| Phần | Mã |
| --- | --- |
| Policy/method/role/quyền | `config/zeroTrustPolicy.ts`, `config/apiPath.ts` |
| Config và JWKS | `config/zeroTrust.ts`, `middleware/zeroTrustAccess.ts`, `config/runtime.ts` |
| Preflight và callback | `middleware/zeroTrustGate.ts`, `models/zeroTrustModel.ts`, `app.ts` |
| Session/CSRF/RBAC/ABAC | `middleware/security.ts`, `middleware/sessionToken.ts`, `controllers/apiController.ts`, các service |
| Vercel/Node | `api/index.ts`, `config/vercelRequest.ts`, `server.ts`, `vercel.json` |
| Trình duyệt | `frontend/src/App.tsx`, `frontend/src/lib/client.ts`, `shared/zeroTrust.ts` |
