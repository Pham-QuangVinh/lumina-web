## ĐÁNH GIÁ HIỆU QUẢ TRIỂN KHAI KIẾN TRÚC ZERO TRUST CHO ỨNG DỤNG WEB LUMINA

### 1. Mục tiêu đánh giá

Đánh giá sự thay đổi trong cơ chế kiểm soát truy cập của ứng dụng Web LUMINA sau khi tích hợp kiến trúc Zero Trust sử dụng Cloudflare Access, Cloudflare Worker và cơ chế xác minh Access JWT tại backend.

### 2. Phương pháp thực hiện

Sử dụng hai phiên bản mã nguồn để đối chiếu:

- **Trước Zero Trust:** Commit `1796bdb`.
- **Sau Zero Trust:** Commit `4b9e6a0`.

Tiến hành phân tích khác biệt mã nguồn bằng Git, rà soát kiến trúc xử lý request và tổng hợp các kết quả kiểm thử offline cũng như những request bị từ chối trên môi trường Production.

### 3. Kết quả triển khai

Sau khi tích hợp Zero Trust, hệ thống đã bổ sung các thành phần bảo vệ gồm:

- Cloudflare Access cung cấp lớp kiểm soát truy cập Workspace và xác thực MFA.
- Cloudflare Worker đóng vai trò Reverse Proxy.
- Backend xác minh Access JWT thông qua JWKS.
- Zero Trust Gate phân loại và kiểm tra yêu cầu truy cập trước khi thực hiện transaction đối với các request bị từ chối ngay tại Gate.
- Chính sách phân loại API theo tài nguyên và phương thức HTTP.
- Cơ chế kiểm tra Worker Origin và Proxy Secret.

Các thành phần bảo mật hiện có như Session, RBAC và CSRF tiếp tục được duy trì.

### 4. Kết quả kiểm thử

Trong phạm vi kiểm thử đã thực hiện:

| Nhóm | Kết quả |
|---|---|
| E2–E6: Kiểm thử Zero Trust DB-free | 361/361 đạt kỳ vọng |
| E9.1: Direct Vercel Bypass | 5/5 PASS |
| E9.2: HTTP Header Spoofing | 5/5 PASS |
| E9.3: Worker Proxy Authentication | 5/5 PASS |
| E9.4: JWT Bypass | 5/5 PASS |
| E9.5: URL / Route Bypass offline | 12/12 PASS |

Các nhóm E2–E6 gồm cả các phép thử offline và những trường hợp kiểm tra trên Production; E9 có 20 request Production và 12 phép thử offline.

Những log kiểm thử lịch sử có sử dụng PGlite hoặc database được phân loại riêng, không cộng vào kết quả DB-free.

### 5. Đánh giá hiệu quả

Kết quả phân tích mã nguồn chứng minh hệ thống đã bổ sung nhiều lớp kiểm soát truy cập so với phiên bản baseline.

Các kết quả kiểm thử Production cho thấy những request thiếu Access JWT, JWT không hợp lệ và header giả mạo đều bị từ chối trong phạm vi các trường hợp đã thử.

Việc đặt Zero Trust Gate trước transaction giúp hệ thống từ chối sớm những request không đáp ứng điều kiện xác thực, thay vì để tất cả request đi tiếp vào tầng xử lý nghiệp vụ.

### 6. Giới hạn đánh giá

Chưa có dữ liệu thực nghiệm baseline đủ để định lượng tỷ lệ giảm tấn công trước và sau khi triển khai.

Các bài kiểm thử tích hợp liên quan Supabase, PostgreSQL, PGlite, session thực, RBAC và CSRF backend được hoãn đến giai đoạn cuối.

Ngoài ra, một số cấu hình như CSP và hành vi CORS của Cloudflare Access vẫn cần tiếp tục đánh giá.

### 7. Kết luận

Việc tích hợp Zero Trust đã mở rộng khả năng kiểm soát truy cập của LUMINA bằng cách bổ sung lớp xác thực danh tính bên ngoài ứng dụng, xác minh JWT và thực thi chính sách truy cập tại backend.

Các bằng chứng hiện có cho thấy hệ thống từ chối đúng những mẫu truy cập trái phép đã kiểm tra, đồng thời duy trì kiến trúc nghiệp vụ của ứng dụng.

Tuy nhiên, kết quả chưa đủ để khẳng định toàn bộ hệ thống an toàn tuyệt đối hoặc xác định phần trăm giảm tấn công. Việc đánh giá đầy đủ cần tiếp tục với các kiểm thử tích hợp và kịch bản đối chứng được kiểm soát.