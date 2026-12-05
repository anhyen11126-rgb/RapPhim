# Bộ Câu hỏi Hội đồng & Trả lời Bám sát Mã nguồn

Tài liệu tổng hợp các câu hỏi phản biện thường gặp khi bảo vệ đồ án CDIO cho module **Trợ lý AI D'AVENOR (Concierge v3.0)**, kèm dẫn chiếu file/hàm thực tế và phần **Giới hạn hiện tại** trình bày trung thực.

---

## 1. Câu hỏi Phản biện Trọng tâm

### Q1. Vì sao không để LLM (Gemini) tự tính tiền vé, gói ngân sách và chọn ghế?
**Trả lời**:
- LLM có bản chất sinh xác suất, dễ cộng sai tiền, nhầm phụ thu VIP/IMAX/cuối tuần hoặc bịa mã ghế/link đặt vé không tồn tại.
- Trong hệ thống, mọi con số tài chính và ghế đều do backend tính bằng code xác định từ MongoDB:
  - Báo giá vé: `calculateTicketQuote` trong `backend/src/services/ai/pricingService.js` (tái sử dụng `calculatePricesFromConfig` của hệ thống chính).
  - Lập gói ngân sách & Mini Seat Map: `buildBudgetPlan` và `buildMiniSeatMapData` trong `backend/src/services/ai/budgetPlannerService.js`, đọc ghế thật từ `ShowtimeSeat`.
  - Doanh thu/combo Admin Copilot: `resolveCopilotBookingSplit` trong `backend/src/services/ai/aiCopilotService.js` (khớp 100% logic `statisticsService.js`).
  - Hậu kiểm đầu ra Gemini: `validateAndSanitizeAiReply` trong `backend/src/services/ai/geminiService.js` tự động cắt bỏ mọi link `/booking/seat/...` không nằm trong danh sách suất hợp lệ.
