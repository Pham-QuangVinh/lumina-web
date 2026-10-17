# LUMINA FASHION

**Trang mua sắm:** mở link web sẽ thấy trang chủ và sản phẩm ngay khi chưa đăng nhập. Thêm giỏ/mua hàng cần login. Role Guest dùng giao diện khách mua riêng; Admin/Employee vào workspace theo quyền. Giữ tên role Guest, không đổi thành Customer. Xem [Storefront và phân chia giao diện](docs/08-STOREFRONT.md). Phần storefront không cần migration mới.

**Cập nhật mua hàng COD:** nếu đang dùng database từ phiên bản trước, người quản trị chạy `npm run db:migrate` rồi `npm run db:role` bằng connection quản trị trước khi chạy code mới. Không seed lại. Đọc [luồng COD và chính sách](docs/07-SHOPPING.md).

Website quản lý cửa hàng thời trang: sản phẩm và biến thể size/màu, kho, đơn hàng, khách hàng, nhà cung cấp, nhân viên, tài khoản, phân quyền và báo cáo.

Hướng dẫn dưới đây dành cho **máy mới chạy web local và sử dụng lại project Supabase đã tạo, đã có schema/dữ liệu ứng dụng**. Không cần tạo project mới, cài PostgreSQL local, Docker hoặc triển khai Vercel.

> Frontend/backend chạy tại máy nhưng database và ảnh vẫn nằm trên Supabase, cần Internet. Dùng cùng project và schema với bản triển khai đồng nghĩa thêm/sửa/xóa tại local cũng thay đổi dữ liệu chung đó, không phải bản sao database độc lập.

## 1. Chuẩn bị trên máy mới

| Thành phần | Yêu cầu |
|---|---|
| Node.js | **24.x**, đúng `engines` của dự án; npm đi kèm Node |
| Source | Đầy đủ repository, gồm `package.json`, `package-lock.json`, `frontend`, `backend`, `shared`, `database` |
| Supabase | Project đang hoạt động, schema ứng dụng và private bucket ảnh đã có |
| Cấu hình | Connection PostgreSQL, project URL, server Storage key, tên schema và bucket đang dùng |
| Đăng nhập | Tài khoản LUMINA đã có trong database, trạng thái Active |
| Internet | Kết nối được database pooler và Storage của project |
| Công cụ tùy chọn | Git để clone/pull, VS Code để mở source |

