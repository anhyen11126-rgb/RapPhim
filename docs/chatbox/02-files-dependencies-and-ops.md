# Danh sách File Chatbox, Phụ thuộc Code Đồng đội & Vận hành

Tài liệu này liệt kê đầy đủ các file thuộc phạm vi chatbox, các điểm phụ thuộc sang code dùng chung của đồng đội, cùng hướng dẫn cấu hình và chạy kiểm thử.

---

## 1. Danh sách toàn bộ File Chatbox

### 1.1. Backend (29 file)

| Nhóm | Số lượng | Đường dẫn file |
|---|---|---|
| Routes | 1 | `backend/src/routes/aiRoutes.js` |
| Controllers | 2 | `backend/src/controllers/aiController.js`, `backend/src/controllers/aiCopilotController.js` |
| Models | 3 | `backend/src/models/AiConfig.js`, `backend/src/models/AiChatLog.js`, `backend/src/models/AiFeedback.js` |
| Orchestrator | 1 | `backend/src/services/aiService.js` |
| AI Submodules (`backend/src/services/ai/`) | 15 | `aiCopilotService.js`, `bookingLookupService.js`, `budgetPlannerService.js`, `cinemaContextService.js`, `dailyPromotionService.js`, `faqService.js`, `geminiService.js`, `intentService.js`, `pageContextService.js`, `pricingService.js`, `promptTemplate.js`, `responseBuilder.js`, `smartBookingService.js`, `tasteProfileService.js`, `timezoneUtils.js` |
| Automated Tests (`backend/test/`) | 7 | `chatbot-upgrade-and-sync.test.js`, `chatbot-step1-context-feedback.test.js`, `cskh-isolated.test.js`, `chatbot-step2-budget-seatmap.test.js`, `chatbot-step3-antispoiler-taste.test.js`, `chatbot-step4-admin-copilot.test.js`, `chatbot-step5-edge-coverage.test.js` |

*(Ghi chú: `backend/src/controllers/adminController.js` có 1 hàm admin dùng `ensureAiConfig` + tổng hợp `feedbackStats` cho trang quản lý Chatbot; CSKH tách riêng còn có `cskhChatRoutes.js`, `cskhChatController.js`, `cskhChatSecurity.js`, `CskhSecurityLog.js`.)*

### 1.2. Frontend (3 file)

- `frontend/src/components/chat/ChatWidget.jsx` — Khung chat khách hàng (`pageContext`, Smart Suggestions, AI Feedback Up/Down, `BudgetPlanRichCard` với Mini Seat Map & điều hướng `draftSeats`).
- `frontend/src/components/admin/AdminAiCopilotPanel.jsx` — Giao diện Admin AI Copilot 2 cột (khung chat phân tích + biểu đồ trực quan).
- `frontend/src/pages/admin/ChatbotManagePage.jsx` — Trang quản trị Chatbot AI (cấu hình, FAQ, thống kê Feedback, tab Admin AI Copilot).

### 1.3. Tài liệu bảo vệ (`docs/chatbox/` — 4 file)

- `docs/chatbox/01-architecture-and-security.md`
- `docs/chatbox/02-files-dependencies-and-ops.md`
- `docs/chatbox/03-demo-script-8-10min.md`
- `docs/chatbox/04-defense-qa.md`

---

## 2. Phụ thuộc vào Code Đồng đội (CHỈ ĐỌC / TÁI SỬ DỤNG)

Chatbox **không thay đổi schema** dùng chung và chỉ đọc dữ liệu hoặc gọi lại hàm tiện ích của hệ thống chính. Đồng đội cần lưu ý các điểm chạm sau khi chỉnh sửa:

### 2.1. Models MongoDB (Chỉ đọc — ngoại trừ tạo `SupportTicket` khi khách yêu cầu gặp nhân viên)

| Model đồng đội | File chatbox sử dụng | Trường chính được đọc / phụ thuộc |
|---|---|---|
| `Movie` | `cinemaContextService.js` | `_id`, `title`, `genre`, `duration`, `ageRating`, `description`, `status`, `releaseDate`, `posterUrl`, `director`, `cast`, `isArchived` |
| `Showtime` | `cinemaContextService.js`, `aiCopilotService.js` | `_id`, `movieId`, `roomId`, `roomName`, `roomType`, `startTime`, `price`, `status`, `cancelledAt`, `lifecycleStatus` |
| `ShowtimeSeat` | `cinemaContextService.js`, `smartBookingService.js`, `aiCopilotService.js` | `showtimeId`, `seatNumber`, `row`, `col`, `type`, `status` (`AVAILABLE`/`BOOKED`/`HOLDING`), `holdExpiresAt` |
| `Room` | `cinemaContextService.js`, `aiCopilotService.js` | `_id`, `name`, `roomType`, `totalSeats`, `status`, `features` |
| `Cinema` | `cinemaContextService.js` | `_id`, `name`, `address`, `openingHours`, `hotline`, `isActive` |
| `Booking` | `bookingLookupService.js`, `tasteProfileService.js`, `aiCopilotService.js` | `userId`, `bookingCode`, `status` (`PAID`/`CANCELLED`), `paymentStatus` (`VERIFIED`/`SIMULATED`), `totalAmount`, `seats`, `concessions`, `priceSnapshot`, `policySnapshot`, `showtimeId`, `movieId`, `movieTitle`, `createdAt` |
| `Concession` | `cinemaContextService.js` | `_id`, `name`, `price`, `description`, `isActive`, `stock` |
| `Promotion` | `cinemaContextService.js` | `title`, `code`, `discountPercent`, `discountAmount`, `endDate`, `isActive` |
| `Faq` | `cinemaContextService.js` | `question`, `answer`, `category`, `isActive` |
| `BookingPolicyConfig` | `cinemaContextService.js` | `salesLeadHours`, `cancelHoursBeforeShow`, `exchangeHoursBeforeShow` |
| `TicketPricingConfig` | `cinemaContextService.js` | Cấu hình giá theo ngày/giờ/định dạng phòng |
| `User`, `AdminUser` | `bookingLookupService.js` | `_id`, `name`, `email`, `role`, `tokenVersion` (xác thực JWT) |
| `SupportTicket` | `smartBookingService.js` | Tạo phiếu handoff khi khách đã đăng nhập chọn gặp nhân viên (`LIVE_AGENT`) |

