# LUMINA FASHION — MVC, Supabase và Vercel

Source giữ giao diện, chức năng React + TypeScript + Vite và backend Node.js + TypeScript của bản PostgreSQL trước. PostgreSQL và ảnh được lưu ngoài Vercel trên Supabase. Không cần VPS. Đây là một repository có frontend và backend tách thư mục; khi deploy chúng dùng chung domain để cookie và CSRF đơn giản hơn.

## Đọc theo thứ tự

1. [Cài phần mềm, mở source và chạy trong VS Code](docs/01-VS-CODE.md).
2. [Tạo database, bucket ảnh và tài khoản Admin](docs/02-SUPABASE.md).
3. [Đưa mã nguồn lên GitHub, deploy Vercel](docs/03-VERCEL-GITHUB.md).
4. [Kiểm tra bảo mật OWASP Top 10](docs/04-OWASP.md).
5. [Lỗi thường gặp và chuyển dữ liệu cũ](docs/05-TROUBLESHOOTING.md).
6. [Kết quả kiểm thử và giới hạn](VALIDATION.md).

## Phân chia source

| Đường dẫn | Trách nhiệm |
|---|---|
| `frontend/src/App.tsx` | View chính, điều hướng màn hình như bản trước |
| `frontend/src/components/lumina/` | Các View quản lý sản phẩm, kho, đơn hàng, người dùng, báo cáo |
| `frontend/src/styles.css` | Giao diện CSS giữ nguyên |
| `frontend/src/lib/client.ts` | Gọi API cùng origin, gửi CSRF token |
| `backend/src/routes/apiRoutes.ts` | Điểm vào routing API |
| `backend/src/controllers/apiController.ts` | Controller nhận Request, đọc dữ liệu, gọi Service/Model, trả Response |
| `backend/src/services/` | Nghiệp vụ, validation, đăng nhập, email, seed |
| `backend/src/models/` | Model truy vấn PostgreSQL và transaction; dữ liệu dùng bound parameters |
| `backend/src/middleware/security.ts` | Phiên đăng nhập, phân quyền, CSRF, hash mật khẩu, rate limit |
| `backend/src/app.ts` | Giới hạn body, content type, origin, IP, xử lý lỗi và request ID |
| `backend/src/config/runtime.ts` | Cấu hình môi trường và adapter lưu ảnh private Supabase |
| `backend/src/server.ts` | Chạy Node HTTP khi phát triển tại máy |
| `backend/scripts/` | Migration, seed, phân quyền database và import SQLite |
| `shared/entities.ts` | Metadata field chung cho View và validation, không chứa secret |
| `database/migrations/` | Schema PostgreSQL và lịch sử migration |
| `api/index.ts` | Adapter Node.js Function cho Vercel, dùng cùng Controller/Service/Model |
| `vercel.json` | Build frontend, rewrite `/api`, security headers |
| `.env.example`, `.env.vercel.example` | Mẫu cấu hình local và production |
| `.github/` | CI build, audit dependencies, Dependabot |
| `tests/` | Kiểm tra tích hợp, phân quyền và chế độ production |

Luồng MVC: React View → `/api/...` → middleware/routing → Controller → Service → Model → PostgreSQL. Kết quả đi ngược lại dưới dạng JSON. Model không import React; frontend không import backend hoặc giữ database credentials. Các truy vấn tĩnh nằm trong Model; Service quyết định nghiệp vụ và các nhánh truy vấn đã được kiểm soát.

## Công nghệ

React 19, TypeScript, Vite, Node.js 24, `pg`, Zod, Recharts, Lucide, Nodemailer giữ từ bản trước. Thêm Supabase SDK cho lưu ảnh, Sharp cho giải mã/chuẩn hóa ảnh và adapter Vercel. Không chuyển sang Express, Next.js hoặc Supabase Auth. Vẫn dùng đăng nhập và RBAC riêng của ứng dụng.

## Miễn phí có hạn mức

Theo tài liệu kiểm tra ngày 07/10/2026: Supabase Free có 500 MB database/project và 1 GB lưu tệp; project có thể bị pause sau một tuần không hoạt động. Vercel Hobby dành cho dự án cá nhân phi thương mại. Phù hợp bài học, demo và kiểm thử cá nhân; nếu đưa vào vận hành kinh doanh, cần đối chiếu điều khoản và gói phù hợp. Không có cam kết miễn phí không giới hạn.

Nguồn: [Supabase pricing](https://supabase.com/pricing), [Vercel Hobby](https://vercel.com/docs/plans/hobby), [Node.js Function](https://vercel.com/docs/functions/runtimes/node-js), [Supabase kết nối PostgreSQL](https://supabase.com/docs/guides/database/connecting-to-postgres).
