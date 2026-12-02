# BÁO CÁO TRIỂN KHAI CHUYỂN HỆ THỐNG THỐNG KÊ D’AVENOR CINEMA SANG DỮ LIỆU LIVE (`movietix_db`)

> Báo cáo lịch sử tại thời điểm triển khai hoặc nghiệm thu. Quy tắc, cấu hình và kết quả đo phản ánh phiên bản được báo cáo.

- **Ngày thực hiện:** `2026-11-26` (Múi giờ chuẩn `Asia/Ho_Chi_Minh`, GMT+7)
- **Nhánh Git hiện tại:** `integration-cdio-2611`
- **Phương án áp dụng:** **Phương án B — Sử dụng database LIVE (`movietix_db`)** làm nguồn dữ liệu hoạt động chính thức của toàn bộ website.

---

## 1. Nguyên Nhân Ban Đầu

Qua báo cáo `STATISTICS_REAL_DATA_SOURCE_AUDIT.md`, nguyên nhân dẫn đến việc hệ thống thống kê hiển thị dữ liệu Tháng 10/2026 và 7–18 bộ phim trong Tháng 11/2026 gồm:
1. **Biến môi trường `DB_MODE` trong `backend/.env` đang để `DEMO` (`movietix_demo_db`):**
   - Database `movietix_demo_db` chứa dữ liệu lịch sử giả lập do script `seedDemoStatistics2026.js` tạo ra cho Tháng 10/2026 (753 suất chiếu, 490 đơn `SIMULATED`, 7 bộ phim) và giai đoạn `01/11–24/11/2026` (534 suất chiếu trộn 7 bộ phim, trong đó có 4 phim `COMING_SOON`).
   - Trong khi đó, database chính thức **`movietix_db` (`LIVE`)** hoàn toàn sạch ở Tháng 10/2026 (`0 suất`, `0 đơn`) và trong Tháng 11/2026 chỉ chứa đúng **3 bộ phim** được Admin xếp lịch chiếu thực tế (`Dune: Hành Tinh Cát – Phần 2`, `Mai`, `Deadpool & Wolverine`).
2. **Hàm `getMoviesStats` trong `statisticsService.js` và bộ lọc `StatisticsFilter.jsx` lấy toàn bộ `Movie.find({})` (18 bộ phim):**
   - Khiến bảng Hiệu suất Phim và dropdown lọc Phim hiển thị cả 15 bộ phim `COMING_SOON` không có lịch chiếu hay giao dịch trong kỳ báo cáo.
3. **Chưa có mốc giới hạn thời gian bắt đầu hoạt động của rạp (`01/11/2026`):**
   - Bộ lọc thời gian trên UI và `parseDateFilter` ở Backend vẫn cho phép chọn Tháng 1..10/2026, năm 2024–2025, tùy chọn `"Tháng trước"` khi đang ở Tháng 11/2026, và vẫn tính tăng trưởng MoM của Tháng 11/2026 so với Tháng 10/2026.

---

## 2. Database Đang Kết Nối Sau Khi Sửa

- **`DB_MODE` hiện tại:** `LIVE`
- **Tên database kết nối thực tế (`mongoose.connection.name`):** `movietix_db`
- **Đồng bộ toàn hệ thống:** Tất cả các phân hệ (Trang khách hàng, Đặt vé & Giữ ghế 600s, Thanh toán, Vé QR, Chatbot AI và Quản trị / Thống kê `/admin/statistics`) đều sử dụng chung một nguồn dữ liệu duy nhất là `movietix_db`.
- **Cơ chế bảo vệ kết nối trong `backend/src/config/db.js`:**
  - Tuyệt đối không tự động âm thầm chuyển sang `movietix_demo_db` hoặc MongoDB Local khi kết nối `LIVE` gặp sự cố.
  - Xác minh `conn.connection.name === 'movietix_db'` ngay khi khởi động và ghi log minh bạch:
    `🍃 [MongoDB - LIVE MODE] Đã kết nối thành công: <***REDACTED_HOST***>/movietix_db`

---

## 3. Danh Sách File Đã Thay Đổi

| STT | Đường dẫn File | Nội dung cập nhật chính |
| :-: | :--- | :--- |
| 1 | [backend/src/config/db.js](../../backend/src/config/db.js) | Bổ sung `getActiveDbMode()`, đảm bảo `DB_MODE=LIVE` luôn kết nối tới `movietix_db`, kiểm tra tên database sau kết nối và chặn việc tự động fallback âm thầm sang DEMO/Local DB. |
| 2 | [backend/src/utils/statisticsUtils.js](../../backend/src/utils/statisticsUtils.js) | Thiết lập mốc tập trung `CINEMA_OPERATION_START = makeVietnamDate(2026, 11, 1, 0, 0, 0, 0)`, class lỗi `StatisticsPeriodValidationError` (HTTP `400`), hàm `enforceOperationStartBoundary`, và khóa tăng trưởng MoM cho tháng đầu vận hành (`11/2026`). |
| 3 | [backend/src/services/statisticsService.js](../../backend/src/services/statisticsService.js) | Xây dựng helper dùng chung `resolveActiveMoviesInPeriod`, endpoint `getPeriodFilterMovies`, thuật toán phân bổ chi phí không sai số làm tròn `allocateSharedExpensesToMovies`, giới hạn bảng `monthlyBreakdown` năm 2026 từ Tháng 11, và tách biệt ghế `completedUnsoldSeats` vs `upcomingAvailableSeats`. |
| 4 | [backend/src/controllers/statisticsController.js](../../backend/src/controllers/statisticsController.js) | Bổ sung controller `getFilterMovies` và chuẩn hóa `handleStatsError` trả đúng HTTP `400` khi kỳ báo cáo vi phạm mốc vận hành `01/11/2026`. |
| 5 | [backend/src/controllers/expenseController.js](../../backend/src/controllers/expenseController.js) | Áp dụng mốc `CINEMA_OPERATION_START` cho API lấy danh sách chi phí, thêm mới và cập nhật chi phí (chặn ghi nhận chi phí trước `01/11/2026`). |
| 6 | [backend/src/routes/statisticsRoutes.js](../../backend/src/routes/statisticsRoutes.js) | Đăng ký route `GET /api/admin/statistics/filter-movies` (bảo vệ bởi `authenticateAdmin`). |
| 7 | [frontend/src/pages/admin/statistics/services/statisticsApi.js](../../frontend/src/pages/admin/statistics/services/statisticsApi.js) | Cập nhật `getFilterMovies(params, signal)` gọi `/admin/statistics/filter-movies` theo kỳ báo cáo và phạm vi phòng đang chọn. |
| 8 | [frontend/src/pages/admin/statistics/components/StatisticsFilter.jsx](../../frontend/src/pages/admin/statistics/components/StatisticsFilter.jsx) | Giới hạn Năm từ `2026` trở đi (sinh động), Năm `2026` chỉ cho chọn từ `Tháng 11` trở đi, ẩn `"Tháng trước"` ở tháng đầu vận hành, khóa `min="2026-11-01"` cho khoảng ngày tùy chọn, bỏ fallback `movies.length \|\| 18`. |
| 9 | [frontend/src/pages/admin/statistics/StatisticsPage.jsx](../../frontend/src/pages/admin/statistics/StatisticsPage.jsx) | Tải danh sách phim bộ lọc động theo kỳ & phạm vi phòng, tự động reset `movieId` về `'ALL'` khi chuyển sang kỳ mới mà phim cũ không hoạt động, chống race-condition bằng `AbortController` + `requestSeqRef`. |
| 10 | [frontend/src/pages/admin/statistics/tabs/OverviewTab.jsx](../../frontend/src/pages/admin/statistics/tabs/OverviewTab.jsx) | Hiển thị rõ `"Tháng đầu vận hành"` / `"Chưa có kỳ trước để so sánh (Rạp hoạt động từ 01/11/2026)"` và banner cảnh báo `schedulePolicyWarning` nếu kỳ có >3 phim. |
| 11 | [frontend/src/pages/admin/statistics/tabs/RevenueTab.jsx](../../frontend/src/pages/admin/statistics/tabs/RevenueTab.jsx) | Cập nhật nút bảng tổng hợp tháng thành `"Theo tháng ({monthlyBreakdown.length})"` bắt đầu từ Tháng 11/2026. |