Cài [Node.js](https://nodejs.org/en/download), [Git](https://git-scm.com/downloads) và [VS Code](https://code.visualstudio.com/download) nếu cần. Mở lại terminal sau khi cài và kiểm tra:

```sh
node -v
npm -v
git --version
```

Node cần hiện `v24...`. Chỉ cần Git nếu nhận source qua Git.

## 2. Nhận source và cài dependencies

Nếu clone, thay `REPOSITORY_URL` bằng URL repository thực tế:

```sh
git clone REPOSITORY_URL lumina-mvc-vercel
cd lumina-mvc-vercel
```

Nếu nhận ZIP, giải nén rồi mở **thư mục chứa `package.json`** bằng VS Code. Mở terminal tại đó; không chỉ mở riêng `frontend` hoặc `backend`, không mang `node_modules` từ máy cũ sang.

Chạy một lần tại thư mục gốc:

```sh
npm ci
```

Lệnh cài theo `package-lock.json`. Nếu thiếu lockfile, lấy lại đầy đủ source. Dự án dùng một `package.json` chung, không cài dependencies riêng trong frontend/backend.

## 3. Cấu hình `.env` dùng lại Supabase

### Có file cấu hình đã chạy được từ máy cũ

Chuyển riêng `.env` qua kênh riêng tư đến người được phép dùng project rồi đặt cạnh `package.json`. Giữ thông tin database, schema, project URL, server Storage key và bucket đang hoạt động. Chỉnh lại các biến local theo mẫu dưới đây, đặc biệt nếu cấu hình lấy từ Vercel.

Nếu có `DATABASE_CA_FILE` trỏ đến máy cũ, chuyển chứng chỉ CA tin cậy và sửa đường dẫn trên máy mới hoặc dùng `DATABASE_CA_PEM`.

### Chưa có `.env`

Chỉ tạo bản mới khi chưa có `.env`, tránh ghi đè cấu hình đã nhận.

Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

Windows CMD:

```bat
copy .env.example .env
```

macOS/Linux:

```sh
cp .env.example .env
```

Mở `.env`, thay các giá trị mẫu bằng cấu hình project được chủ dự án cung cấp:

```dotenv
NODE_ENV=development
PORT=3000
APP_ORIGIN=http://localhost:5173

# Ví dụ pooler khi role lumina_app đã được tạo và cấp quyền.
DATABASE_URL=postgresql://lumina_app.PROJECT_REF:URL_ENCODED_RUNTIME_PASSWORD@POOLER_HOST:6543/postgres
DATABASE_SCHEMA=lumina
DATABASE_SSL=true
DATABASE_POOL_MAX=2
DATABASE_CA_PEM=
DATABASE_CA_FILE=

SUPABASE_URL=https://PROJECT_REF.supabase.co
SUPABASE_STORAGE_KEY=YOUR_SERVER_ONLY_STORAGE_KEY
SUPABASE_BUCKET=lumina-private

DEMO_MODE=false
DEMO_PASSWORD=
SHIPPING_FEE=30000
FREE_SHIPPING_THRESHOLD=500000
SHOP_SUPPORT_EMAIL=
SHOP_SUPPORT_PHONE=

# Không cần các biến INIT để chạy với database đã khởi tạo.
INIT_ADMIN_EMAIL=
INIT_ADMIN_PASSWORD=
INIT_RUNTIME_PASSWORD=

# Fallback filesystem local; giữ cấu hình Supabase để dùng ảnh chung.
UPLOADS_DIR=./uploads

# Tùy chọn: gửi email đặt lại mật khẩu.
SMTP_HOST=
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=
SMTP_PASSWORD=
SMTP_FROM=
```

| Biến | Giá trị cần dùng |
|---|---|
| `DATABASE_URL` | Connection PostgreSQL của project đã có; ưu tiên runtime role `lumina_app` đã được tạo/cấp quyền |
| `DATABASE_SCHEMA` | Schema đã khởi tạo ứng dụng, mặc định `lumina`; không đổi tên khi chuyển máy |
| `DATABASE_SSL` | Giữ `true` khi kết nối Supabase |
| `SUPABASE_URL` | URL project chứa bucket ảnh đang dùng |
| `SUPABASE_STORAGE_KEY` | Server secret key hoặc legacy `service_role`; adapter không dùng anon/publishable key |
| `SUPABASE_BUCKET` | Tên bucket đã tồn tại, mặc định `lumina-private`; không cần tạo lại hoặc chuyển public |
| `APP_ORIGIN` | URL frontend local, gồm scheme và port, cũng dùng tạo link reset password |
| `SMTP_*` | Giữ cấu hình email nếu cần reset qua email; để trống vẫn chạy được các chức năng khác |
| `SHIPPING_FEE` / `FREE_SHIPPING_THRESHOLD` | Phí mặc định 30.000đ, miễn phí từ 500.000đ tiền hàng; server tính và chốt khi đặt |
| `SHOP_SUPPORT_EMAIL` / `SHOP_SUPPORT_PHONE` | Điền liên hệ thật để hiển thị trong chính sách mua hàng |

Connection mẫu giả định **role `lumina_app` đã tồn tại**. Không chỉ đổi username từ `postgres` sang `lumina_app` nếu chưa tạo role, và không dùng mật khẩu `postgres` thay cho mật khẩu runtime. Nếu chưa có connection runtime, nhờ chủ project cung cấp hoặc thực hiện setup một lần ở mục 8.

Nếu cần lấy lại connection: mở **đúng project → Connect → Transaction pooler**, lấy host/port từ URL dashboard cấp, mẫu này dùng port 6543. Dùng username/mật khẩu runtime hiện có nếu kết nối bằng role đó. Chỉ URL-encode phần mật khẩu có ký tự đặc biệt, không encode cả URL. Xem [tài liệu kết nối Supabase](https://supabase.com/docs/guides/database/connecting-to-postgres).

**Phân biệt ba loại thông tin:** mật khẩu database để backend kết nối PostgreSQL; Storage key để backend lấy/lưu ảnh; username/email và mật khẩu LUMINA để đăng nhập web. Tài khoản Supabase Dashboard hoặc Supabase Auth không tự trở thành tài khoản LUMINA.

`.env` đã được `.gitignore` loại trừ. Không đưa secrets vào README, Git, ảnh chụp hoặc biến `VITE_*`; frontend không được giữ khóa server. Tham khảo [tài liệu Supabase về API keys](https://supabase.com/docs/guides/getting-started/api-keys) để phân biệt khóa backend với khóa public.

## 4. Chạy để phát triển — hai terminal

Giữ cấu hình:

```dotenv
NODE_ENV=development
PORT=3000
APP_ORIGIN=http://localhost:5173
DEMO_MODE=false
```

**Terminal 1 — Backend:**

```sh
npm run dev:server
```

Backend nghe port 3000, đọc `.env` và theo dõi thay đổi TypeScript. Khởi động server không tự tạo schema, seed dữ liệu hoặc tạo tài khoản mới.

**Terminal 2 — Frontend:**

```sh
npm run dev
```

Mở **[http://localhost:5173](http://localhost:5173)**. Vite phục vụ giao diện và proxy `/api` đến `http://127.0.0.1:3000`.

- Trang chủ mua sắm mở ngay. Chọn **Đăng nhập** và dùng tài khoản LUMINA hiện có: Guest vào giao diện khách mua, Admin/Employee vào workspace. Chuyển máy không tạo tài khoản/mật khẩu mặc định mới.
- Đổi `INIT_ADMIN_PASSWORD` không đổi mật khẩu Admin đã tồn tại.
- Tài khoản tự đăng ký là Guest/Pending, cần Admin duyệt Active trước khi đăng nhập.
- Giữ cả hai terminal mở; dừng bằng `Ctrl+C` ở từng terminal.
- Có thể mở `http://127.0.0.1:5173`; cookie thuộc từng hostname nên chuyển hostname sẽ cần đăng nhập riêng.
- Nếu Vite chuyển sang port khác vì 5173 bận, mở URL Vite in ra và cập nhật `APP_ORIGIN` theo URL đó; restart backend sau khi đổi `.env`.

Ở chế độ này mở giao diện tại **5173**, backend tại **3000**. Backend có thể in URL lấy từ `APP_ORIGIN`; biến `PORT` mới xác định cổng Node thực sự lắng nghe.

## 5. Chạy bản build — một terminal

Dùng khi chỉ cần chạy/demo web và không cần tự cập nhật giao diện khi sửa source.

Dừng các terminal dev nếu đang chạy, đổi `.env`:

```dotenv
NODE_ENV=development
PORT=3000
APP_ORIGIN=http://localhost:3000
DEMO_MODE=false
```

Chạy tại thư mục gốc:

```sh
npm run build
npm start
```

Mở **[http://localhost:3000](http://localhost:3000)**. Node phục vụ cả frontend đã build và API, không cần thêm Vite. Dừng bằng `Ctrl+C`.

`build` tạo `frontend/dist`; sửa frontend thì build lại. Máy mới vẫn cần cài dependencies đầy đủ vì script start chạy TypeScript qua `tsx`.

Giữ `NODE_ENV=development` cho HTTP localhost dù frontend đã build. Chế độ `production` yêu cầu HTTPS `APP_ORIGIN` và cấu hình cloud, là chế độ triển khai khác. Khi quay lại hai terminal dev, đổi `APP_ORIGIN` về `http://localhost:5173`.

## 6. Kiểm tra web đã chạy đúng

1. Mở `http://localhost:3000/healthz`: nếu backend kết nối được PostgreSQL, trả `{"status":"ok"}`. Đây chỉ là kiểm tra kết nối DB, chưa xác minh schema/quyền/Storage.
2. Mở `/api/bootstrap` trên URL frontend đang dùng: chưa login thì kỳ vọng JSON có `user: null`, không phải HTML hoặc 503.
3. Đăng nhập, mở Products và các module được cấp quyền; đối chiếu dữ liệu đúng project.
4. Mở ảnh sản phẩm đã có để kiểm tra Storage. Nếu thử upload, dùng tài khoản/dữ liệu được phép với PNG/JPEG hợp lệ tối đa 2 MiB; file được lưu thật vào bucket chung.
5. Những lần chạy sau chỉ cần mở lại server theo cách đã chọn, không cần cài dependencies, migration hoặc seed mỗi lần.

## 7. Bảng lệnh của dự án

Tất cả lệnh chạy tại thư mục chứa `package.json`.

| Lệnh | Công dụng / khi dùng |
|---|---|
| `npm ci` | Cài dependencies cho máy mới hoặc khi lockfile thay đổi |
| `npm run dev:server` | Backend local có watch, đọc `.env` |
| `npm run dev` | Frontend Vite có proxy API |
| `npm run typecheck` | Kiểm tra kiểu TypeScript |
| `npm run build` | Typecheck và build frontend |
| `npm start` | Node phục vụ frontend build và API; cần build trước |
| `npm run db:migrate` | Apply migration chưa chạy; cần connection quản trị |
| `npm run db:seed` | Migration + khởi tạo roles/permissions/Admin khi DB chưa có user; không phải bước cài máy mới với DB đã có |
| `npm run db:role` | Tạo/cấp quyền runtime role và RLS; tác vụ quản trị sau setup/migration |
| `npm run db:seed:fashion` | Thêm dữ liệu fashion khi chủ đích cần; đọc docs trước |
| `npm run db:import -- PATH_TO_SQLITE` | Chuyển dữ liệu SQLite theo quy trình riêng, không dùng để chạy với DB hiện có |
| `npm run test:embedded` | Build và test API/production/quyền DB với database tạm |
| `npm run test:shopping` | Kiểm tra UI giỏ/checkout với API giả lập |
| `npm run test:storefront` | Kiểm tra trang công khai, yêu cầu login khi mua và giao diện theo role |
| `npm run test:checkout` | Kiểm tra COD, quyền đơn cá nhân, retry và tồn kho bằng DB tạm |
| `npm run test:navigation` | Kiểm tra điều hướng với API giả lập |
| `npm run test:request-url` | Kiểm tra URL/origin local |
| `npm run test:seed:fashion` | Kiểm tra fashion seed |
| `npm run test:integration` | Integration với DB test riêng; không dùng Supabase đang có dữ liệu |
| `npm run test:production` | Kiểm thử với môi trường/DB test riêng; có thể dùng harness embedded thay cho setup thủ công |

`test:embedded` dùng PostgreSQL WASM trong RAM qua PGlite và không đọc `.env` để dùng DB cloud. Cổng mặc định 55432 và HTTP test 3199 cần trống. Test local không thay thế xác minh TLS/Storage/deployment thực tế.

## 8. Chỉ khi Supabase chưa khởi tạo hoặc cần migration mới

**Bỏ qua mục này nếu project hiện tại đã chạy được web.** Chuyển máy không yêu cầu seed lại, tạo bucket lại, import dữ liệu hoặc bật demo.

Nếu project mới có nhưng chưa có schema/tài khoản: chủ project dùng connection quản trị `postgres`, điền `INIT_ADMIN_EMAIL`, mật khẩu Admin riêng từ 12 ký tự và `INIT_RUNTIME_PASSWORD` riêng từ 16 ký tự, giữ `DEMO_MODE=false`, rồi chạy:

```sh
npm run db:seed
npm run db:role
```

`db:seed` tự chạy migration, chỉ tạo Admin khi chưa có user; không reset mật khẩu Admin cũ. `db:role` không tự đổi mật khẩu role đã có. Sau setup chuyển `DATABASE_URL` sang runtime role `lumina_app` để chạy web, giữ connection quản trị riêng cho các lần migration.

Khi nhận source có migration mới, người quản trị kiểm tra/backup dữ liệu rồi chạy bằng connection quản trị:

```sh
npm run db:migrate
npm run db:role
```

Không chạy bằng runtime role để cố chữa lỗi quyền, không sửa migration đã apply hoặc xóa schema hiện tại để cài lại. Xem [hướng dẫn Supabase đầy đủ](docs/02-SUPABASE.md). Demo seed và import là các tác vụ riêng, không nằm trong luồng chạy máy mới.

## 9. Xử lý lỗi trên máy mới

| Hiện tượng | Cách xử lý |
|---|---|
| Không nhận `node` / `npm` | Cài Node 24.x, mở lại terminal, kiểm tra PATH |
| PowerShell chặn `npm.ps1` | Chọn terminal CMD hoặc dùng `npm.cmd ci`, `npm.cmd run dev`, v.v. |
| Không tìm thấy `package.json` | Chuyển terminal về thư mục gốc source |
| Thiếu `.env` / `DATABASE_URL is required` | Đặt `.env` cạnh `package.json`, không để thành `.env.txt`, điền connection và restart backend |
| `npm ci` lỗi lockfile/engine | Dùng Node 24.x và cặp `package.json` + `package-lock.json` cùng phiên bản |
| Frontend mở, API proxy error / `ECONNREFUSED` | Chạy backend ở terminal riêng; kiểm tra port 3000 và `.env`. Chỉ chạy Vite chưa đủ |
| Port 3000 bận / `EADDRINUSE` | Dừng backend cũ hoặc giải phóng cổng. Dev proxy đang cố định đến 3000 nên chỉ đổi `PORT` chưa đủ |
| `npm start` không có giao diện | Chạy `npm run build` trước, mở port 3000 thay vì 5173 |
| `password authentication failed` | Kiểm tra password database, đúng role, username pooler có project ref và encode password khi cần; không dùng password tài khoản web |
| Timeout / `ENETUNREACH` | Kiểm tra mạng, project đang hoạt động, host/port pooler và giới hạn mạng; lấy nguyên host dashboard cấp |
| Lỗi CA/TLS | Cấu hình trusted CA bằng `DATABASE_CA_PEM` hoặc `DATABASE_CA_FILE` trên máy mới, không tắt xác minh TLS để chữa lỗi |
| Healthz OK nhưng API lỗi | Kiểm tra schema, bảng và quyền runtime; healthz chỉ chạy `SELECT 1` |
| `permission denied` / thiếu schema | Nhờ chủ project kiểm tra role, migration và RLS; chỉ setup theo mục 8 khi thật sự cần, không seed/import tùy ý |
| Tài khoản Pending/Disabled/Locked | Dùng tài khoản LUMINA đúng project; nhờ Admin duyệt/mở; khóa tạm 429 cần chờ 15 phút |
| 403 / CSRF local | Giữ `NODE_ENV=development`, `APP_ORIGIN` đúng localhost; restart backend, tải lại và login lại; giữ proxy `changeOrigin:false` |
| Không có ảnh / upload lỗi | Kiểm tra đúng project URL, server Storage key, bucket và quyền; không thay bằng anon key |
| Upload 422 | PNG/JPEG thật tối đa 2 MiB; không dùng SVG/WebP/HTML hoặc ảnh lỗi |
| Không nhận email reset | Cần SMTP hoạt động và `SMTP_FROM`; chưa cấu hình thì nhờ Admin đặt lại mật khẩu |
| Đổi `.env` chưa có tác dụng | Dừng rồi chạy lại backend hoặc `npm start` |

## 10. Công nghệ và mã nguồn

- Frontend: React 19, TypeScript, Vite, CSS, Recharts, Lucide.
- Backend: Node.js 24 + TypeScript, routing/controller tự viết, Zod, `pg`, Nodemailer, Sharp.
- Dữ liệu: PostgreSQL và private Storage của Supabase; đăng nhập session cookie và RBAC riêng, không dùng Supabase Auth.
- Deploy tùy chọn: Vercel static frontend + Node.js Function; chạy local không cần Vercel.

```text
frontend/src/            React View, CSS, API client, giỏ hàng
backend/src/app.ts      Kiểm tra request và dispatch
backend/src/routes/     Điểm vào API
backend/src/controllers/ Điều phối request/response
backend/src/services/   Nghiệp vụ và validation
backend/src/models/     SQL PostgreSQL và transaction
backend/src/middleware/ Session, RBAC, CSRF
backend/src/config/     Môi trường, URL, Storage adapter
backend/scripts/        Migration, seed, runtime role, import
shared/entities.ts      Metadata form/entity dùng chung
database/migrations/    Schema và migration SQL
api/index.ts            Adapter Vercel
tests/                  Script kiểm thử
```

Luồng: **React View → `/api/...` → kiểm tra request/session → Controller → Service → Model → PostgreSQL → JSON → View**.

Admin quản trị toàn hệ thống; Employee mặc định xử lý kho/đơn và xem dữ liệu được cấp quyền; Guest xem sản phẩm Active, đặt COD, xem/hủy đơn cá nhân đủ điều kiện và đọc thông báo của mình. Checkout kiểm tra lại giá/tồn, chốt phí giao hàng, lưu địa chỉ trên đơn và trừ kho trong transaction. Không thu tiền online; COD được thanh toán khi nhận hàng. Guest không được mở Orders nội bộ.

## 11. Tài liệu liên quan

- [VS Code và chạy local](docs/01-VS-CODE.md).
- [Thiết lập Supabase và Storage](docs/02-SUPABASE.md).
- [Deploy GitHub/Vercel](docs/03-VERCEL-GITHUB.md).
- [Bảo mật và OWASP](docs/04-OWASP.md).
- [Troubleshooting, chuyển dữ liệu và backup](docs/05-TROUBLESHOOTING.md).
- [Dữ liệu fashion demo](docs/06-FASHION-DEMO.md).
- [Giỏ hàng và checkout](docs/07-SHOPPING.md).
- [Trang cửa hàng công khai và phân chia giao diện](docs/08-STOREFRONT.md).
- [Tổng hợp và câu hỏi bảo vệ](docs/bao-ve/BAO-CAO-BAO-VE.md).
- [ERD tổng thể](docs/bao-ve/diagrams/08-erd-tong-the.png).
- [Kết quả kiểm thử đã ghi nhận và giới hạn](VALIDATION.md).
