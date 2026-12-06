# Danh sách File Chatbox, Phụ thuộc Code Đồng đội & Vận hành

Tài liệu này liệt kê đầy đủ các file thuộc phạm vi chatbox, các điểm phụ thuộc sang code dùng chung của đồng đội, các lỗ hổng bảo trì phòng đã khắc phục sau merge, cùng hướng dẫn cấu hình và chạy kiểm thử.

---

## 1. Danh sách toàn bộ File Chatbox (Tổng: 40 file)

### 1.1. Backend (**32 file**)

| Nhóm | Số lượng | Đường dẫn file |
|---|---|---|
| Routes | 1 | `backend/src/routes/aiRoutes.js` |
| Controllers | 2 | `backend/src/controllers/aiController.js`, `backend/src/controllers/aiCopilotController.js` |
| Models | 3 | `backend/src/models/AiConfig.js`, `backend/src/models/AiChatLog.js`, `backend/src/models/AiFeedback.js` |
| Orchestrator | 1 | `backend/src/services/aiService.js` |
| AI Submodules (`backend/src/services/ai/`) | 17 | `aiCopilotService.js`, `bookingLookupService.js`, `budgetPlannerService.js`, `cinemaContextService.js`, `copilotInsightsHelper.js`, `copilotNumberGuard.js`, `dailyPromotionService.js`, `faqService.js`, `geminiService.js`, `intentService.js`, `pageContextService.js`, `pricingService.js`, `promptTemplate.js`, `responseBuilder.js`, `smartBookingService.js`, `tasteProfileService.js`, `timezoneUtils.js` |
| Automated Tests (`backend/test/`) | 8 | `chatbot-upgrade-and-sync.test.js`, `chatbot-step1-context-feedback.test.js`, `cskh-isolated.test.js`, `chatbot-step2-budget-seatmap.test.js`, `chatbot-step3-antispoiler-taste.test.js`, `chatbot-step4-admin-copilot.test.js`, `chatbot-step5-edge-coverage.test.js`, `chatbot-step6-copilot-analyst.test.js` |

*(Ghi chú: `backend/src/controllers/adminController.js` có 1 hàm admin dùng `ensureAiConfig` + tổng hợp `feedbackStats` cho trang quản lý Chatbot; CSKH tách riêng còn có `cskhChatRoutes.js`, `cskhChatController.js`, `cskhChatSecurity.js`, `CskhSecurityLog.js`.)*

### 1.2. Frontend (**4 file**)

- `frontend/public/aven-avatar.jpg` — Ảnh đại diện 1:1 của **Trợ lý AI AVEN**.
- `frontend/src/components/chat/ChatWidget.jsx` — Khung chat khách hàng (`pageContext`, AI Feedback 👍/👎, `BudgetPlanRichCard` với Mini Seat Map & điều hướng `draftSeats`, avatar AVEN; dãy chip Smart Suggestions phía trên ô nhập hiện **chủ ý ẩn** để khung chat gọn).
- `frontend/src/components/admin/AdminAiCopilotPanel.jsx` — Giao diện **Trợ lý AVEN (Admin Copilot)** 2 cột kiểu Messenger (khung chat nhớ ngữ cảnh + chip gợi ý tiếp theo + nhãn nguồn thân thiện; cột đồ thị cuộn độc lập gồm điểm đáng chú ý, 4 KPI, biểu đồ 4 khung giờ, cơ cấu doanh thu, top combo và Action Preview chỉ đọc).
- `frontend/src/pages/admin/ChatbotManagePage.jsx` — Trang quản trị Trợ lý AI mặc định mở thẳng **Trợ lý AVEN (AI Copilot)**; 3 công cụ phụ (`Cấu hình & FAQ`, `Kiểm thử phản hồi`, `Lịch sử & Thống kê`) thu gọn thành 3 icon trên thanh Header.

### 1.3. Tài liệu bảo vệ (`docs/chatbox/` — **4 file**)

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
| `Showtime` | `cinemaContextService.js`, `aiCopilotService.js` | `_id`, `movieId`, `roomId`, `roomName`, `roomType`, `startTime`, `endTime`, `cleaningMinutes`, `cleaningEndTime`, `price`, `status`, `isLocked`, `cancelledAt`, `lifecycleStatus`, `replacesShowtimeId` |
| `ShowtimeSeat` | `cinemaContextService.js`, `smartBookingService.js`, `aiCopilotService.js` | `showtimeId`, `seatNumber`, `row`, `col`, `type`, `status` (`AVAILABLE`/`BOOKED`/`HOLDING`), `holdExpiresAt` |
| `Room` | `cinemaContextService.js`, `aiCopilotService.js` | `_id`, `name`, `roomType`, `formatFeature`, `totalSeats`, `status` (`ACTIVE`/`MAINTENANCE`), `maintenance` (`startTime`, `endTime`, `reason`) |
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
| `backend/src/services/roomMaintenance.js` | `roomUnavailable` | Kiểm tra phòng `MAINTENANCE` hoặc cửa sổ `Room.maintenance.startTime` (không sửa file này) |
| `backend/src/services/showtimeLifecycleService.js` | `computeShowtimeLifecycle` | Tính `cleaningEndTime` đồng bộ khi kiểm tra cửa sổ bảo trì |
| `backend/src/services/bookingPolicy.js` | `DEFAULT_BOOKING_POLICY`, `businessDate`, `getEffectiveReleaseDate`, `getMovieReleaseStatus`, `isMovieInReleaseWindow`, `isMoviePublic`, `startsAfterPublicMonth`, `bookingOpenTime`, `getBookingPolicy` | Lọc phim/suất đúng kỳ phát hành & hạn đổi/hủy mặc định (24 giờ) |
| `backend/src/services/pricingConfigService.js` | `calculatePricesFromConfig`, `ensurePricingConfig` | Tính giá vé đồng bộ với cấu hình Admin |
| `backend/src/utils/roomLayoutConfig.js` | `SEAT_GRID_CONFIG`, `resolvePricingFormatKey`, `resolveCanonicalRoomType` | Vẽ Mini Seat Map & ánh xạ loại phòng tính giá |
| `backend/src/utils/statisticsUtils.js` | `countSeatsFromString` | Đếm số ghế khớp logic tách doanh thu `statisticsService.js` |
| `backend/src/services/reviewSummary.js` | `summarizeReviews`, `verifyMovieReviewAttendance` | Đọc điểm đánh giá phim đã xác thực |
| `backend/src/controllers/promotionController.js` | `resolveVoucher` | Kiểm tra mã giảm giá trong luồng đặt vé 6 bước |
| `backend/src/services/payment/paymentMode.js` | `checkoutMode` | Hiển thị đúng chế độ thanh toán hiện hành |

