# Cloudflare Zero Trust — LUMINA

Mã tích hợp cập nhật ngày 23/10/2026, Asia/Saigon. Đã chuẩn bị backend, frontend, routing Vercel và kiểm thử cục bộ. Việc tạo ứng dụng Access, DNS, IdP/MFA và deploy trên tài khoản thật chưa được thực hiện trong workspace này.

- [Cài đặt Cloudflare và Vercel](CLOUDFLARE_VERCEL_SETUP.md)
- [Kiến trúc, session và giới hạn](ARCHITECTURE.md)
- [Ma trận API và quyền](ACCESS_MATRIX.md)
- [Bằng chứng kiểm thử](evidence/2026-10-23/README.md)
- [Mốc Giai đoạn 1](STAGE_1_IAP_GATE.md), [kiểm kê ban đầu](ASSET_IDENTITY_INVENTORY.md)

Điểm vào nhân viên là `/workspace`; API và ảnh riêng dùng `/workspace/api/*`. Khách mua tiếp tục dùng storefront và `/api/*`. Backend vẫn bắt buộc IAP đối với API quản lý và kiểm tra session/quyền tại origin.

Hiện dùng Worker `lumina-zt-demo.phamquangvinh26122005.workers.dev` làm reverse proxy tới `lumina-web-wine.vercel.app`, không cần domain riêng. Xem hướng dẫn đầu tiên để deploy Worker và khai báo secret/origin trên Vercel.
