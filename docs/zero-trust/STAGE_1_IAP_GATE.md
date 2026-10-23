# Giai đoạn 1 — IAP Gate backend

Cập nhật ngày 23/10/2026 (Asia/Saigon). Backend đã có gate để nhận Cloudflare Access JWT qua `Cf-Access-Jwt-Assertion`.

> Đây là mốc Giai đoạn 1. Các bổ sung frontend `/workspace`, routing Vercel, JWKS và kiểm thử offline tiếp theo được mô tả trong [kiến trúc hiện tại](ARCHITECTURE.md) và [hướng dẫn tích hợp Cloudflare/Vercel](CLOUDFLARE_VERCEL_SETUP.md).

## Quy tắc

| API / hành động | Guest có session | Employee / Admin có session | Chưa đăng nhập |
| --- | --- | --- | --- |
| Storefront GET, bootstrap GET | Không yêu cầu IAP | Không yêu cầu IAP | Được đi tiếp |
| Login/register/forgot/reset; profile, checkout, my-orders, shop-policy; logout/change-password | Giữ kiểm tra tài khoản, CSRF, sở hữu hiện có | Giữ kiểm tra tài khoản hiện có | Theo quy tắc xác thực ứng dụng |
| Dashboard GET; Products GET; Upload POST; Notifications GET/POST `:id/read`; Media GET; Search GET | Không yêu cầu IAP; vẫn kiểm tra quyền và phạm vi dữ liệu | Bắt buộc JWT hợp lệ, email JWT khớp email session | 401 |
| Products POST/PUT/DELETE và tạo variants; inventory, orders, categories, suppliers, customers, employees | Từ chối | JWT + email khớp + quyền ứng dụng | Thiếu JWT: 403; có JWT nhưng thiếu session: 401 |
| Users, roles, activity, reports; tạo/sửa/xóa notifications | Từ chối | JWT + email khớp + quyền nâng cao hiện có | Như API nội bộ |
| Route hoặc tổ hợp method/path chưa được phê duyệt | 403 | 403 | 403 |

Bảng áp dụng khi bật gate. Chi tiết tổ hợp method/path ở `zeroTrustPolicy.ts`; phương thức HTTP không được dispatch hỗ trợ trả 405. Môi trường development/test có thể tắt gate để chạy các luồng hiện có.

Dashboard của Guest tiếp tục trả dữ liệu hạn chế theo service hiện có. Products của Guest chỉ trả sản phẩm Active và bỏ giá vốn/nhà cung cấp/tồn kho chi tiết. Upload của Guest phục vụ ảnh thuộc sở hữu; kiểm tra quyền dùng ảnh tiếp tục ở service. Notifications vẫn lọc audience/target user và kiểm tra quyền đọc trước đánh dấu đã đọc. JWT không cấp thêm quyền RBAC, không thay session hoặc CSRF.

## Thứ tự xử lý

1. Kiểm tra origin, fetch metadata và HTTP method như hiện có.
2. Phân loại route. REQUIRED thiếu JWT, JWT sai chữ ký/issuer/audience/hạn dùng, route chưa phê duyệt: trả lỗi ngay, không truy cập DB, không chạy callback nghiệp vụ.
3. REQUIRED/CONDITIONAL đọc session bằng một SELECT có tham số, schema tường minh, không BEGIN. Kiểm tra user Active, session chưa hết hạn và đúng một role; không có cookie thì không truy vấn DB. Đọc session lỗi: 503.
4. CONDITIONAL yêu cầu JWT với Employee/Admin; Guest đi tiếp theo quyền ứng dụng. JWT được gửi vào API thuộc hai nhóm này phải hợp lệ, kể cả người dùng Guest. JWT của nhân viên cần có email khớp email session, so sánh không phân biệt hoa/thường.
5. Chỉ khi gate chấp thuận mới đọc body trong dispatch, chạy throttle, mở request transaction và gọi controller. Gate trả 401/403/503 không gọi transaction/controller, không ghi throttle/audit DB; quyết định từ chối được log cùng request ID.
6. Controller đọc lại session và kiểm tra ID/role/email so với preflight trước nghiệp vụ. Thay đổi session giữa hai bước gây từ chối trong transaction, không thực thi nghiệp vụ. RBAC, CSRF và quyền sở hữu tiếp tục được kiểm tra.

