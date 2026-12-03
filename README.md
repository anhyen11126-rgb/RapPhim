# D’AVENOR CINEMA

Ứng dụng đặt vé và quản lý rạp chiếu phim. Frontend dùng React, Vite và Axios. Backend dùng Node.js, Express và Mongoose với MongoDB.

## Rạp và đặt vé

- Cinema Flagship có 9 phòng, gồm 3 IMAX Laser, 3 Dolby Atmos và 3 Gold Class. Mỗi phòng có 88 ghế, với hai hạng STANDARD và VIP PRIME (mã `VIP` trong dữ liệu).
- Chọn ghế không tạo khóa giữ ghế tạm. Backend tính giá và kiểm tra ghế khi checkout, sau đó dùng transaction để lưu đơn và cập nhật ghế.
- Backend mở bán suất chưa bắt đầu trong cửa sổ do Admin cấu hình, mặc định 72 giờ. Suất tháng sau có thể mở bán nếu nằm trong cửa sổ và đúng kỳ phát hành của phim. Hạn hủy/đổi mặc định 24 giờ và được lưu theo đơn.
- OTP qua email dùng Brevo.
- Bản CDIO được phê duyệt dùng checkout `SIMULATED`. Đơn và doanh thu mô phỏng có phân loại riêng với giao dịch đã xác minh. VNPay Sandbox dùng môi trường và database riêng.

## Chạy dự án trên máy phát triển

Dùng Node.js 24. Từ thư mục gốc, cài dependency và thiết lập Git hook của repo.

```sh
npm ci --prefix backend
npm ci --prefix frontend
git config --local core.hooksPath .githooks
```

Dùng [backend/.env.example](backend/.env.example) để đối chiếu cấu hình backend. Cung cấp `MONGODB_URI` và `JWT_SECRET` qua cấu hình cục bộ của backend. Để gửi OTP, đặt `BREVO_API_KEY` và `BREVO_SENDER_EMAIL` với địa chỉ gửi đã xác minh. Giữ toàn bộ giá trị thông tin xác thực ngoài Git.

Lệnh chạy chung dành cho bản CDIO đã được duyệt. Nó kiểm tra backend ở chế độ `LIVE`, database `movietix_db` và checkout `SIMULATED`. Cấu hình cục bộ tương ứng dùng `DB_MODE=LIVE`, `PAYMENT_MODE=simulated` và `BOOKING_SIMULATION_ENABLED=true`.

```sh
npm run dev
```

Mở frontend tại `http://localhost:5173`. Kiểm tra backend và kết nối database tại `http://localhost:5000/api/health`. Khi cần chạy riêng, dùng `npm run dev` trong từng thư mục `backend/` và `frontend/`. Frontend mặc định gọi `http://localhost:5000/api` và đọc `VITE_API_URL` khi cần trỏ đến API khác.

## Tài liệu

- [Quy tắc làm việc và kiểm thử](AGENTS.md)
- [Xác minh Admin](docs/admin-verification.md)
- [Báo cáo tích hợp nhánh](docs/MERGE_INTEGRATION_REPORT.md)
- [Báo cáo triển khai và nghiệm thu](docs/reports/)

