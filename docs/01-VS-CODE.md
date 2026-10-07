# Cài đặt và chạy với VS Code trên Windows

## 1. Tải phần mềm

- [Visual Studio Code](https://code.visualstudio.com/download): chọn Windows installer rồi cài.
- [Node.js](https://nodejs.org/en/download): chọn bản **24.x LTS**, Windows `.msi`, giữ tùy chọn thêm vào PATH. npm có sẵn trong Node.js.
- [Git for Windows](https://git-scm.com/downloads/win): cài với tùy chọn mặc định.
- Tạo tài khoản [GitHub](https://github.com/), [Supabase](https://supabase.com/) và [Vercel](https://vercel.com/).

Nếu dùng Supabase, không cần cài PostgreSQL, Docker hoặc Wrangler trên máy để chạy ứng dụng. VS Code có thể cài thêm ESLint, Prettier; đây là tiện ích tùy chọn.

Sau khi cài Node và Git, đóng rồi mở lại VS Code. Terminal → New Terminal, chọn **Command Prompt** để các lệnh dưới đây chạy giống CMD:

```bat
node -v
npm -v
git --version
```

Node phải hiện `v24...`. Nếu thấy `not recognized`, kiểm tra PATH hoặc khởi động lại Windows.

## 2. Mở toàn bộ source

Giải nén ZIP. Chọn File → Open Folder → thư mục `lumina-mvc-vercel` chứa `package.json`, `frontend`, `backend`, `api`, `database`. Không chỉ mở riêng frontend. Không copy từng component vào dự án cũ; bản này đã được sắp xếp đủ imports và dependencies.

Trong terminal ở thư mục này:

```bat
npm ci
copy .env.example .env
```

PowerShell dùng `Copy-Item .env.example .env` thay cho `copy` nếu cần. Chỉ chạy `npm ci` ở thư mục gốc, không cần cài npm riêng trong frontend và backend.

## 3. Cấu hình database trước

Làm đầy đủ [02-SUPABASE.md](02-SUPABASE.md), bao gồm `db:seed` và `db:role`. `.env` local giữ connection của người quản trị để chạy các bước setup; Vercel dùng connection của role `lumina_app`.

Để phát triển, giữ:

```dotenv
NODE_ENV=development
APP_ORIGIN=http://localhost:5173
PORT=3000
DEMO_MODE=false
```

`APP_ORIGIN` là URL bạn mở bằng trình duyệt, có scheme và port, không có dấu `/` cuối. Vite chuyển `/api` đến Node tại port 3000; bạn chỉ mở frontend ở port 5173.

## 4. Chạy hai terminal

Terminal thứ nhất:

```bat
npm run dev:server
```

Terminal thứ hai:

```bat
npm run dev
```

Mở **http://localhost:5173** và đăng nhập `admin` hoặc email trong `INIT_ADMIN_EMAIL`, với mật khẩu bạn đã điền vào `INIT_ADMIN_PASSWORD` khi seed. Không có mật khẩu Admin mặc định dùng chung. Nút demo chỉ hiện khi bạn chủ động bật `DEMO_MODE=true` trên database test riêng.

Nếu muốn dùng `http://127.0.0.1:5173`, đổi `APP_ORIGIN` tương ứng, khởi động lại backend rồi mở đúng URL đó. Trộn `localhost` với `127.0.0.1` có thể gây lỗi CSRF/cookie.

## 5. Build thử

```bat
npm run build
```

Frontend build ra `frontend/dist`. Để thử Node phục vụ bản build tại máy, dừng hai terminal dev, đổi `APP_ORIGIN=http://localhost:3000` trong `.env` rồi:

```bat
npm start
```

Mở http://localhost:3000. Khi quay lại Vite dev, đổi origin về port 5173.

## Sửa phần nào ở đâu?

- Đổi giao diện: `frontend/src/`, giữ lời gọi API trong `frontend/src/lib/client.ts`.
- Thêm endpoint: Controller và routing trong `backend/src/controllers/`, `backend/src/routes/`.
- Đổi quy tắc nghiệp vụ: `backend/src/services/`.
- Đổi truy vấn: `backend/src/models/`.
- Đổi bảng: thêm file migration `.sql` mới, không sửa file đã apply, sau đó chạy `npm run db:migrate` và `npm run db:role` để cập nhật quyền.
- Đổi secrets: `.env` local hoặc Environment Variables của Vercel; không đặt trong React hay biến `VITE_*`.
