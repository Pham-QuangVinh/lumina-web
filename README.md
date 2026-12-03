# LUMINA FASHION

Ứng dụng web mua sắm và quản lý cửa hàng thời trang, xây dựng bằng React, TypeScript, Node.js và PostgreSQL theo kiến trúc MVC kết hợp lớp service. Dự án gồm cửa hàng công khai cho khách mua và workspace dành cho nhân viên, quản trị viên.

README là tài liệu chính về cài đặt, sử dụng và vận hành. Tất cả lệnh bên dưới chạy từ thư mục gốc chứa [package.json](package.json); frontend và backend dùng chung dependencies.

## Mục lục

- [Chức năng và phạm vi](#chức-năng-và-phạm-vi)
- [Công nghệ](#công-nghệ)
- [Kiến trúc và cấu trúc dự án](#kiến-trúc-và-cấu-trúc-dự-án)
- [Yêu cầu môi trường](#yêu-cầu-môi-trường)
- [Cài đặt](#cài-đặt)
- [Biến môi trường](#biến-môi-trường)
- [Chuẩn bị cơ sở dữ liệu](#chuẩn-bị-cơ-sở-dữ-liệu)
- [Chạy dự án](#chạy-dự-án)
- [Hướng dẫn sử dụng](#hướng-dẫn-sử-dụng)
- [API chính](#api-chính)
- [Các lệnh có sẵn](#các-lệnh-có-sẵn)
- [Kiểm thử và CI](#kiểm-thử-và-ci)
- [Bảo mật và Zero Trust](#bảo-mật-và-zero-trust)
- [Triển khai](#triển-khai)
- [Vận hành và xử lý lỗi](#vận-hành-và-xử-lý-lỗi)
- [Đóng góp](#đóng-góp)
- [Hỗ trợ và báo lỗi](#hỗ-trợ-và-báo-lỗi)
- [Giấy phép](#giấy-phép)

## Chức năng và phạm vi

- **Cửa hàng:** xem, tìm kiếm, lọc sản phẩm Active, xem chi tiết và chính sách mua hàng khi chưa đăng nhập.
- **Mua hàng:** chọn biến thể size/màu, giỏ hàng, báo giá từ server, đặt COD, lưu thông tin giao hàng, theo dõi và hủy đơn cá nhân theo điều kiện.
- **Sản phẩm và kho:** danh mục, sản phẩm, biến thể, ảnh, tồn kho, lịch sử nhập/xuất/điều chỉnh.
- **Đơn hàng:** tạo đơn nội bộ, sửa chi tiết, cập nhật trạng thái, trừ/hoàn kho trong transaction.
- **Quản trị:** khách hàng, nhà cung cấp, nhân viên, tài khoản, vai trò/quyền, thông báo, nhật ký, dashboard, báo cáo và xuất CSV.
- **Tài khoản:** đăng nhập bằng username/email, duyệt đăng ký, khóa/xóa mềm tài khoản, hồ sơ, đổi mật khẩu, đặt lại mật khẩu qua SMTP nếu được cấu hình.
- **Zero Trust:** kiểm tra Cloudflare Access JWT cho khu vực nội bộ, kết hợp session LUMINA, RBAC và CSRF.

| Người sử dụng | Quyền mặc định |
| --- | --- |
| Chưa đăng nhập | Xem cửa hàng và chính sách; cần đăng nhập để thêm giỏ/mua |
| `Guest` | Mua hàng, xem/hủy đơn của mình, cập nhật hồ sơ |
| `Employee` | Workspace và chức năng được cấp quyền |
| `Admin` | Quản trị hệ thống, tài khoản, phân quyền và báo cáo |

`Guest` là tên role khách mua đã có tài khoản. Đăng ký công khai tạo hồ sơ `Pending`, cần Admin duyệt thành `Active`. Quyền thực tế được kiểm tra ở backend.

Checkout của khách hiện chỉ hỗ trợ **COD**; chưa tích hợp cổng thanh toán trực tuyến, đơn vị vận chuyển hoặc hoàn tiền tự động. Phương thức thanh toán khác trong đơn nội bộ/dữ liệu demo không đồng nghĩa đã có tích hợp thanh toán.

## Công nghệ

Phiên bản dưới đây theo manifest; [package-lock.json](package-lock.json) khóa phiên bản cài đặt thực tế.

| Thành phần | Công nghệ |
| --- | --- |
| Frontend | React 19, TypeScript 5, Vite 8, CSS, Lucide React, Recharts |
| Backend | Node.js 24, TypeScript qua `tsx`, HTTP server và routing tự viết |
| Validation | Zod |
| Database | PostgreSQL, driver `pg`, migration SQL có checksum |
| Ảnh | Sharp; Supabase private Storage hoặc filesystem ở local |
| Email | Nodemailer với SMTP tùy chọn |
| Xác thực | Session cookie, PBKDF2, RBAC, CSRF, giới hạn tần suất request |
| Identity-aware proxy (IAP) | Cloudflare Access, JWT/JWKS qua `jose`, Cloudflare Worker |
| Kiểm thử | Node assert, jsdom, PGlite và PGlite Socket |
| Triển khai và CI | Vercel, Cloudflare Worker, GitHub Actions, Dependabot |

Ứng dụng có cơ chế tài khoản riêng, không dùng Supabase Auth để đăng nhập web.

## Kiến trúc và cấu trúc dự án

```text
React → /api/* hoặc /workspace/api/*
      → Dispatcher: request, Zero Trust, session
      → Controller: CSRF, quyền, request/response
      → Service: validation, nghiệp vụ, phạm vi dữ liệu
      → Model: SQL / transaction PostgreSQL
      → JSON hoặc ảnh → React
```

Local dùng `backend/src/server.ts`; Vercel dùng adapter `api/index.ts`. Cả hai gọi dispatcher `backend/src/app.ts`. Workspace khi bật Zero Trust dùng `/workspace` và `/workspace/api/*`.

```text
lumina-mvc-vercel/
├── api/index.ts                 # Adapter Vercel
├── backend/
│   ├── scripts/                 # Migration, seed, runtime role, import SQLite
│   └── src/
│       ├── config/              # Runtime, Storage, URL, Zero Trust
│       ├── controllers/         # Điều phối request/response
│       ├── data/                # Dữ liệu thời trang mẫu
│       ├── middleware/          # Session, JWT, RBAC, CSRF, bảo mật
│       ├── models/              # SQL, kết nối, transaction, migration runner
│       ├── routes/              # Điểm vào routing API
│       ├── services/            # Nghiệp vụ, validation, email, ảnh, seed
│       ├── app.ts               # Dispatcher dùng chung
│       └── server.ts            # HTTP server local, phục vụ frontend build
├── cloudflare/lumina-zt-demo/    # Worker reverse proxy và wrangler.jsonc
├── database/
│   ├── migrations/              # Migration 001–004
│   └── harden-supabase.sql       # SQL tham khảo gia cố Supabase
├── frontend/
│   ├── public/                  # Tài nguyên tĩnh
│   ├── src/
│   │   ├── components/lumina/   # Storefront, mua hàng, workspace
│   │   ├── lib/                 # API client, giỏ hàng
│   │   ├── App.tsx              # Điều hướng và giao diện theo role
│   │   ├── main.tsx             # Điểm vào React
│   │   ├── styles.css
│   │   └── storefront.css
│   ├── index.html
│   └── vite.config.ts           # Dev proxy và build frontend
├── shared/                      # Metadata entity/form, tiện ích Zero Trust
├── scripts/                     # Chuẩn bị Worker, xuất bằng chứng kiểm thử
├── tests/                       # Kiểm thử API, UI, bảo mật, dữ liệu mẫu
├── docs/security-monitoring/    # Audit, thiết kế và bàn giao Security Monitoring
├── .github/                     # CI và Dependabot
├── .env.example                 # Mẫu local
├── .env.vercel.example          # Mẫu production
├── .gitignore
├── package.json
├── package-lock.json
├── tsconfig.json
├── vercel.json
└── README.md
```

`node_modules/`, `frontend/dist/`, uploads, chứng chỉ local và file chứa secret là dữ liệu sinh ra/cấu hình riêng, được bỏ qua bởi Git. Tài liệu Security Monitoring nằm trong `docs/security-monitoring/`.

## Yêu cầu môi trường

- **Node.js 24.x** và npm đi kèm, đúng `engines` của dự án.
- Git nếu lấy source bằng clone.
- PostgreSQL kết nối được từ máy chạy ứng dụng; có thể dùng Supabase.
- Supabase private Storage khi triển khai production; local có thể dùng filesystem.
- Cloudflare Access nếu bật Zero Trust; production bắt buộc bật.
- SMTP nếu cần gửi email đặt lại mật khẩu.

Không bắt buộc Docker/PostgreSQL local khi dùng Supabase. Kiểm tra phiên bản:

```sh
node -v
npm -v
```

Nếu PowerShell chặn `npm.ps1`, dùng `npm.cmd` thay cho `npm` hoặc mở CMD.

## Cài đặt

### 1. Lấy source và cài dependencies

```sh
git clone REPOSITORY_URL lumina-mvc-vercel
cd lumina-mvc-vercel
npm ci
```

Thay `REPOSITORY_URL` bằng URL repository. Nếu nhận ZIP, giải nén và mở thư mục chứa `package.json`.

### 2. Tạo cấu hình local

Nếu chưa có `.env`, sao chép [.env.example](.env.example). Giữ file hiện có nếu môi trường đã được thiết lập.

PowerShell:

```powershell
Copy-Item .env.example .env
```

macOS/Linux:

```sh
cp .env.example .env
```

Thay các giá trị `REPLACE_*` bằng thông tin thật. Local dùng filesystem có thể để trống cả `SUPABASE_URL` và `SUPABASE_STORAGE_KEY`. Với database mới, làm tiếp phần chuẩn bị database; với database đã có, dùng runtime connection và tài khoản LUMINA được cấp.

## Biến môi trường

### Ứng dụng và database

| Biến | Ý nghĩa / giá trị |
| --- | --- |
| `NODE_ENV` | `development` cho HTTP local; `production` khi triển khai |
| `PORT` | Cổng backend local, mặc định `3000` |
| `APP_ORIGIN` | Origin không kèm path/query; dev dùng `http://localhost:5173`, build local dùng `http://localhost:3000` |
| `DATABASE_URL` | PostgreSQL connection URL; runtime dùng `lumina_app`, migration/khởi tạo dùng kết nối quản trị |
| `DATABASE_SCHEMA` | Schema ứng dụng, mặc định `lumina` |
| `DATABASE_SSL` | `true` khi dùng Supabase; production bắt buộc `true` |
| `DATABASE_POOL_MAX` | Số kết nối tối đa mỗi process, mặc định `2` |
| `DATABASE_CA_PEM` / `DATABASE_CA_FILE` | CA tin cậy tùy chọn; PEM hỗ trợ xuống dòng hoặc `\n`; file CA dành cho máy local |
| `UPLOADS_DIR` | Thư mục ảnh local, mặc định `./uploads` |

Lấy đúng host, username, port và database từ project. Mẫu dùng Supabase transaction pooler port `6543`. URL-encode phần mật khẩu nếu chứa ký tự đặc biệt.

### Storage và email

| Biến | Ý nghĩa / giá trị |
| --- | --- |
| `SUPABASE_URL` | URL project chứa Storage |
| `SUPABASE_STORAGE_KEY` | Server secret hoặc legacy `service_role`; không dùng anon/publishable key |
| `SUPABASE_BUCKET` | Private bucket, mặc định `lumina-private` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE` | SMTP tùy chọn; mẫu dùng port `587`, secure `false` |
| `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | Tài khoản gửi, mật khẩu và địa chỉ gửi email |

Ảnh được đọc qua API, không yêu cầu public bucket. Nếu chưa cấu hình SMTP, người dùng cần liên hệ Admin để đặt lại mật khẩu.

### Zero Trust và Worker

| Biến | Ý nghĩa / giá trị |
| --- | --- |
| `ZERO_TRUST_ENABLED` | Development/test có thể `false`; production bắt buộc `true` |
| `CF_ACCESS_TEAM_DOMAIN` | Issuer HTTPS dạng `https://TEAM.cloudflareaccess.com` |
| `CF_ACCESS_AUD` | Application AUD của đúng ứng dụng Access bảo vệ workspace |
| `WORKER_ORIGIN` | Origin HTTPS chính xác của Worker `workers.dev`, nếu dùng proxy |
| `WORKER_PROXY_SECRET` | Secret dùng chung với Worker, 32–128 ký tự thuộc `A–Z`, `a–z`, `0–9`, `_`, `-` |

Hai biến Worker phải có đồng thời hoặc cùng để trống. Với mô hình Worker trong repository, `APP_ORIGIN` là Vercel upstream và khác `WORKER_ORIGIN`.

### Khởi tạo, demo và cửa hàng

| Biến | Ý nghĩa / giá trị |
| --- | --- |
| `INIT_ADMIN_EMAIL` / `INIT_ADMIN_PASSWORD` | Admin tạo khi database chưa có user; mật khẩu tối thiểu 12 ký tự |
| `INIT_RUNTIME_PASSWORD` | Mật khẩu khi tạo role `lumina_app`, tối thiểu 16 ký tự |
| `DEMO_MODE` / `DEMO_PASSWORD` | Mặc định `false`; demo cần mật khẩu riêng tối thiểu 8 ký tự, chỉ dùng trên database thử; production bắt buộc tắt demo |
| `SHIPPING_FEE` | Phí giao hàng mặc định `30000` VND |
| `FREE_SHIPPING_THRESHOLD` | Ngưỡng miễn phí giao hàng mặc định `500000` VND tiền hàng |
| `SHOP_SUPPORT_EMAIL` / `SHOP_SUPPORT_PHONE` | Liên hệ hiển thị trong chính sách |

`INIT_*` chỉ phục vụ thiết lập ban đầu. Không đưa `.env`, database URL, Storage key hoặc secret vào Git, React hay biến `VITE_*`.

## Chuẩn bị cơ sở dữ liệu

### Database mới

1. Tạo project/database đích và private bucket có tên khớp `SUPABASE_BUCKET` nếu dùng Storage.
2. Điền `.env` với connection quản trị, `NODE_ENV=development`, `ZERO_TRUST_ENABLED=false`, `DEMO_MODE=false`, `INIT_ADMIN_EMAIL`, `INIT_ADMIN_PASSWORD`, `INIT_RUNTIME_PASSWORD`.
3. Chạy:

```sh
npm run db:seed
npm run db:role
```

`db:seed` chạy migration, tạo roles/quyền và Admin khi chưa có user; không tạo hàng hóa demo với `DEMO_MODE=false`. Admin dùng username `admin` hoặc email đã cấu hình và mật khẩu tự đặt. Chạy lại không reset Admin cũ.

`db:role` tạo/cấp quyền runtime role `lumina_app`, bật RLS và giới hạn quyền trên bảng migration/nhật ký. Script không tự đổi mật khẩu role đã tồn tại.

Sau setup, đổi `DATABASE_URL` sang runtime connection. Với Supabase pooler, username có dạng `lumina_app.PROJECT_REF`; giữ đúng host/port/database và dùng mật khẩu runtime. Lưu thông tin quản trị riêng, bỏ giá trị `INIT_*` khỏi môi trường chạy thường xuyên.

### Database đã có

Dùng runtime connection, đúng schema và tài khoản LUMINA hiện có. Tài khoản Supabase Dashboard không phải tài khoản đăng nhập web. Nếu có migration chưa áp dụng, sao lưu rồi dùng connection quản trị chạy:

```sh
npm run db:migrate
npm run db:role
```

Sau đó chuyển lại runtime connection và restart/redeploy. Không cần seed lại chỉ vì chuyển máy.

| Migration | Nội dung |
| --- | --- |
| [001_initial.sql](database/migrations/001_initial.sql) | Schema ban đầu: tài khoản, quyền, hàng hóa, kho, đơn, nhật ký |
| [002_customer_checkout.sql](database/migrations/002_customer_checkout.sql) | Dữ liệu phục vụ checkout của khách |
| [003_media_ownership.sql](database/migrations/003_media_ownership.sql) | Quyền sở hữu ảnh upload |
| [004_user_soft_delete.sql](database/migrations/004_user_soft_delete.sql) | Xóa mềm tài khoản, giải phóng username/email đã xóa |

Runner chỉ áp dụng migration chưa chạy và kiểm tra SHA-256 migration cũ. Khi đổi schema, thêm migration mới; giữ nguyên migration đã áp dụng.

### Dữ liệu thời trang mẫu

Trên database thử đã khởi tạo, có Admin Active hoặc Employee Active có quyền `order.create`, chạy:

```sh
npm run db:seed:fashion
```

Có thể chỉ định người tạo bằng `npm run db:seed:fashion -- --created-by 1`, thay `1` bằng ID đủ điều kiện. Script thêm 100 sản phẩm, 10 danh mục, 520 biến thể/tồn kho, 5 nhà cung cấp, 30 khách hàng, 60 đơn và 4 thông báo mô phỏng.

Script không tự migrate/tạo tài khoản, không yêu cầu `DEMO_MODE=true` và ghi vào đúng database/schema trong `.env`. Marker `lumina-fashion-demo-v1` giúp chạy lại trả `skipped: true`; không xóa marker để seed lại.

### Import SQLite cũ

```sh
npm run db:import -- PATH_TO_SQLITE
```

Thay `PATH_TO_SQLITE` bằng đường dẫn database LUMINA SQLite cũ, đặt trong dấu nháy nếu có khoảng trắng. Database đích phải trống ở các bảng được import; chạy import trước seed. Script chạy migration, nhập các bảng được hỗ trợ trong transaction, không nhập session/reset token. Sao chép ảnh riêng và thiết lập runtime role sau import.

## Chạy dự án

### Phát triển: hai terminal

Cấu hình `.env`:

```dotenv
NODE_ENV=development
PORT=3000
APP_ORIGIN=http://localhost:5173
ZERO_TRUST_ENABLED=false
DEMO_MODE=false
```

Terminal 1, backend:

```sh
npm run dev:server
```

Terminal 2, frontend:

```sh
npm run dev
```

Mở URL Vite in trong terminal, mặc định **http://127.0.0.1:5173**. Vite proxy `/api` và `/workspace/api` về `http://127.0.0.1:3000`. Nếu đổi cổng backend, cần đồng bộ target proxy trong `frontend/vite.config.ts`.

Local hỗ trợ `localhost` và `127.0.0.1`; cookie riêng theo hostname, nên giữ cùng hostname khi sử dụng. Dừng server bằng `Ctrl+C`; restart backend sau khi đổi `.env`.

### Bản build local: một terminal

Đặt `APP_ORIGIN=http://localhost:3000`, giữ `NODE_ENV=development` và `ZERO_TRUST_ENABLED=false` cho HTTP local:

```sh
npm run build
npm start
```

Mở **http://localhost:3000**. Node phục vụ frontend từ `frontend/dist/` và API. Sửa frontend cần build lại. `start` dùng `tsx`, nên môi trường chạy cần dependencies đầy đủ từ `npm ci`.

Khởi động server/build không tự migrate hoặc seed. Build local không tự chuyển sang cấu hình production.

### Kiểm tra sau khi chạy

1. Local: `http://localhost:3000/healthz` trả `{"status":"ok"}` khi kết nối DB thành công. Endpoint chỉ kiểm tra kết nối, không kiểm tra schema/quyền/Storage và không được khai báo rewrite trên Vercel.
2. `/api/bootstrap` trên origin giao diện trả JSON có `user: null` khi chưa đăng nhập.
3. Mở cửa hàng, đăng nhập và kiểm tra màn hình được cấp quyền.
4. Trên dữ liệu thử, kiểm tra ảnh và luồng đặt/xử lý đơn phù hợp với role.

## Hướng dẫn sử dụng

### Khách mua

1. Xem sản phẩm công khai, chọn sản phẩm và biến thể.
2. Đăng ký nếu chưa có tài khoản; chờ Admin duyệt rồi đăng nhập.
3. Thêm giỏ hàng, kiểm tra số lượng và thông tin giao hàng.
4. Xem báo giá và đặt COD; server kiểm tra giá, phí giao hàng và tồn kho.
5. Theo dõi tại Đơn của tôi; hủy khi trạng thái/điều kiện cho phép.

### Nhân viên và quản trị viên

Local khi tắt Zero Trust có thể đăng nhập trực tiếp bằng tài khoản nội bộ. Khi bật Zero Trust, vào `/workspace` qua origin được Access bảo vệ, xác thực Cloudflare Access rồi đăng nhập LUMINA bằng tài khoản Active có email khớp Access.

Employee thao tác sản phẩm, kho, đơn, khách hàng và thông báo theo quyền. Admin quản lý thêm tài khoản, phân quyền, nhà cung cấp, nhân viên, báo cáo và nhật ký.

### Vòng đời tài khoản

| Thao tác | Kết quả |
| --- | --- |
| Đăng ký công khai | Hồ sơ mới `Pending`, role `Guest` |
| Duyệt | Chuyển hồ sơ `Pending` sang `Active` |
| Khóa | Chuyển `Locked`, thu hồi session/reset token; giữ username/email |
| Xóa | Đặt `deleted_at`, chuyển `Disabled`, thu hồi session/reset token; giải phóng username/email |
| Đăng ký lại sau xóa | ID mới, thông tin/mật khẩu mới, chờ duyệt |

Xóa là xóa mềm tài khoản ứng dụng; đơn và nhật ký cũ tiếp tục gắn ID cũ. Hồ sơ đăng ký lại không kế thừa quyền, liên kết nhân viên, địa chỉ, đơn hoặc ảnh của tài khoản đã xóa. Admin không thể tự khóa/xóa tài khoản đang đăng nhập. Tài khoản Disabled chưa được xóa vẫn giữ username/email.

Sau khi có tài khoản xóa/đăng ký lại, tránh rollback riêng code về phiên bản chưa hỗ trợ `deleted_at`; cần kế hoạch khôi phục tương thích dữ liệu.

## API chính

API dùng cùng origin. Frontend chuyển sang `/workspace/api/*` tương ứng khi làm việc trong workspace có Zero Trust. Bảng mô tả nhóm endpoint; quyền và payload chi tiết xem [controller](backend/src/controllers/apiController.ts), [validation](backend/src/services/validation.ts) và các service.

| Method | Endpoint | Chức năng |
| --- | --- | --- |
| `GET` | `/api/bootstrap` | Trạng thái phiên, cấu hình công khai |
| `GET` | `/api/store/products`, `/api/store/products/:id` | Sản phẩm công khai |
| `GET` | `/api/store/policy`, `/api/store/media/:key` | Chính sách, ảnh sản phẩm công khai |
| `POST` | `/api/auth/login`, `/api/auth/register` | Đăng nhập, đăng ký |
| `POST` | `/api/auth/forgot`, `/api/auth/reset` | Yêu cầu/thực hiện đặt lại mật khẩu |
| `POST` | `/api/auth/logout`, `/api/auth/change-password` | Đăng xuất, đổi mật khẩu |
| `GET`, `PUT` | `/api/profile` | Đọc/cập nhật hồ sơ của mình |
| `GET` | `/api/checkout/address` | Thông tin giao hàng |
| `POST` | `/api/checkout/quote`, `/api/checkout` | Báo giá, đặt COD |
| `GET` | `/api/my-orders`, `/api/my-orders/:id` | Đơn thuộc tài khoản hiện tại |
| `POST` | `/api/my-orders/:id/cancel` | Hủy đơn cá nhân theo điều kiện |
| `GET`, `POST`, `PUT`, `DELETE` | `/api/products`, `/api/categories`, `/api/suppliers`, `/api/customers`, `/api/employees`, `/api/users` | Danh sách/tạo ở collection; chi tiết/sửa/xóa ở `/:id`, theo quyền |
| `POST` | `/api/products/:id/variants` | Tạo biến thể |
| `GET`, `POST` | `/api/inventory` | Xem/điều chỉnh tồn kho |
| `GET` | `/api/inventory/history` | Lịch sử kho |
| `GET`, `POST` | `/api/orders` | Danh sách/tạo đơn quản lý |
| `GET`, `PUT` | `/api/orders/:id` | Chi tiết/cập nhật đơn |
| `PUT` | `/api/orders/:id/items` | Sửa chi tiết đơn |
| `GET`, `PUT` | `/api/roles` | Xem/cập nhật phân quyền |
| `GET` | `/api/dashboard`, `/api/reports`, `/api/activity`, `/api/search` | Dashboard, báo cáo, nhật ký, tìm kiếm theo quyền |
| `GET`, `POST`, `PUT`, `DELETE` | `/api/notifications` và `/:id` | Thông báo theo quyền |
| `POST` | `/api/notifications/:id/read` | Đánh dấu đã đọc |
| `POST`, `GET` | `/api/upload`, `/api/media/:key` | Upload/đọc ảnh được phép |
| `GET` | `/workspace/api/zero-trust/verify` | Xác nhận session và danh tính IAP |

Session dùng cookie `lumina_session`; request ghi phải đáp ứng origin/CSRF tương ứng. Upload nhận multipart field `file`, chỉ chấp nhận PNG/JPEG hợp lệ tối đa 2 MiB. Tham khảo [API client](frontend/src/lib/client.ts) về cách gửi CSRF và xử lý lỗi IAP.

## Các lệnh có sẵn

### Phát triển và dữ liệu

| Lệnh | Mục đích |
| --- | --- |
| `npm ci` | Cài dependencies đúng lockfile |
| `npm run dev` / `npm run dev:server` | Chạy frontend/backend có watch |
| `npm run typecheck` | Kiểm tra kiểu TypeScript |
| `npm run build` | Typecheck rồi build frontend |
| `npm start` | Phục vụ API và frontend đã build |
| `npm run db:migrate` | Chạy migration bằng connection quản trị |
| `npm run db:seed` | Migration và khởi tạo roles/quyền/Admin |
| `npm run db:role` | Thiết lập runtime role và RLS |
| `npm run db:seed:fashion` | Thêm dữ liệu thời trang mẫu |
| `npm run db:import -- PATH_TO_SQLITE` | Import SQLite LUMINA cũ vào đích trống |
| `npm run worker:setup` | Chuẩn bị file secret local cho Worker/Vercel |
| `npm run worker:deploy` | Triển khai Worker theo cấu hình repository |

### Kiểm thử

| Lệnh | Phạm vi |
| --- | --- |
| `npm run test:embedded` | Build rồi chạy integration, checkout, accounts, security, OWASP, production, runtime role, Zero Trust trên DB tạm |
| `npm run test:accounts` | Backend tài khoản trên PGlite và UI tài khoản |
| `npm run test:checkout` / `npm run test:security` | Checkout/bảo mật trên DB tạm |
| `npm run test:owasp` / `npm run test:owasp-registration` | Recovery/session/token và phản hồi đăng ký chống dò tài khoản trên DB tạm |
| `npm run test:zero-trust:unit` | JWT/JWKS, policy, gate, routing, client, UI, Worker; không dùng DB |
| `npm run test:zero-trust` | Unit Zero Trust và dispatcher trên DB tạm |
| `npm run test:zero-trust:evidence` | Xuất log/manifest/hash vào `docs/zero-trust/evidence/2026-10-23/` |
| `npm run test:shopping` / `npm run test:storefront` | UI mua hàng/cửa hàng với API giả lập |
| `npm run test:navigation` / `npm run test:request-url` | Điều hướng/URL và origin |
| `npm run test:seed:fashion` | Dữ liệu mẫu trên DB tạm riêng |
| `npm run test:integration` / `npm run test:production` | Entry cấp thấp; cần tự chuẩn bị DB test dùng một lần và biến môi trường |

Không có script `npm test` chung. `test:zero-trust:evidence` sẽ tạo lại file trong `docs/` khi được chạy.

## Kiểm thử và CI

Các kiểm tra không dùng DB:

```sh
npm run typecheck
npm run test:zero-trust:unit
npm run test:shopping
npm run test:storefront
npm run test:navigation
npm run test:request-url
```

Bộ tích hợp và dữ liệu mẫu:

```sh
npm run test:embedded
npm run test:accounts
npm run test:seed:fashion
```

`test:embedded` đã gồm build/typecheck và backend accounts; `test:accounts` bổ sung UI tài khoản. Harness PGlite tạo DB tạm, không lấy cloud connection từ `.env`. Cổng DB mặc định `55432`, đổi bằng `TEST_PG_PORT`; fashion test dùng `55434`, đổi bằng `FASHION_TEST_PG_PORT`. Test HTTP cũng cần cổng local tương ứng đang trống.

UI test dùng jsdom/API giả lập. Kiểm thử local không thay thế kiểm chứng trình duyệt thật, TLS, SMTP, Storage và Cloudflare/Vercel sau deploy. Tránh chạy entry integration/production cấp thấp với database đang sử dụng.

Workflow [ci.yml](.github/workflows/ci.yml) hiện chạy khi push/pull request, dùng Node 24 với `npm ci`, `npm run typecheck` và `npm audit --audit-level=high`. Các suite DB/PGlite chưa được bật trong workflow hiện tại, cần chạy riêng khi xác minh thay đổi liên quan.

## Bảo mật và Zero Trust

- Mật khẩu băm PBKDF2; session phía server, cookie HttpOnly/SameSite và Secure khi qua HTTPS.
- Request ghi kiểm tra CSRF/origin; API/service kiểm tra quyền và phạm vi dữ liệu.
- Backend xác minh chữ ký, issuer, audience và thời hạn Access JWT; email Access của nhân viên phải khớp tài khoản LUMINA Active.
- IAP không thay thế session hoặc RBAC. Request ngoài policy cho phép bị từ chối khi bật Zero Trust; xem [zeroTrustPolicy.ts](backend/src/config/zeroTrustPolicy.ts).
- Runtime role giới hạn quyền, dùng RLS/transaction; Storage key chỉ ở server; ảnh upload được Sharp kiểm tra và mã hóa lại.
- Production bắt buộc HTTPS origin, SSL database, private Storage, `DEMO_MODE=false` và `ZERO_TRUST_ENABLED=true`; thiếu cấu hình bắt buộc làm khởi động thất bại.

Access và LUMINA có hai phiên đăng nhập riêng. Cookie Vercel không dùng chung với hostname Worker; cần đăng nhập LUMINA lại trên Worker. Đăng xuất LUMINA và đăng xuất Access cũng là hai thao tác riêng.

## Triển khai

Hướng dẫn dựa trên cấu hình trong repository, không xác nhận trạng thái dịch vụ thực tế. Xem [.env.vercel.example](.env.vercel.example), [vercel.json](vercel.json) và [wrangler.jsonc](cloudflare/lumina-zt-demo/wrangler.jsonc).

### 1. Database, Storage và Access

Áp dụng đủ migration, khởi tạo Admin nếu database mới, thiết lập runtime role/private bucket. Thực hiện lệnh quản trị trên máy thiết lập; cung cấp runtime connection cho Vercel.

Với mô hình `workers.dev` hiện có, bảo vệ toàn bộ hostname Worker bằng một ứng dụng Access, gồm `/workspace`, API và assets. Cấp quyền cho danh tính nhân viên; lấy issuer/AUD của đúng ứng dụng này để cấu hình backend. MFA được cấu hình tại Access/nhà cung cấp danh tính theo nhu cầu vận hành.

Chuẩn bị secret local:

```sh
npm run worker:setup
```

Script tạo/giữ secret trong `cloudflare/lumina-zt-demo/.dev.vars` và `.env.worker-vercel.local`; cả hai được Git bỏ qua. Secret phải giống trên Worker/Vercel. Script không tự xoay secret hiện có hoặc sửa `.env`.

### 2. Vercel

1. Import repository, chọn root `./`, Node.js `24.x`.
2. Theo `vercel.json`: install `npm ci`, build `npm run build`, output `frontend/dist`.
3. Nhập biến theo `.env.vercel.example`: runtime database, SSL/CA, Storage, phí giao hàng, liên hệ và SMTP nếu dùng.
4. Đặt `NODE_ENV=production`, `DEMO_MODE=false`, `ZERO_TRUST_ENABLED=true`, issuer/AUD đúng và shared secret.
5. Giữ `APP_ORIGIN` là Vercel upstream; đặt `WORKER_ORIGIN` là Worker origin. Deploy/redeploy sau khi đổi biến.

Không đưa connection quản trị hoặc mật khẩu `INIT_*` vào runtime Vercel. Build/request không tự migrate hoặc seed.

### 3. Cloudflare Worker

Cấu hình đi kèm dùng Worker `lumina-zt-demo`, upstream `https://lumina-web-wine.vercel.app`, public origin `https://lumina-zt-demo.phamquangvinh26122005.workers.dev`. Khi dùng project khác, đồng bộ `VERCEL_ORIGIN`, `PUBLIC_ORIGIN`, Access và biến backend; kiểm tra cả các origin mẫu trong script setup/file local được sinh ra.

Sau khi backend Vercel đã được cập nhật:

```sh
npx wrangler login
npm run worker:deploy
```

Lệnh cập nhật Worker theo tên trong `wrangler.jsonc` và nạp secret từ `.dev.vars`. Worker proxy API/assets, giữ origin trình duyệt và gửi thông tin proxy có secret. Backend chỉ tin origin proxy khi secret hợp lệ.

### 4. Kiểm chứng sau deploy

1. Vercel storefront cho khách xem sản phẩm và sử dụng luồng Guest.
2. Mở `/workspace` trên Worker bằng cửa sổ riêng tư; Access phải yêu cầu xác thực.
3. Đăng nhập LUMINA bằng Admin/Employee Active có email khớp Access; workspace verify trả `authenticated: true`.
4. Assets/API/ảnh nội bộ gọi cùng hostname Worker; thao tác ghi hợp lệ không lỗi CSRF.
5. Kiểm tra upload private Storage và email reset nếu đã cấu hình SMTP.
6. API nội bộ bị từ chối khi gọi thẳng không JWT hoặc dùng header proxy giả.

## Vận hành và xử lý lỗi

Sao lưu đúng database/schema và ảnh Storage/uploads trước migration/import hoặc thao tác dữ liệu lớn. Kiểm tra khôi phục trên môi trường thử. Nếu dùng chung Supabase project/schema, thao tác từ local cũng ghi trực tiếp vào dữ liệu chung.

| Hiện tượng | Cách xử lý |
| --- | --- |
| PowerShell chặn `npm.ps1` | Dùng `npm.cmd` hoặc CMD |
| Thiếu `package.json` / `.env` | Chạy từ root; `.env` cạnh `package.json`, không phải `.env.txt` |
| `npm ci` lỗi engine/lockfile | Node 24.x, manifest/lockfile cùng phiên bản |
| Frontend có, API `ECONNREFUSED` | Chạy backend, kiểm tra cổng và Vite proxy |
| `EADDRINUSE` | Dừng process chiếm cổng hoặc đổi cổng cùng cấu hình liên quan |
| `npm start` thiếu giao diện | Chạy `npm run build` trước |
| DB timeout / authentication failed | Kiểm tra host, port, project, role, mật khẩu đã URL-encode |
| Lỗi chứng chỉ DB | Cấu hình CA tin cậy bằng `DATABASE_CA_PEM`/`DATABASE_CA_FILE` |
| Healthz OK nhưng API lỗi bảng/quyền | Kiểm tra schema, migration và `db:role` |
| Thiếu cột `deleted_at` | Áp dụng migration 004 bằng runner trên đúng database |
| Đăng ký chưa đăng nhập được | Admin cần duyệt Pending thành Active |
| Khóa rồi không đăng ký trùng được | Khóa giữ username/email; xóa mềm mới giải phóng |
| Upload lỗi / ảnh không đọc được | Kiểm tra private bucket, server key, quyền ảnh, PNG/JPEG và giới hạn 2 MiB |
| Không nhận email reset | Kiểm tra SMTP hoặc liên hệ Admin |
| CSRF 403 local | Giữ hostname/origin nhất quán, development, proxy `changeOrigin:false`; đăng nhập lại |
| Production không khởi động | Kiểm tra Zero Trust, HTTPS, SSL DB, Storage và demo đã tắt |
| `IAP_TOKEN_INVALID` | Kiểm tra issuer/AUD của đúng ứng dụng Access |
| `IAP_IDENTITY_MISMATCH` | Email Access và LUMINA phải khớp |
| `PROXY_FORBIDDEN` | Kiểm tra shared secret và `WORKER_ORIGIN` |
| Worker 503 | Kiểm tra hai origin và secret đã deploy |
| Worker 502 khi redirect | Kiểm tra redirect/deployment protection tại upstream |
| PGlite không mở được cổng | Dừng process test cũ hoặc đổi `TEST_PG_PORT`/`FASHION_TEST_PG_PORT` |

## Security Monitoring v1

Chức năng dành cho Admin gồm tổng quan, sự kiện, cảnh báo, chi tiết bằng chứng/lịch sử, bộ lọc, phân trang, xuất CSV và đối soát thủ công. Backend sử dụng quyền `activity.view` để đọc/xuất và `role.manage` để xử lý cảnh báo/đối soát; Employee và Guest bị từ chối ở backend.

Thiết kế B giữ Activity Logs làm nguồn chuẩn cho sự kiện đăng nhập/quản trị; view `security_event_feed` hợp nhất với các quyết định bảo mật mới. Thu thập chỉ bao phủ backend, theo cơ chế best effort. Cloudflare Access/Device Posture/Gateway và Vercel CDN chưa được đồng bộ.

Mặc định cả `SECURITY_MONITORING_ENABLED` và `SECURITY_MONITORING_CAPTURE_ENABLED` đều tắt. Migration mới [005_security_monitoring.sql](database/migrations/005_security_monitoring.sql) và quyền runtime phải được kiểm tra trên môi trường riêng trước khi bật. `SECURITY_MONITORING_HMAC_KEY` chỉ thuộc backend, cần ít nhất32 byte ngẫu nhiên mã hóa base64url. Các file môi trường thực tế không được thay đổi trong Giai đoạn3.

| Lệnh | Phạm vi |
| --- | --- |
| `npm run test:security-monitoring:unit` | Chuẩn hóa, RBAC, route, retry/failure bằng pool giả; không database |
| `npm run test:security-monitoring:ui` | Giao diện với API giả trong jsdom |
| `npm run test:security-monitoring` | Database PostgreSQL WASM tạm cục bộ; fixtures TEST ONLY |
| `npm run test:security-monitoring:perf` |100.000 sự kiện và1.000 cảnh báo tổng hợp trên database tạm, in kết quả đo |
| `npm run test:security-monitoring:verification` | Ngưỡng/cooldown/workflow/export, quyền database, lifecycle/fault injection trên PGlite tạm |
| `npm run test:security-monitoring:migration` | Nâng cấp từ001–004 có dữ liệu cũ lên005 trong database WASM bộ nhớ |
| `npm run test:security-monitoring:browser` | Chrome/Edge headless cục bộ, HTTP loopback và DB ảo; không dùng Cloudflare thật |
| `npm run test:security-monitoring:stage4` | Chạy toàn bộ Giai đoạn4 tuần tự và lưu log/checksum/ảnh TEST ONLY |
| `npm run security:retention -- --help` | Xem cú pháp bảo trì; không kết nối database |

Trên PowerShell chặn `npm.ps1`, dùng `npm.cmd` thay `npm`. Bài kiểm tra embedded tự đặt kết nối loopback và không đọc `.env`. Script retention mặc định dry-run, nhưng vẫn kết nối database được cấu hình; chỉ chạy trên đích đã được cho phép. Thao tác xóa cần `--apply` cùng xác nhận schema/host/database và tài khoản bảo trì riêng.

Chi tiết: [Audit](docs/security-monitoring/01-project-audit.md), [Thiết kế v1 B](docs/security-monitoring/02-architecture-design.md), [Bàn giao Giai đoạn3](docs/security-monitoring/IMPLEMENTATION.md), [Báo cáo kiểm thử Giai đoạn4](docs/security-monitoring/03-test-report.md), [Hướng dẫn database thật](docs/security-monitoring/04-real-database-runbook.md), [Kế hoạch triển khai Giai đoạn5](docs/security-monitoring/05-deployment-plan.md). Giai đoạn4 đã kiểm tra trong phạm vi DB ảo/cục bộ; Supabase/Vercel/Cloudflare thật chưa được xác minh. Runbook và kế hoạch triển khai chưa được thực thi; Production cần vượt các gate và được yêu cầu rõ ràng trước thao tác thực tế. Thu thập best effort có thể mất sự kiện khi quá tải; xem số liệu thực nghiệm trong báo cáo.

## Đóng góp

1. Tạo branch và mô tả rõ vấn đề/phạm vi thay đổi.
2. Giao diện đặt trong `frontend/src/`, nghiệp vụ trong `backend/src/services/`, SQL trong `backend/src/models/`; dùng `shared/` cho phần dùng chung phù hợp.
3. Khi đổi schema, thêm migration mới và cập nhật quyền runtime khi cần.
4. Chạy typecheck/build và suite phù hợp; với tài liệu, kiểm tra lệnh, đường dẫn và liên kết.
5. Gửi pull request với hành vi thay đổi, cách kiểm chứng, yêu cầu migration/cấu hình nếu có.

Giữ lockfile đồng bộ khi đổi dependencies. Không commit `.env`, khóa, chứng chỉ, database dump, uploads, dependencies hoặc build output. Cập nhật README khi đổi cách cài đặt, cấu hình hoặc vận hành.

## Hỗ trợ và báo lỗi

Dùng kênh issue của repository nếu được bật hoặc liên hệ người quản lý dự án. Cung cấp phiên bản Node/npm, bước tái hiện, hành vi mong đợi/thực tế và log đã loại bỏ thông tin nhạy cảm.

Với lỗi bảo mật, gửi riêng cho người quản lý; không công khai secret, connection URL, session cookie, Access JWT hoặc dữ liệu cá nhân.

## Giấy phép

Repository hiện chưa có file `LICENSE`; `package.json` đặt `private: true`. Chưa có giấy phép mã nguồn mở được công bố trong repository. Liên hệ chủ sở hữu để xác nhận điều kiện sử dụng/phân phối lại.