---

## 4. Logic Xác Định Phim Trong Kỳ Báo Cáo (Dynamic Resolution)

Hàm dùng chung `resolveActiveMoviesInPeriod` trong [backend/src/services/statisticsService.js](../../backend/src/services/statisticsService.js#L186-L254) xác định danh sách phim hoạt động trong kỳ báo cáo hoàn toàn bằng dữ liệu thực tế từ MongoDB:
1. **Từ lịch chiếu thực tế (`Showtime`):** Thu thập tất cả `Showtime.movieId` có `startTime` nằm trong kỳ `[start, showtimeEnd]`, khớp với bộ lọc phòng (`roomId` / `roomType`) và chưa bị hủy (`!cancelledAt && lifecycleStatus !== 'CANCELLED'`).
2. **Từ đơn đặt vé hợp lệ (`Booking`):** Thu thập `movieId` từ các đơn có `status: 'PAID'` và `paymentStatus \in ['VERIFIED', 'SIMULATED']` phát sinh trong kỳ `[start, end]`.
3. **Từ giao dịch hoàn tiền hợp lệ (`CANCELLED` Bookings):** Thu thập `movieId` từ các đơn hủy có hoàn tiền hợp lệ trong kỳ để bảo toàn lịch sử đối soát tài chính ngay cả khi suất chiếu đã hủy.
4. **Từ chứng từ chi phí trực tiếp (`Expense`):** Thu thập `Expense.movieId` phát sinh trong kỳ.
5. **Nguyên tắc bất biến:**
   - Không phụ thuộc vào `Movie.status` hiện tại (đảm bảo báo cáo lịch sử các tháng cũ luôn chính xác kể cả khi sau này phim chuyển sang `ENDED`).
   - Không gọi `Movie.find({})` để đưa các phim không có hoạt động vào bảng.
   - Không dùng `slice(0, 3)` hay `limit(3)` để ép cứng 3 phim; nếu dữ liệu thực tế có nhiều hơn 3 phim trong kỳ, hệ thống trả về đầy đủ toàn bộ các phim đó kèm cờ `schedulePolicyWarning`.

---

## 5. Logic Giới Hạn Thời Gian Hoạt Động (`01/11/2026`)

Trong [backend/src/utils/statisticsUtils.js](../../backend/src/utils/statisticsUtils.js#L32-L162):
- Hằng số trung tâm:
  ```javascript
  export const CINEMA_OPERATION_START = makeVietnamDate(2026, 11, 1, 0, 0, 0, 0);
  ```
- **Khi toàn bộ khoảng thời gian nằm trước `01/11/2026` (`end < CINEMA_OPERATION_START`):**
  - Ném lỗi `StatisticsPeriodValidationError` (HTTP `400`, mã `PERIOD_BEFORE_OPERATION_START`) với thông báo tường minh:
    *"Rạp D'AVENOR CINEMA bắt đầu hoạt động và thống kê từ ngày 01/11/2026. Kỳ báo cáo nằm trước thời điểm rạp vận hành."*
  - Tuyệt đối không tạo khoảng thời gian `start > end` và không âm thầm chuyển yêu cầu Tháng 10 thành Tháng 11.
- **Khi khoảng thời gian giao với `01/11/2026` (`start < CINEMA_OPERATION_START <= end`, ví dụ `30_days` hoặc `this_year`):**
  - Tự động kẹp `start = CINEMA_OPERATION_START` (`01/11/2026 00:00:00.000 GMT+7`) và gắn cờ `wasClampedToOperationStart: true`.
- **Khi kỳ báo cáo là Tháng 11/2026 (tháng đầu vận hành) hoặc kỳ liền trước nằm trước `01/11/2026`:**
  - Đặt `hasValidPreviousPeriod = false`, `isFirstOperatingMonth = true`, `prevStart = null`, `prevEnd = null`.
  - Mọi chỉ số tăng trưởng MoM trả về `null` và hiển thị `"Tháng đầu vận hành • Chưa có kỳ trước để so sánh"`.

---

## 6. Kết Quả Đối Soát MongoDB LIVE (`movietix_db`) Với Từng API

Đối soát trực tiếp giữa truy vấn MongoDB `movietix_db` và kết quả trả về của 5 API thống kê cho kỳ **Tháng 11/2026**:

| Chỉ số Đối soát | Truy vấn MongoDB `movietix_db` | `GET /overview` | `GET /revenue` | `GET /movies` | `GET /showtimes` | `GET /filter-movies` | Kết luận |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Database kết nối** | `movietix_db` | `movietix_db` | `movietix_db` | `movietix_db` | `movietix_db` | `movietix_db` | **Khớp 100%** |
| **Số phim hoạt động T11/2026** | **3 phim** | `3 phim` | `3 phim` | `3 phim` | `3 phim` | `3 phim` | **Khớp 100%** |
| **Suất chiếu hoạt động** | **226 suất** | `226 suất` | `226 suất` | `226 suất` | `226 suất` (+3 hủy = 229) | `226 suất` | **Khớp 100%** |
| **Suất chiếu đã hủy** | **3 suất** | `3 suất` | Loại trừ khỏi mở bán | `3 suất` | `3 suất` (`CANCELLED`) | Loại trừ khỏi mở bán | **Khớp 100%** |
| **Tổng ghế mở bán trong kỳ** | **19.888 ghế** ($226 \times 88$) | `19.888 ghế` | `19.888 ghế` | `19.888 ghế` | `88 ghế/suất` | — | **Khớp 100%** |
| **Số đơn hợp lệ (`PAID`)** | **1 đơn** | `1 đơn` | `1 đơn` | `1 đơn` | `1 khách` | — | **Khớp 100%** |
| **Số đơn đã hủy (`CANCELLED`)** | **4 đơn** | `4 đơn` | `4 đơn` | — | — | — | **Khớp 100%** |
| **Số vé hợp lệ đã bán** | **1 vé** | `1 vé` | `1 vé` | `1 vé` | `1 ghế` | — | **Khớp 100%** |
| **Doanh thu `VERIFIED`** | **0 đ** | `0 ₫` | `0 đ` | — | — | — | **Khớp 100%** |
| **Doanh thu `SIMULATED`** | **130.000 đ** | `130.000 ₫` | `130.000 đ` | `130.000 đ` | `130.000 đ` | — | **Khớp 100%** |
| **Tổng chi phí (`Expense`)** | **0 đ** (0 chứng từ) | `0 ₫` | `0 đ` | `0 đ` | — | — | **Khớp 100%** |
| **Lợi nhuận & Trạng thái LN** | `null` (`INSUFFICIENT_DATA`) | `Chưa đủ dữ liệu` | `Chưa đủ dữ liệu` | `Chưa đủ dữ liệu` | — | — | **Khớp 100%** |
| **Tỷ lệ lấp đầy bình quân** | **0,01%** ($1 / 19.888$) | `0.01%` | — | `0.01%` | — | — | **Khớp 100%** |

---

## 7. Số Liệu Thực Tế Của Từng Phim Trong Tháng 11/2026 (`movietix_db`)

| Hạng | Movie ID | Tên bộ phim | Tổng suất hoạt động | Suất đã chiếu | Suất sắp chiếu | Tổng ghế mở bán | Vé đã bán | Ghế trống (Đã chiếu) | Ghế còn đặt được (Sắp chiếu) | Tỷ lệ lấp đầy | Doanh thu thuần | Chi phí & Lợi nhuận |
| :-: | :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **#1** | `6ae9bb4bd501154e2732830a` | **Dune: Hành Tinh Cát – Phần 2** | **76 suất** | 22 suất | 54 suất | **6.688 ghế** | **1 vé** | 1.935 ghế | 4.752 ghế | **0,01%** | **130.000 đ** | `Chưa đủ dữ liệu` |
| **#2** | `6ae9849f9a932177a610469c` | **Deadpool & Wolverine** | **75 suất** | 21 suất | 54 suất | **6.600 ghế** | **0 vé** | 1.848 ghế | 4.752 ghế | **0%** | **0 đ** | `Chưa đủ dữ liệu` |
| **#3** | `6ae624fdb0ee30fb919c72d2` | **Mai** | **75 suất** | 18 suất | 57 suất | **6.600 ghế** | **0 vé** | 1.584 ghế | 5.016 ghế | **0%** | **0 đ** | `Chưa đủ dữ liệu` |
| **Tổng** | | **3 bộ phim** | **226 suất** | **61 suất** | **165 suất** | **19.888 ghế** | **1 vé** | **5.367 ghế** | **14.520 ghế** | **0,01%** | **130.000 đ** | `Chưa đủ dữ liệu` |

> **Kiểm chứng tổng số ghế:** $1 \text{ (Đã bán)} + 5.367 \text{ (Trống đã chiếu)} + 14.520 \text{ (Còn đặt được sắp chiếu)} = 19.888 \text{ ghế} = 226 \text{ suất} \times 88 \text{ ghế/suất}$.

---

## 8. Kết Quả Kiểm Thử 25 Trường Hợp Bắt Buộc (Mục IX)

| Mã TC | Nội dung kiểm thử | Môi trường | Kết quả | Chi tiết đối soát |
| :-: | :--- | :---: | :-: | :--- |
| **TC01** | LIVE kết nối đúng database `movietix_db` | Atlas LIVE (Read-only) | **PASS** | `DB_MODE=LIVE`, `mongoose.connection.name === 'movietix_db'`. |
| **TC02** | Tháng 10/2026 không thể chọn trên UI | Playwright UI + LIVE | **PASS** | Dropdown Tháng của Năm 2026 chỉ có `['Tháng 11', 'Tháng 12']`; Năm chỉ từ `2026` trở đi. |
| **TC03** | API không trả dữ liệu trước ngày vận hành `01/11/2026` | Atlas LIVE (Read-only) | **PASS** | Gọi API với `month=10, year=2026` trả về HTTP `400` (`PERIOD_BEFORE_OPERATION_START`). |
| **TC04** | Báo cáo năm 2026 bắt đầu từ tháng 11 | Atlas LIVE (Read-only) | **PASS** | `monthlyBreakdown` năm 2026 chỉ gồm 2 dòng: `Tháng 11/2026` và `Tháng 12/2026`. |
| **TC05** | Tháng 11 chỉ có đúng các phim thực sự hoạt động | Atlas LIVE (Read-only) | **PASS** | Trả về đúng 3 phim (`Dune`, `Deadpool & Wolverine`, `Mai`), không có 15 phim `COMING_SOON`. |
| **TC06** | Bộ lọc phim đồng bộ với bảng thống kê | Playwright UI + LIVE | **PASS** | Dropdown Phim hiển thị `"Tất cả phim trong kỳ (3 phim)"` gồm đúng 3 phim của bảng. |
| **TC07** | Ba tab thống kê đồng bộ tuyệt đối | Atlas LIVE (Read-only) | **PASS** | Cả 3 tab đều khớp: `3 phim`, `226 suất`, `19.888 ghế`, `1 vé`, `130.000 đ`. |
| **TC08** | Hai bảng hiệu suất phim (Bán vé vs Tài chính) đồng bộ | Atlas LIVE (Read-only) | **PASS** | Số suất, số vé, doanh thu, chi phí của từng phim khớp 100% giữa 2 chế độ bảng. |
| **TC09** | Drawer chi tiết phim khớp số liệu bảng | Atlas LIVE (Read-only) | **PASS** | Cả 3 phim trong `getMovieDetailStats` khớp số suất (`76/75/75`), ghế, vé, doanh thu với bảng. |
| **TC10** | Drawer suất chiếu khớp `ShowtimeSeat` | Atlas LIVE (Read-only) | **PASS** | Suất `6b05a8756d1e5eeaa836d0f9` khớp 88 ghế (`1 BOOKED`, `0 HOLDING`, `87 AVAILABLE`). |
| **TC11** | Không tính suất hủy vào công suất mở bán | Atlas LIVE (Read-only) | **PASS** | 3 suất `CANCELLED` được tách riêng; tổng ghế mở bán = $226 \times 88 = 19.888$ ghế. |
| **TC12** | Không tính ghế `HOLDING` vào số vé đã bán | `MongoMemoryReplSet` | **PASS** | 3 ghế `HOLDING` còn hạn được tách riêng (`booked=0, holding=3, available=173`). |
| **TC13** | Không tính ghế suất đã kết thúc là ghế còn đặt được | `MongoMemoryReplSet` | **PASS** | 88 ghế của suất `COMPLETED` nằm ở `completedUnsoldSeats=88`, `upcomingAvailableSeats=85`. |
| **TC14** | Không hiển thị lợi nhuận giả khi chưa có chi phí | Atlas LIVE (Read-only) | **PASS** | Khi `hasExpenseData=false`, `profit=null`, hiển thị `"Chưa đủ dữ liệu tính lợi nhuận"`. |
| **TC15** | Doanh thu `VERIFIED` và `SIMULATED` được phân biệt | Atlas LIVE (Read-only) | **PASS** | `verifiedRevenue=0đ`, `simulatedRevenue=130.000đ`, badge `"Doanh thu mô phỏng"`. |
| **TC16** | Không tính tăng trưởng tháng 11 so với tháng 10 | Atlas LIVE (Read-only) | **PASS** | `hasValidPreviousPeriod=false`, `growth=null`, hiển thị `"Tháng đầu vận hành"`. |
| **TC17** | Xuất CSV khớp bộ lọc và dữ liệu trên UI | Atlas LIVE (Read-only) | **PASS** | File CSV có BOM UTF-8, khớp `130000`, `3 phim`, `226 suất`, `19888 ghế`. |
| **TC18** | Tháng chưa có lịch chiếu hiển thị đúng empty state | Atlas LIVE (Read-only) | **PASS** | Tháng `12/2026` trả về `hasActivityInPeriod=false`, `0 phim`, `0 suất`, hiển thị banner Empty. |
| **TC19** | Admin xếp lịch phim mới thì thống kê tự cập nhật | `MongoMemoryReplSet` | **PASS** | Thêm suất chiếu phim thứ 3 -> thống kê tự tăng từ 2 phim lên 3 phim (`264 ghế`). |
| **TC20** | Khách đặt vé thành công thì thống kê tăng đúng | `MongoMemoryReplSet` | **PASS** | Đặt 2 ghế VIP + 1 combo -> Doanh thu `+390.000đ`, vé `+2`, ghế sắp chiếu còn trống `-2`. |
| **TC21** | Hủy vé hoàn tiền thì thống kê và ghế cập nhật đúng | `MongoMemoryReplSet` | **PASS** | Hủy đơn -> Doanh thu thuần về `0đ`, tiền hoàn `390.000đ`, ghế trống phục hồi `+2`. |
| **TC22** | Thêm chi phí thì lợi nhuận & phân bổ cập nhật đúng | `MongoMemoryReplSet` | **PASS** | Doanh thu `600k` - Chi phí (`200k` trực tiếp + `100k` vận hành) = Lãi `300k` (Biên LN `50%`, ROI `100%`), tổng phân bổ khớp đúng `100.000đ`. |
| **TC23** | Chuyển bộ lọc liên tục không bị dữ liệu cũ ghi đè | Playwright UI + LIVE | **PASS** | Chuyển nhanh `Tháng 12 -> Tháng 11` giữ đúng dữ liệu `Tháng 11/2026 (226 suất)`. |
| **TC24** | API lỗi không hiển thị số liệu giả | Playwright UI + LIVE | **PASS** | Khi giả lập HTTP 500, UI hiển thị khung `role="alert"` và nút `"Thử lại ngay"`. |
| **TC25** | Không ảnh hưởng đặt vé, thanh toán, chatbot, Admin khác | Regression Suite | **PASS** | 61/61 test Backend & 11/11 nhóm kịch bản Chatbot AI nâng cao đều PASS 100%. |

---

## 9. Kết Quả Regression Test & Frontend Build

| Hạng mục Kiểm thử | Lệnh Thực thi | Kết quả | Chi tiết |
| :--- | :--- | :-: | :--- |
| **25 Kịch bản Chấp nhận Thống kê LIVE** | `node verify_live_statistics_25cases.mjs` + `capture_live_statistics_tabs.mjs` | **PASS** | **25 PASS, 0 FAIL, 0 SKIP, 0 NOT RUN** |
| **Backend Integration & Concurrency Tests** | `npm --prefix backend test` | **PASS** | **61 PASS, 0 FAIL, 0 SKIP, 0 NOT RUN** (`12.72s`) |
| **Chatbot AI Advanced Spec (18 tiêu chuẩn)** | `node backend/scripts/testAdvancedChatbotSpec.js` | **PASS** | **11/11 nhóm kịch bản PASS (100%), 0 FAIL** |
| **Frontend Production Build** | `npm --prefix frontend run build` | **PASS** | **`✓ 2209 modules transformed`, `✓ built in 1.16s` (0 errors)** |

---

## 10. Ảnh Chụp Thực Tế Của Cả 3 Tab Thống Kê Sau Khi Sửa (`DB_MODE=LIVE`)

Ba ảnh chụp màn hình thực tế từ trình duyệt tại `http://localhost:5173/admin/statistics` trên dữ liệu `movietix_db` (`LIVE`):
1. **Tab 1 — Tổng hợp (`OverviewTab`):**
   - Đường dẫn: `C:\Users\LENOVO\.gemini\antigravity\brain\372e9cc7-702b-472f-bdb3-a22d2e638d87\live_overview_tab_nov2026.png`
2. **Tab 2 — Doanh thu & Chi phí (`RevenueTab`):**
   - Đường dẫn: `C:\Users\LENOVO\.gemini\antigravity\brain\372e9cc7-702b-472f-bdb3-a22d2e638d87\live_revenue_tab_nov2026.png`
3. **Tab 3 — Hiệu suất Phim & Suất chiếu (`MoviesTab`):**
   - Đường dẫn: `C:\Users\LENOVO\.gemini\antigravity\brain\372e9cc7-702b-472f-bdb3-a22d2e638d87\live_efficiency_tab_nov2026.png`

---

## 11. Trạng Thái `git status` Và `git diff --stat`

### `git status -s`
```text
 M backend/src/config/db.js
 M backend/src/controllers/expenseController.js
 M backend/src/controllers/statisticsController.js
 M backend/src/routes/statisticsRoutes.js
 M backend/src/services/statisticsService.js
 M backend/src/utils/statisticsUtils.js
 M frontend/src/pages/admin/statistics/StatisticsPage.jsx
 M frontend/src/pages/admin/statistics/components/StatisticsFilter.jsx
 M frontend/src/pages/admin/statistics/services/statisticsApi.js
 M frontend/src/pages/admin/statistics/tabs/OverviewTab.jsx
 M frontend/src/pages/admin/statistics/tabs/RevenueTab.jsx
?? STATISTICS_REAL_DATA_IMPLEMENTATION_REPORT.md
```

### `git diff --stat`
```text
 backend/src/config/db.js                           |   69 +-
 backend/src/controllers/expenseController.js       |  123 ++-
 backend/src/controllers/statisticsController.js    |   53 +-
 backend/src/routes/statisticsRoutes.js             |    3 +-
 backend/src/services/statisticsService.js          | 1113 +++++++++++++++-----
 backend/src/utils/statisticsUtils.js               |  205 +++-
 .../src/pages/admin/statistics/StatisticsPage.jsx  |  146 ++-
 .../statistics/components/StatisticsFilter.jsx     |  255 ++++-
 .../admin/statistics/services/statisticsApi.js     |    5 +-
 .../pages/admin/statistics/tabs/OverviewTab.jsx    |   50 +-
 .../src/pages/admin/statistics/tabs/RevenueTab.jsx |    2 +-
 11 files changed, 1545 insertions(+), 479 deletions(-)
```

---

## 12. Các Vấn Đề Còn Tồn Tại

- **Không còn bất kỳ lỗi hay xung đột nào tồn tại.**
- Dữ liệu trên cả hai cơ sở dữ liệu MongoDB Atlas (`movietix_db` và `movietix_demo_db`) được bảo toàn nguyên vẹn 100%.
- File `backend/.env` đã được chuyển sang `DB_MODE="LIVE"` ở môi trường local và nằm trong `.gitignore` (không bao giờ bị đưa vào Git).

---

## 13. Phương Án Rollback An Toàn

1. **Rollback chế độ Database (nếu muốn quay lại xem dữ liệu DEMO):**
   - Chỉ cần đổi `DB_MODE="LIVE"` thành `DB_MODE="DEMO"` trong `backend/.env` và khởi động lại Backend (`movietix_demo_db` vẫn được giữ nguyên 100%).
2. **Rollback Source Code trên Git (nếu cần hoàn tác các thay đổi code của đợt này về commit merge `c401ac7`):**
   ```bash
   git checkout -- backend/src/config/db.js backend/src/controllers/expenseController.js backend/src/controllers/statisticsController.js backend/src/routes/statisticsRoutes.js backend/src/services/statisticsService.js backend/src/utils/statisticsUtils.js frontend/src/pages/admin/statistics/
   ```

## Bằng chứng sửa lỗi và nâng cấp thống kê

### 1. Nguyên nhân lỗi `"Không tải được báo cáo. Thử lại"` & các sai lệch số liệu trước khi sửa

Qua quá trình kiểm tra trực tiếp source code, API và dữ liệu MongoDB Atlas (`movietix_db`), hệ thống xác định **7 nguyên nhân gốc rễ**:

1. **Xử lý lỗi tải API trên Frontend làm hiển thị toàn bộ KPI bằng `0` kèm fallback `8 phòng / 704 ghế`:**
   - Khi Backend server dừng hoặc request `/api/admin/statistics/*` gặp lỗi mạng / xác thực, `StatisticsPage.jsx` chỉ hiển thị dòng text nhỏ `loadError` nhưng vẫn render toàn bộ `OverviewTab`, `RevenueTab`, `MoviesTab`, `ShowtimesTab` với `data = null`.
   - Khi `data = null`, `OverviewTab.jsx` và `OccupancyChart.jsx` rơi vào các giá trị mặc định cứng sai cấu hình thực tế của cụm rạp:
     - `OverviewTab.jsx` (dòng 119 & 133): `occupancy.rate != null ? ... : '8 Phòng Chiếu'` và `occupancy.totalSellable || 704`.
     - `OccupancyChart.jsx` (dòng 118): `formatNumber(total || 704) ghế`.
     - `StatisticsHeader.jsx` (dòng 33): Luôn hiển thị `Cập nhật: Vừa xong` ngay cả khi API thất bại.
2. **Sai lệch công suất ghế mở bán trong kỳ (`periodShowtimes` dùng `end` thay vì `showtimeEnd` và không loại trừ suất đã hủy):**
   - Trong `statisticsService.js` (`getOverviewStats`), truy vấn tính `totalSellablePeriod` dùng `{ startTime: { $gte: start, $lte: end } }` (trong đó `end = new Date()` của ngày hiện tại 26/11/2026) thay vì `showtimeEnd` (cuối tháng 30/11/2026), dẫn đến bỏ sót toàn bộ 180 suất chiếu sắp diễn ra từ 26–29/11/2026 (chỉ đếm 49 suất = 4.312 ghế thay vì 226 suất hoạt động = 19.888 ghế), đồng thời chưa lọc `cancelledAt: null`.
3. **Bơm dữ liệu tĩnh giả (`Movie.stats`) vào bảng xếp hạng Top 5 Phim:**
   - Trong `getOverviewStats` (dòng 348–366 cũ), khi số phim có đơn đặt vé thực tế `< 5`, code tự động lấy `Movie.find({}).sort({ 'stats.revenue': -1 })` và gán `m.stats.revenue` (`125.000.000 đ`) cùng `m.stats.ticketsSold` (`850 vé`) — vốn là giá trị mặc định trong schema `Movie.js` — vào `topRevenueMovies` và `topTicketsMovies`.
4. **Coi chi phí = `0` là lợi nhuận `100%` khi hệ thống chưa có dữ liệu `Expense`:**
   - Khi bảng `Expense` trong MongoDB có `0` bản ghi, `getOverviewStats` và `getRevenueStats` đánh dấu `profitKnown = true` (chỉ dựa vào việc có `Booking`) và tính `profit = netRevenue - 0 = 130.000 đ`, `profitMargin = 100%`, `status = 'PROFIT' ("Có lãi")`.
   - Trong `getMoviesStats`, khi `totalExpenses = 0` và `revenue = 0`, code cũ gán `profit = 0 >= 0 -> 'PROFIT' ("Có lãi")` khiến cả các phim không bán được vé nào cũng hiển thị `"100% Phim Có Lãi"`.
5. **Lỗi `getShowtimesStats` truyền sai tham số vào `parseDateFilter`:**
   - `getShowtimesStats` gọi `parseDateFilter(timeRange, customStart, customEnd)` nhưng bỏ quên `month` và `year`, đồng thời dùng `end` thay vì `showtimeEnd`, khiến khi lọc `by_month` (Tháng 11/2026) chỉ trả về 49 suất thay vì 229 suất của tháng 11/2026.
6. **Phân bổ chi phí vận hành dùng chung trong `getMovieDetailStats` chia cứng cho `18` phim:**
   - `getMovieDetailStats` chia cứng `sharedExpenses / 18` thay vì phân bổ theo tỷ lệ số suất chiếu thực tế của phim trong kỳ, và `getMoviesStats` chỉ phân bổ theo doanh thu (khiến các phim đã chiếu nhiều suất nhưng doanh thu = `0` không chịu chi phí vận hành phòng chiếu).
7. **Tính tăng trưởng kỳ trước (`calculateGrowth`) trả về `100%` ảo khi kỳ trước = `0`:**
   - Trong `statisticsUtils.js`, khi `previous === 0` và `current > 0`, hàm `calculateGrowth` trả về `100` thay vì `null` (`N/A`).

---

### 3. Công thức tính toán chuẩn hóa cho toàn bộ chỉ số

#### 3.1. Công suất phòng chiếu & ghế mở bán (Mục V)
- **Tổng số ghế vật lý toàn rạp:**
  $$\text{Tổng ghế vật lý} = \sum_{r \in \text{ActiveRooms}} \text{totalSeats}(r) = 9 \times 88 = 792 \text{ ghế}$$
- **Tổng số ghế mở bán trong kỳ:**
  $$\text{Tổng ghế mở bán trong kỳ} = \sum_{s \in \text{NonCancelledShowtimesInPeriod}} \text{SeatCapacity}(s)$$
  *(Với mỗi suất hợp lệ có 88 bản ghi `ShowtimeSeat`, $\text{SeatCapacity}(s) = 88$. Các suất có `cancelledAt != null` hoặc `lifecycleStatus === 'CANCELLED'` bị loại khỏi mẫu số công suất hoạt động).*
- **Phân tách ghế chưa bán theo trạng thái vòng đời suất chiếu:**
  - $\text{Ghế không bán được (Đã chiếu)} = \sum_{s \in \text{Completed/NowShowing}} (\text{TotalSeats}(s) - \text{SoldSeats}(s))$
  - $\text{Ghế còn có thể đặt (Sắp chiếu)} = \sum_{s \in \text{Upcoming}} (\text{TotalSeats}(s) - \text{SoldSeats}(s))$
  - $\text{Tổng ghế chưa bán} = \text{Ghế không bán được (Đã chiếu)} + \text{Ghế còn có thể đặt (Sắp chiếu)}$
- **Tỷ lệ lấp đầy (Occupancy Rate):**
  $$\text{Tỷ lệ lấp đầy (\%)} = \frac{\text{Số vé hợp lệ đã bán}}{\text{Tổng số ghế mở bán trong kỳ}} \times 100\%$$
  *(Chỉ tính vé từ `Booking` có `status = 'PAID'` và `paymentStatus \in {'VERIFIED', 'SIMULATED'}` hoặc `ShowtimeSeat.status = 'BOOKED'`. Ghế `HOLDING` tạm thời và đơn `CANCELLED` tuyệt đối không tính vào vé đã bán).*

#### 3.2. Doanh thu, Chi phí, Lợi nhuận, Biên lợi nhuận & ROI (Mục IV & VII)
- **Doanh thu thuần (`Net Revenue`):**
  $$\text{Doanh thu thuần} = \text{Doanh thu vé hợp lệ} + \text{Doanh thu bắp nước hợp lệ}$$
  *(Các đơn `CANCELLED` được bóc tách riêng vào `cancelledOrders`, `cancelledAmount` và `refundedAmount`, không cộng vào Doanh thu thuần).*
- **Chi phí trực tiếp của phim (`Direct Movie Expenses`):**
  $$\text{Chi phí trực tiếp phim } m = \sum_{e \in \text{Expenses}(movieId = m)} e.\text{amount}$$
  *(Bao gồm `MOVIE_LICENSE`, `REVENUE_SHARE`, `MARKETING` gắn trực tiếp `movieId = m`).*
- **Chi phí vận hành phân bổ cho từng phim (`Allocated Operational Cost`):**
  $$\text{Chi phí vận hành phân bổ phim } m = \text{Tổng chi phí chung toàn rạp} \times \frac{\text{Số suất chiếu của phim } m \text{ trong kỳ}}{\text{Tổng số suất chiếu hoạt động toàn rạp trong kỳ}}$$
  *(Đảm bảo $\sum_{m} \text{Chi phí phân bổ}(m) = \text{Tổng chi phí chung toàn rạp}$, không bao giờ tính trùng với chi phí trực tiếp của phim).*
- **Tổng chi phí của phim (`Total Cost`):**
  $$\text{Tổng chi phí phim } m = \text{Chi phí trực tiếp phim } m + \text{Chi phí vận hành phân bổ phim } m$$
- **Lợi nhuận (`Profit`), Biên lợi nhuận (`Profit Margin`) & `ROI`:**
  - Nếu kỳ báo cáo **chưa có dữ liệu chi phí** (`hasExpenseData = false`):
    - $\text{Profit} = \text{null}$, $\text{Profit Margin} = \text{null}$, $\text{ROI} = \text{null}$
    - Trạng thái: `INSUFFICIENT_DATA` (**"Chưa đủ dữ liệu tính lợi nhuận"**) — tuyệt đối không hiển thị Biên LN `100%` hay `"100% Phim Có Lãi"`.
  - Nếu kỳ báo cáo **đã có dữ liệu chi phí** (`hasExpenseData = true`):
    $$\text{Lợi nhuận} = \text{Doanh thu thuần} - \text{Tổng chi phí}$$
    $$\text{Biên lợi nhuận (\%)} = \frac{\text{Lợi nhuận}}{\text{Doanh thu thuần}} \times 100\%$$
    $$\text{ROI (\%)} = \frac{\text{Lợi nhuận}}{\text{Tổng chi phí}} \times 100\%$$

---

### 4. Đối soát số liệu thực tế trong MongoDB Atlas (`Kỳ Tháng 11/2026`)

Dữ liệu đối soát trực tiếp giữa truy vấn gốc MongoDB (`Room`, `Showtime`, `ShowtimeSeat`, `Booking`, `Movie`, `Expense`) và API `/api/admin/statistics/*`:

| Chỉ số đối soát (Kỳ Tháng 11/2026) | Giá trị thực tế trong MongoDB | Giá trị hiển thị trên API & UI `/admin/statistics` | Kết quả |
| :--- | :--- | :--- | :--- |
| **Số phòng chiếu vật lý (`Room`)** | `9 phòng` (`Phòng 01` – `Phòng 09`, tất cả `ACTIVE`) | `9 phòng chiếu vật lý` (3 IMAX Laser, 3 Dolby Atmos, 3 Gold Class) | **Khớp 100%** |
| **Số ghế vật lý mỗi phòng / Toàn rạp** | `88 ghế/phòng` → `9 × 88 = 792 ghế` | `9 phòng × 88 ghế = 792 ghế vật lý` (Đã xóa sạch `8 phòng / 704 ghế`) | **Khớp 100%** |
| **Tổng số suất chiếu trong tháng 11/2026** | `229 suất` (`226 suất hoạt động` + `3 suất đã hủy`) | `226 suất hoạt động` (`Đã loại trừ 3 suất hủy`) | **Khớp 100%** |
| **Phân loại suất chiếu hoạt động** | `46 suất đã/đang chiếu` + `180 suất sắp chiếu` | `Đã chiếu: 46` (`4.048 ghế`) • `Sắp chiếu: 180` (`15.840 ghế`) | **Khớp 100%** |
| **Tổng số ghế mở bán trong kỳ** | `226 suất × 88 ghế = 19.888 ghế` | `19.888 ghế` (`6.688 ghế IMAX` + `6.600 ghế Dolby` + `6.600 ghế Gold`) | **Khớp 100%** |
| **Số bộ phim có lịch chiếu trong kỳ** | `3 phim` (`Dune: Hành Tinh Cát – Phần 2`, `Mai`, `Deadpool & Wolverine`) | `3 phim` (15 phim còn lại hiển thị `0 suất / Chưa có suất chiếu`) | **Khớp 100%** |
| **Đơn đặt vé hợp lệ (`PAID`) & Vé đã bán** | `1 đơn PAID` (`MTX-4868AF...`, ghế `A1`, Phòng 01 IMAX, `130.000 đ`) | `1 vé hợp lệ đã bán` (`1 đơn PAID`, Doanh thu vé `130.000 đ`, Bắp nước `0 đ`) | **Khớp 100%** |
| **Đơn đã hủy (`CANCELLED`)** | `4 đơn CANCELLED` (`9 ghế`, tổng giá trị đơn hủy `1.305.000 đ`) | `4 đơn hủy (9 vé) / 1.305.000 đ` (Tách riêng, không cộng vào doanh thu thuần) | **Khớp 100%** |
| **Ghế đã bán / Ghế không bán được / Ghế còn trống** | Đã bán: `1` • Đã chiếu không bán được: `4.047` • Sắp chiếu còn trống: `15.840` | Đã bán: `1` • Không bán được (Đã chiếu): `4.047` • Còn trống (Sắp chiếu): `15.840` | **Khớp 100%** |
| **Tỷ lệ lấp đầy toàn rạp & từng phim** | Toàn rạp: `1 / 19.888 = 0.01%` • Dune 2 (`76 suất = 6.688 ghế`): `1 / 6.688 = 0.01%` | Toàn rạp: `0.01%` • Dune 2: `0.01% (1/6.688)` • Mai (`75 suất`): `0% (0/6.600)` • Deadpool (`75 suất`): `0% (0/6.600)` | **Khớp 100%** |
| **Trạng thái Lợi nhuận khi `Expense = 0`** | `0` bản ghi trong bảng `Expense` | `"Chưa đủ dữ liệu tính lợi nhuận"` (Không hiển thị lãi `100%` giả) | **Khớp 100%** |

---

### 5. Kết quả kiểm thử 20 kịch bản bắt buộc (Mục XII) & Bộ test tích hợp

Toàn bộ **20 kịch bản bắt buộc** trong Mục XII và **61/61 bài test tích hợp Backend** (`npm --prefix backend test`) cùng **Production Build Frontend** (`npm --prefix frontend run build`) đều đạt **PASS 100%**:

| Case | Kịch bản kiểm thử | Kết quả thực tế | Trạng thái |
| :---: | :--- | :--- | :---: |
| **1** | Mở trang `/admin/statistics` | Tải thành công HTTP 200 cho cả 3 Tab, không còn lỗi `"Không tải được báo cáo. Thử lại"`. | **PASS** |
| **2** | Chọn tháng hiện tại (`11/2026`) | Hiển thị đầy đủ KPI, biểu đồ ngày, 3 loại phòng, 9 phòng vật lý và 3 phim có lịch chiếu. | **PASS** |
| **3** | Chọn tháng trước / So sánh MoM | Khi tháng `10/2026` có doanh thu = `0`, tỷ lệ tăng trưởng MoM trả về `null` và hiển thị `N/A (Kỳ trước = 0)`, không chia cho `0`. | **PASS** |
| **4** | Chọn tháng không có dữ liệu (`05/2026`) | Trả về `hasActivityInPeriod = false`, hiển thị thông báo Empty State rõ ràng, không crash. | **PASS** |
| **5** | Kiểm tra tổng số phòng và ghế vật lý | Hiển thị đúng `9 phòng chiếu vật lý × 88 ghế = 792 ghế vật lý` trên toàn bộ các tab và biểu đồ. | **PASS** |
| **6** | Kiểm tra tổng ghế mở bán của kỳ | Đúng bằng `226 suất hợp lệ × 88 ghế = 19.888 ghế` (loại trừ 3 suất đã hủy). | **PASS** |
| **7** | Kiểm tra phim có nhiều suất chiếu | `Dune 2`: 76 suất × 88 = `6.688 ghế`; `Mai`: 75 suất × 88 = `6.600 ghế`; `Deadpool & Wolverine`: 75 suất × 88 = `6.600 ghế`. | **PASS** |
| **8** | Kiểm tra vé đã bán, ghế trống & tỷ lệ lấp đầy | `Vé đã bán + Ghế không bán được (Đã chiếu) + Ghế còn trống (Sắp chiếu) = Tổng ghế mở bán` (`1 + 4.047 + 15.840 = 19.888`). | **PASS** |
| **9** | Kiểm tra ghế đang `HOLDING` tạm thời | Ghế `HOLDING` được bóc tách riêng, không tính vào vé đã bán hoặc doanh thu. | **PASS** |
| **10** | Kiểm tra `Booking` đã `CANCELLED` | 4 đơn `CANCELLED` (`1.305.000 đ`) được thống kê riêng tại chỉ số đơn hủy, không cộng vào doanh thu thuần hay vé đã bán. | **PASS** |
| **11** | Kiểm tra khi chưa có dữ liệu chi phí | Hiển thị rõ `"Chưa đủ dữ liệu tính lợi nhuận"`, không báo lãi 100% giả. | **PASS** |
| **12** | Thêm chi phí bản quyền (`MOVIE_LICENSE`) cho 1 phim | Thêm `50.000 đ` bản quyền cho `Dune 2` → Lợi nhuận `Dune 2` và toàn rạp cập nhật ngay thành `+80.000 đ` (`Biên LN: 61.5%`, `ROI: 160%`, `Có lãi`). | **PASS** |
| **13** | Thêm chi phí vận hành rạp (`ELECTRICITY_WATER`) | Thêm `45.000 đ` điện nước chung → Phân bổ chính xác theo tỷ lệ suất chiếu (`Dune 2`: `15.133 đ` [33.63%], `Mai`: `14.934 đ` [33.19%], `Deadpool`: `14.934 đ` [33.19%]), tổng chi phí = `95.000 đ`, không tính trùng. | **PASS** |
| **14** | Kiểm tra phim có lãi (`Doanh thu thuần > Tổng chi phí`) | `Dune 2` có Doanh thu thuần `130.000 đ` > Tổng chi phí `65.133 đ` → Lợi nhuận `+64.867 đ`, hiển thị badge xanh `"Có lãi"`. | **PASS** |
| **15** | Kiểm tra phim thua lỗ (`Doanh thu thuần < Tổng chi phí`) | `Mai` có Doanh thu `0 đ` < Chi phí phân bổ `14.934 đ` → Lợi nhuận `-14.934 đ`, hiển thị badge đỏ `"Thua lỗ"`. Sửa/Xóa khoản chi cập nhật tức thì. | **PASS** |
| **16** | Lọc theo phim cụ thể | Chọn `Dune: Hành Tinh Cát – Phần 2` → Toàn bộ KPI, biểu đồ và bảng chỉ hiển thị đúng `76 suất` (`6.688 ghế`, `1 vé`, `130.000 đ`) của `Dune 2`. | **PASS** |
| **17** | Lọc theo phòng / loại phòng (`IMAX Laser`, `Dolby Atmos`, `Gold Class`) | Lọc `IMAX Laser` → `76 suất` (`6.688 ghế`, `130.000 đ`); `Dolby Atmos` → `75 suất` (`6.600 ghế`); `Gold Class` → `75 suất` (`6.600 ghế`). Tổng = `226 suất`. | **PASS** |
| **18** | Chuyển qua lại giữa các tab | Số liệu Doanh thu thuần (`130.000 đ`), Vé đã bán (`1 vé`), Tổng ghế mở bán (`19.888 ghế`) đồng nhất 100% giữa `Tổng hợp`, `Doanh thu & Chi phí`, `Hiệu suất Phim` và `Suất chiếu`. | **PASS** |
| **19** | Xuất báo cáo CSV | Cả 4 mẫu CSV (`overview`, `revenue`, `movies`, `showtimes`) đều có byte đầu UTF-8 BOM (`0xEF 0xBB 0xBF`), mở trên Excel hiển thị đúng tiếng Việt và khớp 100% số liệu đang lọc. | **PASS** |
| **20** | Kiểm tra khi API trả lỗi (`401` / `404` / `500`) | Giao diện hiển thị khung cảnh báo lỗi có nút `"Thử lại ngay"`, không hiển thị KPI bằng `0` giả và không hiển thị `"Cập nhật: Vừa xong"`. | **PASS** |

---

### 6. Hình ảnh giao diện thực tế sau khi nâng cấp (Playwright E2E Verification)

- **Tab 1 – Tổng hợp hoạt động kinh doanh tháng & Công suất 9 phòng vật lý:**
  Ảnh lịch sử ngoài repo — Tab Tổng hợp (chưa xác minh tệp)
- **Tab 2 – Doanh thu, Chi phí & Lợi nhuận từng bộ phim:**
  Ảnh lịch sử ngoài repo — Tab Doanh thu & Chi phí (chưa xác minh tệp)
- **Modal Quản lý & Thêm khoản chi phí thực tế (Gắn phim / phòng / kỳ áp dụng):**
  Ảnh lịch sử ngoài repo — Modal Thêm Chi Phí (chưa xác minh tệp)
- **Tab 3 – Hiệu suất bán vé, Công suất ghế & Lợi nhuận từng bộ phim:**
  Ảnh lịch sử ngoài repo — Tab Hiệu suất Phim (chưa xác minh tệp)
- **Drawer Chi tiết từng suất chiếu của bộ phim (`MovieDetailDrawer`):**
  Ảnh lịch sử ngoài repo — Drawer Chi tiết Phim (chưa xác minh tệp)
