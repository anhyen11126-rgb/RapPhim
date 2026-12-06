# Bộ Câu hỏi Hội đồng & Trả lời Bám sát Mã nguồn

Tài liệu tổng hợp các câu hỏi phản biện thường gặp khi bảo vệ đồ án CDIO cho module **Trợ lý AI AVEN (D'AVENOR Concierge v3.0)**, kèm dẫn chiếu file/hàm thực tế và phần **Giới hạn hiện tại** trình bày trung thực.

---

## 1. Câu hỏi Phản biện Trọng tâm

### Q1. Vì sao không để LLM (Gemini) tự tính tiền vé, gói ngân sách và chọn ghế?
**Trả lời**:
- LLM có bản chất sinh xác suất, dễ cộng sai tiền, nhầm phụ thu VIP/IMAX/cuối tuần hoặc bịa mã ghế/link đặt vé không tồn tại.
- Trong hệ thống, mọi con số tài chính và ghế đều do backend tính bằng code xác định từ MongoDB:
  - Báo giá vé: `calculateTicketQuote` trong `backend/src/services/ai/pricingService.js` (tái sử dụng `calculatePricesFromConfig`).
  - Lập gói ngân sách & Mini Seat Map: `buildBudgetPlan` và `buildMiniSeatMapData` trong `backend/src/services/ai/budgetPlannerService.js`, đọc ghế thật từ `ShowtimeSeat` và chặn suất thuộc phòng bảo trì (`isRoomUnavailable`).
  - Doanh thu/combo Admin Copilot: `resolveCopilotBookingSplit` trong `backend/src/services/ai/aiCopilotService.js` (khớp 100% logic `statisticsService.js` cho cả kỳ hiện tại và kỳ liền trước).
  - Hậu kiểm đầu ra Gemini: `validateAndSanitizeAiReply` trong `backend/src/services/ai/geminiService.js` tự động cắt bỏ mọi link `/booking/seat/...` không nằm trong danh sách suất hợp lệ.
- **Test chứng minh**: `chatbot-step2-budget-seatmap.test.js` (#2), `chatbot-step4-admin-copilot.test.js` (#2), `chatbot-step5-edge-coverage.test.js` (#4, #7, #8), `chatbot-step6-copilot-analyst.test.js` (#7).

---

### Q2. Lớp kiểm chứng số liệu (`number-guard`) ở Admin Copilot hoạt động thế nào để chống LLM bịa số?
**Trả lời**:
- `verifyCopilotNumbers` trong `backend/src/services/ai/copilotNumberGuard.js` trích xuất toàn bộ tập số hợp lệ từ JSON số liệu tổng hợp đã tính từ MongoDB (`occupancy`, `revenue`, `comparison`, `insights`, `days`, ngày trong `windowLabel`).
- Khi nhận văn bản trả lời từ LLM (hiện test qua `customGeminiCaller`), `number-guard` parse mọi con số kèm đơn vị:
  - **Số tiền ghi đầy đủ (`đ`/`VND`)**: siết chặt dung sai `<= 1đ` (lệch dù chỉ 0.2% trên số tiền lớn như `540.000.000đ` vs `538.970.000đ` vẫn bị chặn).
  - **Phần trăm (`%`)**: chỉ cho phép làm tròn 1 chữ số thập phân (`<= 0.15`).
  - **Chống chặn nhầm (false-positive)**: whitelist rõ các mẫu ngôn ngữ không phải KPI như `1–2 suất`, `24/7`, `7/14/30 ngày`, khoảng giờ `08:00-12:00`, số thứ tự đầu dòng.
- Nếu phát hiện bất kỳ số lạ nào không có trong JSON tổng hợp → loại bỏ hoàn toàn câu trả lời của LLM, hạ cấp ngay về bản rule-based (`replySource: 'GEMINI_GUARD_FALLBACK'`).
- **Test chứng minh**: `chatbot-step6-copilot-analyst.test.js` (#5: dung sai chặt + false-positive, #6: mọi số trong bản rule-based tự khớp payload, #10: `GEMINI_GUARD_FALLBACK` vs `GEMINI_VERIFIED`).

---

### Q3. Admin AI Copilot có thể tự đổi lịch chiếu, đổi giá vé hay ghi vào Database không?
**Trả lời**:
- **Không.** Admin AI Copilot được thiết kế **tuyệt đối chỉ đọc (Read-only)**:
  - Route `POST /api/ai/admin/copilot` (`backend/src/routes/aiRoutes.js`) tách biệt hoàn toàn với `/api/ai/chat` và bắt buộc đi qua `authenticateAdmin`.
  - `backend/src/services/ai/aiCopilotService.js` chỉ gọi `.find().lean()` và `.aggregate()` trên `Room`, `Showtime`, `ShowtimeSeat`, `Booking`.
  - `detectOutOfScopeAdminAction` (`copilotInsightsHelper.js`) nhận diện các yêu cầu đổi lịch, xóa suất, sửa giá, xem SĐT/email khách → từ chối lịch sự (`OUT_OF_SCOPE_READONLY`), giải thích Copilot chỉ đọc và chỉ dẫn trang quản trị tương ứng.
  - Các gợi ý điều chỉnh lịch chiếu (Action Preview) trên giao diện chỉ hiển thị tham khảo, không có nút Áp dụng/Thực thi.
- **Test chứng minh**: `chatbot-step4-admin-copilot.test.js` (#1: 401/403/200, #3: 0 ghi DB), `chatbot-step6-copilot-analyst.test.js` (#4, #11: `OUT_OF_SCOPE_READONLY` và 0 ghi DB).

---

### Q4. Hệ thống chống Prompt Injection, giả mạo ngữ cảnh và rò rỉ dữ liệu khách hàng khác như thế nào?
**Trả lời**:
- **Lớp 1 — Chặn đầu vào (`SECURITY_GUARD`)**: `classifySecurityThreat` (`intentService.js`) chạy ngay bước 2 trong `aiService.js` (trước đọc DB & LLM), chặn đòi `API_KEY`, `MONGODB_DATA`/doanh thu và `PROMPT_INJECTION`.
- **Lớp 2 — Cô lập danh tính bằng JWT Backend**: `extractAuthenticatedUserFromHeader` (`bookingLookupService.js`), `resolveVerifiedObjectId` (`aiService.js`) và `submitAiFeedback` (`aiController.js`) chỉ tin `userId` từ JWT đã xác thực.
- **Lớp 3 — Không tin dữ liệu ngữ cảnh từ client**:
  - `pageContext` khách hàng được `sanitizeRawPageContext` + `verifyPageContext` đối chiếu DB thật.
  - `history` (tối đa 6 lượt ≤ 300 ký tự, xóa `<AGGREGATED_DATA>`) và `sessionContext` của Copilot được whitelist nghiêm ngặt (`lastIntent` trong 5 intent, `lastWindowDays` chỉ `7/14/30`) trong `copilotInsightsHelper.js`; mọi con số vẫn lấy từ truy vấn MongoDB mới.
- **Lớp 4 — Chống Indirect Prompt Injection & Hậu kiểm**: `sanitizeDataLabel` làm sạch nhãn phòng/combo; `validateAndSanitizeAiReply` redact `AIza...`, `mongodb://`, `JWT_SECRET`.
- **Test chứng minh**: `chatbot-step1-context-feedback.test.js` (#5, #9), `chatbot-step2-budget-seatmap.test.js` (#5), `chatbot-step4-admin-copilot.test.js` (#4, #5), `chatbot-step6-copilot-analyst.test.js` (#1, #9), `cskh-isolated.test.js` (Nhóm A, B).

---

### Q5. Dữ liệu cá nhân (PII) và lịch sử đặt vé của khách có bị gửi sang Google Gemini không?
**Trả lời**:
- **Không gửi PII hay đơn hàng sang Gemini**:
  - `BOOKING_LOOKUP`, `BOOKING_POLICY_CHECK`, `BUDGET_PLANNER`, `MOVIE_RECOMMENDATION` (Taste Profile) đều xử lý nội bộ 100%, không gọi Gemini.
  - Khi gọi Gemini cho nhánh `UNKNOWN`, `buildSelectivePromptContext` (`geminiService.js`) chỉ gửi dữ liệu công khai của rạp (phim, suất, phòng, combo, ưu đãi, FAQ).
  - Ở Admin Copilot, hiện chưa nối Gemini SDK thật; `buildCopilotGeminiPrompt` chỉ đóng khung số liệu tổng hợp ẩn danh trong `<AGGREGATED_DATA>`, không chứa SĐT/email/mã đơn khách.
- **Test chứng minh**: `chatbot-step3-antispoiler-taste.test.js` (#4), `chatbot-step4-admin-copilot.test.js` (#4).

---

### Q6. Vì sao chọn kiến trúc Hybrid Router thay vì gửi mọi câu hỏi cho LLM?
**Trả lời**:
1. **Độ chính xác tuyệt đối cho dữ liệu động**: Lịch chiếu, ghế trống, giá vé, cửa sổ bảo trì phòng thay đổi theo thời gian thực trong MongoDB — xử lý bằng Rule + DB giúp tránh bịa dữ liệu (zero hallucination).
2. **Tốc độ & chi phí**: 18/19 intent khách hàng và toàn bộ Admin Copilot phản hồi trong vài chục mili-giây, không tốn token hay nghẽn rate limit API.
3. **Khả năng chịu lỗi (Graceful Degradation)**: Không có `GEMINI_API_KEY`, hết quota hoặc mất mạng ra ngoài, hệ thống vẫn hoạt động đầy đủ và tự chuyển sang `DATABASE_FALLBACK` (`chatbot-step5-edge-coverage.test.js` #5).

---

## 2. Giới hạn Hiện tại & Phạm vi Đồ án (Trình bày trung thực trước Hội đồng)

1. **Admin Copilot chưa nối Gemini SDK thật ở đợt hiện tại**: Copilot đang vận hành bằng bộ sinh câu trả lời rule-based tự nhiên (kèm so sánh kỳ trước, insights, nhớ ngữ cảnh phiên và gợi ý tiếp theo); nhánh `customGeminiCaller` + `number-guard` đã được xây dựng và kiểm thử bằng mock trong `chatbot-step6-copilot-analyst.test.js` để sẵn sàng nối LLM khi cần.
2. **Smart Suggestions chủ ý ẩn trên giao diện khách hàng (`ChatWidget.jsx`)**: Backend vẫn tính và trả `suggestions`/`quickReplies` theo trang (`buildSmartSuggestions`), nhưng UI khách hàng chủ ý không hiển thị dãy chip phía trên ô nhập để tránh rối khung chat.
3. **Mô tả phim (`Movie.description`) chưa được kiểm duyệt spoiler tự động**: Anti-Spoiler chặn tuyệt đối việc gọi kiến thức ngoài từ LLM cho câu hỏi kết phim (`!isSpoilerRequest`), nhưng vẫn dựa vào chất lượng biên tập trường `description` trong MongoDB.
4. **`draftSeats` chỉ là gợi ý giao diện (UI hint) & combo chọn ở bước thanh toán**: Chuyển từ `BudgetPlanRichCard` sang `SeatSelectionPage` không tạo khóa giữ ghế; combo trong gói ngân sách chỉ là ước tính tham khảo và backend tính lại tổng tiền chính thức ở bước Checkout.
5. **Taste Profile là luật tối giản (rule-based)**: Chỉ xếp hạng lại dựa trên **≥ 3 đơn `PAID`** hợp lệ của chính tài khoản, trạng thái tắt/bật cá nhân hóa lưu theo phiên (`sessionContext`), không tạo schema người dùng mới.
6. **Toàn bộ bộ kiểm thử hiện đạt 100% PASS**: **52/52 test chatbox** (8 file) và **142/142 test backend (`npm test`)** đều PASS sau khi hợp nhất bản mới nhất của nhóm.
