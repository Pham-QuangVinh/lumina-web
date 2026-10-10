# Giỏ hàng và giao diện thanh toán

Trong Products, bấm biểu tượng giỏ hàng hoặc mở chi tiết sản phẩm rồi chọn **Thêm vào giỏ hàng**. Chọn size/màu và số lượng; vào **Giỏ hàng** từ sidebar hoặc thanh trên cùng để chỉnh số lượng, xóa sản phẩm và **Tiến hành thanh toán**.

Trang thanh toán cho phép nhập họ tên, email, điện thoại, địa chỉ, ghi chú và chọn thanh toán khi nhận hàng, chuyển khoản hoặc thẻ. **Xem lại thông tin thanh toán** chỉ hiển thị thông tin đã nhập. Không tạo đơn hàng, trừ tồn kho, thu tiền hay lưu thông tin giao hàng vào backend; không có thông báo giả rằng thanh toán thành công.

| Chức năng | Admin | Employee | Guest |
|---|---|---|---|
| Chọn biến thể và thêm sản phẩm Active còn hàng vào giỏ | Có | Có | Có |
| Chỉnh số lượng, xóa sản phẩm, xem tạm tính | Có | Có | Có |
| Nhập thông tin và xem trước thanh toán | Có | Có | Có |
| Xem số lượng tồn kho và dữ liệu nội bộ | Theo quyền hiện có | Theo quyền hiện có | Không |

Luồng mua hàng dùng quyền xem sản phẩm hiện có (`product.view`, mặc định được cấp cho cả ba role). Giỏ hàng và thanh toán không yêu cầu `order.create`, `order.view`, `inventory.view` hoặc quyền quản lý khách hàng. Quyền tạo/sửa/xóa sản phẩm và đơn hàng nghiệp vụ không thay đổi. Guest chỉ nhận thêm cờ `available` cho biến thể; số lượng tồn kho, ngưỡng tồn và giá vốn vẫn được ẩn.

Mỗi biến thể có một dòng trong giỏ, tối đa 99 sản phẩm. Thêm cùng biến thể sẽ gộp số lượng; size/màu khác tạo dòng riêng. Giá và trạng thái còn hàng được lấy từ chi tiết sản phẩm khi chọn thêm vào giỏ. Tạm tính dùng cùng công thức ở giỏ và thanh toán; phí giao hàng chưa tính. Đây là bản xem trước, chưa giữ hàng hoặc kiểm tra tồn kho cuối cùng để đặt đơn thật.

Giỏ lưu trong `sessionStorage`, riêng theo tài khoản và hostname, được giữ khi tải lại trong cùng tab. Thông tin giao hàng không được lưu trong storage. Khi đổi tài khoản sẽ hiển thị giỏ của tài khoản mới; đóng phiên trình duyệt có thể mất giỏ. Nếu trình duyệt chặn storage, giỏ vẫn hoạt động trong bộ nhớ nhưng không được giữ khi tải lại.

Kiểm tra tính thống nhất:

```bat
npm run test:shopping
npm run test:navigation
npm run test:embedded
```

Hai kiểm tra giao diện dùng API giả lập. `test:embedded` dùng PostgreSQL tạm trong bộ nhớ, không dùng `.env` hay database đang triển khai; xác minh ba role nhận cùng giá và trạng thái còn hàng, cùng các giới hạn dữ liệu và quyền hiện có.
