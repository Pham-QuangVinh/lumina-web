# Bằng chứng kiểm thử Zero Trust — 23/10/2026

Chạy lại bằng `npm run test:zero-trust:evidence`. Script ghi log riêng, thời điểm UTC, exit code, Node/platform và SHA-256 các file nguồn trong `manifest.json`; không ghi `.env`, credential thật hoặc JWT.

| Nhóm | Nội dung |
| --- | --- |
| Typecheck/build | Toàn bộ TypeScript và build Vite |
| JWT/JWKS offline | RSA thật, issuer/audience/hạn dùng/iat, alg none/HS256, giả chữ ký, cache/rotation, lỗi JWKS |
| Policy/gate/routing | Phương thức/path/role, callback bị chặn, cấu hình production, rewrite trùng selector, origin Host |
| Security offline | IAP identity và session, RBAC, CSRF; spy bảo đảm không kết nối DB |
| API client/UI offline | Route workspace, ảnh, redirect/HTML Access, session hết hạn, mismatch email, không phát lại thao tác ghi, không nhận lỗi từ phiên cũ |
| Worker reverse proxy offline | Target cố định, origin/secret, cookie, multipart/binary body, redirect, CSRF, chuyển Vercel → Worker |
| Embedded | Các suite backend cũ và IAP trên PostgreSQL PGlite dùng một lần |
| Hồi quy UI | Shopping, storefront, navigation và URL request |

`manifest.passed=true` chỉ có khi mọi lệnh chạy thành công. `zero-trust-*.txt` là các test không dùng database; suite IAP trong `embedded.txt` dùng DB tạm. Không test nào ở đây chứng minh DNS/Cloudflare/Vercel/IdP thật đã triển khai. Việc gửi header/JWKS thật và MFA cần kiểm chứng riêng theo [hướng dẫn deploy](../../CLOUDFLARE_VERCEL_SETUP.md).

Integration trong `embedded.txt` còn chạy Worker → dispatcher → PGlite cho login/cookie host-only, xác minh IAP, thao tác ghi có CSRF, IP audit và từ chối JWT/proxy giả. Secret dùng trong test là fixture riêng; file secret deploy thật không được đọc hoặc đưa vào manifest.