### 2.2. Services, Utils, Controllers & Middleware dùng chung

| File đồng đội | Hàm / hằng chatbox import | Mục đích |
|---|---|---|
| `backend/src/middleware/authMiddleware.js` | `authenticateAdmin` | Bảo vệ `POST /api/ai/admin/copilot` |
| `backend/src/services/pricingConfigService.js` | `calculatePricesFromConfig` | Tính giá vé đồng bộ với cấu hình Admin |
| `backend/src/services/bookingPolicy.js` | `DEFAULT_BOOKING_POLICY` | Chính sách đổi/hủy mặc định (24 giờ) cho đơn cũ thiếu `policySnapshot` |
| `backend/src/utils/roomLayoutConfig.js` | `SEAT_GRID_CONFIG`, `resolvePricingFormatKey` | Vẽ Mini Seat Map & ánh xạ loại phòng tính giá |
| `backend/src/utils/statisticsUtils.js` | `countSeatsFromString` | Đếm số ghế khớp logic tách doanh thu `statisticsService.js` |
| `backend/src/services/reviewSummary.js` | `summarizeReviews`, `verifyMovieReviewAttendance` | Đọc điểm đánh giá phim đã xác thực |
| `backend/src/services/showtimeLifecycleService.js` | `businessDate`, `getEffectiveReleaseDate`, `getMovieReleaseStatus`, `isMovieInReleaseWindow` | Lọc phim & suất chiếu đúng kỳ phát hành |
| `backend/src/controllers/promotionController.js` | `resolveVoucher` | Kiểm tra mã giảm giá trong luồng đặt vé 6 bước |
| `backend/src/services/payment/paymentMode.js` | `checkoutMode` | Hiển thị đúng chế độ thanh toán hiện hành |

---

## 3. Cấu hình Môi trường (`backend/.env`)

Xem mẫu tại `backend/.env.example`. Các biến liên quan trực tiếp đến chatbox:

| Biến môi trường | Bắt buộc? | Mặc định / Hành vi |
|---|---|---|
| `MONGODB_URI` | Có | Kết nối MongoDB (`movietix_db` ở bản chính) |
| `JWT_SECRET` | Có | Xác thực JWT cho tra cứu vé, AI Feedback, Taste Profile và Admin Copilot |
| `GEMINI_API_KEY` | **Tùy chọn** | Nếu để trống hoặc bằng `your_gemini_api_key_here`, toàn bộ 18 intent nghiệp vụ + Admin Copilot vẫn chạy bình thường 100% bằng Rule + MongoDB; câu hỏi `UNKNOWN` trả lời trực tiếp bằng `DATABASE_RAG` |
| `GEMINI_MODEL` | Tùy chọn | Mặc định `gemini-2.0-flash` (tự động fallback `gemini-1.5-flash` nếu model mặc định lỗi) |

---

## 4. Hướng dẫn Chạy Kiểm thử & Build

### 4.1. Chạy toàn bộ bộ test Chatbox (7 file — **38 test**)

Chạy từ thư mục `backend/`:

```powershell
node --test test/chatbot-upgrade-and-sync.test.js test/chatbot-step1-context-feedback.test.js test/cskh-isolated.test.js test/chatbot-step2-budget-seatmap.test.js test/chatbot-step3-antispoiler-taste.test.js test/chatbot-step4-admin-copilot.test.js test/chatbot-step5-edge-coverage.test.js
```

Kết quả mong đợi: **38/38 PASS** (không cần `GEMINI_API_KEY`, dùng MongoDB replica set cô lập / mock context).

### 4.2. Chạy bộ test hồi quy Backend (`npm test`)

Chạy từ thư mục `backend/`:

```powershell
npm test
```

Kết quả mong đợi: **136/137 PASS**.
- **Lưu ý tồn đọng có sẵn**: 1 test thuộc phần đồng đội (`test/booking-and-admin.test.js:456` — `global concession catalog and tracked inventory work across nine rooms`, HTTP 409 `"Suất chiếu nằm ngoài đợt phát hành."`) đã fail từ trước khi triển khai chatbox và được giữ nguyên không can thiệp.

### 4.3. Kiểm tra Build Frontend

Chạy từ thư mục `frontend/`:

```powershell
npm run build
```

Kết quả mong đợi: Vite build thành công, không lỗi cú pháp/import.