### 2.3. 3 Lỗ hổng bảo trì phòng đã phát hiện & khắc phục sau khi merge tính năng chuyển/bảo trì phòng

1. **`cinemaContextService.js` (`c2d8782`)**: bổ sung populate `Room.maintenance` và gọi `roomUnavailable(...)` cùng `computeShowtimeLifecycle(...)` để gắn `isRoomUnavailable: true` và chặn `bookingLink = null` kể cả khi phòng `ACTIVE` nhưng có lịch `maintenance.startTime` chồng suất chiếu (Test 7 trong `chatbot-step5-edge-coverage.test.js`).
2. **`budgetPlannerService.js` (`5befda7`)**: bổ sung kiểm tra phòng thủ `!showtime.isRoomUnavailable && showtime.bookingLink !== null` ở cả `collectCandidates` và `evaluateShowtimeCandidate` để Budget Planner không bao giờ gợi ý suất trong phòng bảo trì (Test 8 trong `chatbot-step5-edge-coverage.test.js`).
3. **`aiCopilotService.js` (`c615be5`)**: loại bỏ các suất **sắp chiếu** có `booked === 0` nằm trong phòng `MAINTENANCE` hoặc cửa sổ `Room.maintenance` khỏi mẫu số `sellableSeats` khi tính tỷ lệ lấp đầy (Test 6 trong `chatbot-step4-admin-copilot.test.js`).

---

## 3. Cấu hình Môi trường (`backend/.env`)

Xem mẫu tại `backend/.env.example`. Các biến liên quan trực tiếp đến chatbox:

| Biến môi trường | Bắt buộc? | Mặc định / Hành vi |
|---|---|---|
| `MONGODB_URI` | Có | Kết nối MongoDB (`movietix_db` ở bản chính) |
| `JWT_SECRET` | Có | Xác thực JWT cho tra cứu vé, AI Feedback, Taste Profile và Admin Copilot |
| `GEMINI_API_KEY` | **Tùy chọn** | Nếu để trống hoặc bằng `your_gemini_api_key_here`, toàn bộ 18 intent nghiệp vụ khách hàng + Admin Copilot vẫn chạy bình thường 100% bằng Rule + MongoDB; câu hỏi `UNKNOWN` trả lời trực tiếp bằng `DATABASE_RAG` |
| `GEMINI_MODEL` | Tùy chọn | Mặc định `gemini-2.0-flash` (tự động fallback `gemini-1.5-flash` nếu model mặc định lỗi) |

---

## 4. Hướng dẫn Chạy Kiểm thử & Build

*(Lưu ý: chạy tuần tự từng lệnh, không chạy đồng thời `node --test` chatbox và `npm test` để tránh tranh chấp port `MongoMemoryReplSet`.)*

### 4.1. Chạy toàn bộ bộ test Chatbox (**8 file — 52 test**)

Chạy từ thư mục `backend/`:

```powershell
node --test test/chatbot-upgrade-and-sync.test.js test/chatbot-step1-context-feedback.test.js test/cskh-isolated.test.js test/chatbot-step2-budget-seatmap.test.js test/chatbot-step3-antispoiler-taste.test.js test/chatbot-step4-admin-copilot.test.js test/chatbot-step5-edge-coverage.test.js test/chatbot-step6-copilot-analyst.test.js
```

Kết quả mong đợi: **52/52 PASS (0 FAIL)** (không cần `GEMINI_API_KEY`, dùng MongoDB replica set cô lập / mock context).

### 4.2. Chạy bộ test hồi quy Backend (`npm test` — **11 file — 142 test**)

Chạy từ thư mục `backend/`:

```powershell
npm test
```

Kết quả mong đợi: **142/142 PASS (0 FAIL)**.

### 4.3. Kiểm tra Build Frontend

Chạy từ thư mục `frontend/`:

```powershell
npm run build
```

Kết quả mong đợi: Vite build thành công, không lỗi cú pháp/import.