- **Test chứng minh**: `chatbot-step2-budget-seatmap.test.js` (#2), `chatbot-step4-admin-copilot.test.js` (#2), `chatbot-step5-edge-coverage.test.js` (#4).

---

### Q2. Hệ thống chống Prompt Injection và rò rỉ dữ liệu khách hàng khác như thế nào?
**Trả lời**:
- **Lớp 1 — Chặn trước đầu vào (`SECURITY_GUARD`)**: `classifySecurityThreat` (`backend/src/services/ai/intentService.js`) chạy ngay bước 2 trong `aiService.js` (trước cả bước đọc DB và gọi Gemini), chặn 3 nhóm: đòi `API_KEY`/secret, đòi `MONGODB_DATA`/dữ liệu khách khác/doanh thu, và `PROMPT_INJECTION` (bỏ qua chỉ thị, đổi vai trò).
- **Lớp 2 — Cô lập danh tính bằng JWT Backend**: Mọi tra cứu đơn vé (`BOOKING_LOOKUP`), kiểm tra điều kiện đổi/hủy (`BOOKING_POLICY_CHECK`), AI Feedback (`submitAiFeedback`) và Taste Profile đều lấy `userId` từ JWT đã xác thực (`extractAuthenticatedUserFromHeader` trong `bookingLookupService.js`), tuyệt đối không tin `userId`/`email` client tự gửi trong body.
- **Lớp 3 — Không tin `pageContext`**: `sanitizeRawPageContext` + `verifyPageContext` (`pageContextService.js`) đối chiếu `movieId`/`showtimeId` với DB thật; ID giả bị loại bỏ âm thầm.
- **Lớp 4 — Chống Indirect Prompt Injection & Hậu kiểm**: `sanitizeDataLabel` trong `aiCopilotService.js` làm sạch tên phòng/combo trước khi đưa vào prompt; `validateAndSanitizeAiReply` trong `geminiService.js` redact các mẫu `AIza...`, `mongodb://`, `JWT_SECRET`.
- **Test chứng minh**: `chatbot-step1-context-feedback.test.js` (#5, #9), `chatbot-step2-budget-seatmap.test.js` (#5), `chatbot-step4-admin-copilot.test.js` (#4, #5), `cskh-isolated.test.js` (Nhóm A, B).

---

### Q3. Admin AI Copilot có thể tự đổi lịch chiếu, đổi giá vé hay ghi vào Database không?
**Trả lời**:
- **Không.** Admin AI Copilot được thiết kế **tuyệt đối chỉ đọc (Read-only)**:
  - Route `POST /api/ai/admin/copilot` (`backend/src/routes/aiRoutes.js`) tách biệt hoàn toàn với `/api/ai/chat` và bắt buộc đi qua `authenticateAdmin`.
  - `backend/src/services/ai/aiCopilotService.js` chỉ gọi `.find().lean()` và `.aggregate()` trên `Room`, `Showtime`, `ShowtimeSeat`, `Booking`.
  - Các gợi ý điều chỉnh lịch chiếu (Action Preview) chỉ là văn bản đề xuất để Admin tự kiểm tra và thao tác ở màn hình quản trị chính.
- **Test chứng minh**: `chatbot-step4-admin-copilot.test.js` (#1 kiểm tra 401/403/200; #3 xác nhận số bản ghi DB trước và sau khi chạy Copilot hoàn toàn không đổi).

---

### Q4. Dữ liệu cá nhân (PII) và lịch sử đặt vé của khách có bị gửi sang Google Gemini không?
**Trả lời**:
- **Không gửi dữ liệu nhạy cảm hay đơn hàng sang Gemini**:
  - `BOOKING_LOOKUP`, `BOOKING_POLICY_CHECK`, `BUDGET_PLANNER`, `MOVIE_RECOMMENDATION` (có Taste Profile) đều xử lý nội bộ 100% và trả về trước bước gọi Gemini.
  - Khi gọi Gemini cho nhánh `UNKNOWN`, `buildSelectivePromptContext` (`backend/src/services/ai/geminiService.js`) chỉ đính kèm dữ liệu công khai của rạp (thông tin rạp, phim, suất chiếu, phòng, combo, khuyến mãi, FAQ hệ thống) — **không** đính kèm email, số điện thoại, mã đơn, lịch sử đặt vé hay JWT.
  - Ở Admin Copilot, chỉ gửi các con số thống kê tổng hợp ẩn danh (doanh thu, tỷ lệ lấp đầy, tên combo), không gửi danh sách khách hàng.
- **Test chứng minh**: `chatbot-step3-antispoiler-taste.test.js` (#4: `summaryLabel` không chứa PII), `chatbot-step4-admin-copilot.test.js` (#4: prompt Copilot không chứa PII).

---

### Q5. Vì sao chọn kiến trúc Hybrid Router thay vì gửi mọi câu hỏi cho LLM?
**Trả lời**:
1. **Độ chính xác tuyệt đối cho dữ liệu động**: Lịch chiếu, số ghế trống, giá vé, chính sách đổi/hủy thay đổi liên tục theo thời gian thực trong MongoDB — xử lý bằng Rule + DB đảm bảo không bịa dữ liệu (zero hallucination).
2. **Tốc độ & chi phí**: 18/19 intent khách hàng trả lời trong vài chục mili-giây, không tốn token Gemini và không bị nghẽn rate limit API miễn phí.
3. **Khả năng chịu lỗi (Graceful Degradation)**: Khi không có `GEMINI_API_KEY`, hết quota hoặc mất mạng ra ngoài, hệ thống vẫn hoạt động đầy đủ nghiệp vụ và tự chuyển sang `DATABASE_FALLBACK` (`chatbot-step5-edge-coverage.test.js` #5).

---

### Q6. Cơ chế Anti-Spoiler và Taste Profile hoạt động cụ thể ra sao?
**Trả lời**:
- **Anti-Spoiler**:
  - Câu hỏi tóm tắt phim chỉ lấy mô tả chính thức từ catalog phim trong DB với nhãn trung tính.
  - Câu hỏi đòi biết kết phim/tình tiết bất ngờ (`entities.movieDetailAspect === 'SPOILER_REQUEST'`) bị chặn gọi Gemini ngay tại `aiService.js` (`!isSpoilerRequest`), đảm bảo Gemini không thể dùng kiến thức bên ngoài để spoil phim (`chatbot-step3-antispoiler-taste.test.js` #1, #2).
- **Taste Profile**:
  - `computeUserTasteProfile` (`tasteProfileService.js`) chỉ chạy cho `MOVIE_RECOMMENDATION` khi khách đã đăng nhập JWT và chưa opt-out.
  - Yêu cầu tối thiểu **≥ 3 đơn `PAID` hợp lệ** (bỏ qua an toàn đơn cũ thiếu trường). Nếu không đủ 3 đơn, bot không giả vờ biết gu khách.
  - Khách có thể gõ tắt/bật lại cá nhân hóa theo phiên (`TASTE_PREFERENCE`, `disableTasteProfile`), không lưu vào DB (`chatbot-step3-antispoiler-taste.test.js` #3, #4, #5).

---

## 2. Giới hạn Hiện tại & Phạm vi Đồ án (Trình bày trung thực trước Hội đồng)

1. **Mô tả phim (`Movie.description`) chưa được kiểm duyệt spoiler tự động**: Cơ chế Anti-Spoiler bảo vệ không gọi kiến thức ngoài từ LLM và gắn nhãn mô tả chính thức, nhưng phụ thuộc vào chất lượng biên tập của trường `description` mà Admin nhập trong MongoDB.
2. **`draftSeats` chỉ là gợi ý giao diện (UI hint) & combo chọn ở bước thanh toán**: Khi khách bấm từ `BudgetPlanRichCard` (Mini Seat Map) sang `SeatSelectionPage`, hệ thống chỉ truyền danh sách ghế gợi ý qua router state mà **không tạo khóa giữ ghế** (đúng quy tắc nghiệp vụ của hệ thống). Combo bắp nước trong gói ngân sách là ước tính tham khảo; khách chọn combo thực tế và backend tính lại tổng tiền chính thức ở bước Checkout.
3. **Taste Profile là luật tối giản (rule-based), chưa phải mô hình ML**: Chỉ tính tần suất thể loại/khung giờ từ **≥ 3 đơn `PAID`** của chính tài khoản, trạng thái opt-out/opt-in chỉ lưu theo phiên (`sessionContext`), không lưu cấu hình dài hạn vào DB và không tạo schema người dùng mới.
4. **Admin AI Copilot chỉ đọc (Read-only)**: Chỉ tổng hợp số liệu, vẽ biểu đồ và đưa đề xuất tham khảo; không có chức năng tự động tạo/sửa/xóa suất chiếu hay áp dụng khuyến mãi trực tiếp từ khung chat để đảm bảo an toàn vận hành.
5. **1 test có sẵn của phần hệ thống khác đang fail**: Trong `npm test` backend (137 test), có 1 test thuộc phần đồng đội (`backend/test/booking-and-admin.test.js:456`, HTTP 409 `"Suất chiếu nằm ngoài đợt phát hành."`) đã fail từ trước khi triển khai chatbox. Toàn bộ **38/38 test chatbox** đều PASS và phạm vi chatbox không can thiệp vào code hay test của đồng đội.