SELECT preflight là truy vấn ngoài transaction ứng dụng, PostgreSQL vẫn thực thi từng statement theo cơ chế transaction của database. Kiểm thử “trước transaction” xác nhận không gọi `requestTransaction` và không gửi `BEGIN` khi gate từ chối. Đọc session một lần là cần thiết để phân biệt Guest và nhân viên trên cùng API. Adapter Node local vẫn giới hạn và đọc HTTP body trước khi tạo Web Request như trước.

## Cấu hình

```dotenv
ZERO_TRUST_ENABLED=true
CF_ACCESS_TEAM_DOMAIN=https://YOUR_TEAM.cloudflareaccess.com
CF_ACCESS_AUD=YOUR_APPLICATION_AUD
```

- `NODE_ENV=production` hoặc `VERCEL_ENV=production`: thiếu flag, `false`, giá trị khác `true`/`false`, issuer thiếu/sai hoặc AUD rỗng đều làm runtime lỗi khởi động. Gate cũng từ chối cấu hình production tắt IAP nếu được gọi trực tiếp.
- Development/test mặc định tắt; nếu bật phải có issuer và AUD hợp lệ. Cấu hình được đọc một lần và đóng băng, cần khởi động lại sau thay đổi.
- Xác minh RS256, chữ ký theo JWKS của team cấu hình, `iss`, `aud`, `sub`, `exp`, `iat`, `nbf` nếu có; dung sai thời gian 5 giây, token tối đa 16 KiB. Cache JWKS theo URL. Không tin `Cf-Access-Authenticated-User-Email` hay role do client gửi.
- Tài khoản nhân viên trên IdP cần email trùng tài khoản Active trong LUMINA. Service token không có email không thể sử dụng như tài khoản nhân viên. Giai đoạn này ghép theo email, chưa lưu liên kết bền vững `(issuer, subject)` vào DB.
- Không thay `.env` thật. Mẫu cấu hình đã cập nhật ở `.env.example` và `.env.vercel.example`.

Việc tự xác minh JWT tại origin theo [hướng dẫn Cloudflare](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/) giúp các API nội bộ từ chối truy cập thiếu JWT ngay cả khi request đến trực tiếp backend.

## Kiểm chứng

```sh
npm run test:zero-trust
npm run test:embedded
```

- Unit: 10 kiểm tra JWT, 52 tổ hợp policy, 128 kiểm tra gate/callback/config/session.
- Integration: 80 kiểm tra dispatch trên PostgreSQL PGlite tạm, dùng khóa RSA cục bộ; không đọc `.env`, không truy cập database thật/Cloudflare.
- Quan sát callback transaction/controller và SQL thực tế: bị chặn thì không chạy callback, không BEGIN/ghi dữ liệu/đọc body trong dispatch. REQUIRED thiếu/sai JWT không có truy vấn DB.
- Kiểm tra Guest/Employee/Admin, email không khớp, token không có email, chữ ký giả, header giả, RBAC/CSRF, dữ liệu sản phẩm, sở hữu thông báo/ảnh, session hết hạn, user bị khóa, nhiều role và race đổi role.
- Khởi động runtime production trong process riêng để kiểm tra flag thiếu/sai và cấu hình hợp lệ.
- `test:embedded` gồm suite IAP integration; CI chạy thêm unit suite.

Chưa triển khai hoặc xác nhận Cloudflare Access, IdP/MFA, DNS và policy trên Vercel thật. Cần kiểm chứng header/JWKS, email và các hostname khi triển khai. MFA/device posture phải được áp dụng tại Access/IdP; backend giai đoạn này không tự kết luận đã có MFA từ việc JWT hợp lệ.
