# Kiến trúc Hybrid Router & Quy tắc An toàn — Trợ lý AI D'AVENOR (Concierge v3.0)

Tài liệu này mô tả kiến trúc thực tế của hệ thống chatbox khách hàng (`/api/ai/chat`) và **Admin AI Copilot** (`/api/ai/admin/copilot`) bám sát mã nguồn tại thời điểm hoàn thành Bước 5.

---

## 1. Kiến trúc Hybrid Router & Luồng xử lý một tin nhắn

Hệ thống dùng mô hình **Hybrid Router (Rule-based NLU + MongoDB RAG + Gemini Guardrails)**:
- Mọi nghiệp vụ có tính đúng/sai tuyệt đối (lịch chiếu, giá vé, số ghế trống, lập gói ngân sách, tra cứu vé cá nhân, chống spoiler, đổi/hủy vé, đặt vé 6 bước) được xử lý **100% bằng code xác định (deterministic) trên dữ liệu MongoDB thật**.
- **Google Gemini** (`gemini-2.0-flash`, fallback `gemini-1.5-flash`, timeout `8500ms`, `temperature: 0.3`) chỉ được gọi cho nhánh câu hỏi mở (`INTENTS.UNKNOWN`) khi có `GEMINI_API_KEY` hợp lệ và **không** phải yêu cầu hỏi kết phim/spoiler. Nếu không có key hoặc Gemini lỗi/timeout, hệ thống tự động hạ cấp về `DATABASE_FALLBACK` / `DATABASE_RAG` mà không gián đoạn dịch vụ.

### Sơ đồ luồng một tin nhắn khách hàng

```mermaid
flowchart TD
    UI["ChatWidget.jsx (gửi message, history, sessionContext, pageContext, JWT Header)"]
    API["POST /api/ai/chat -> aiController.chatWithAI (Rate limit 25 req/phút/IP + sanitizeRawPageContext)"]
    VAL["1. Input Validation & Language Detect (aiService.js)"]
    SEC["2. Security Guard 3 lớp: API_KEY / MONGODB_DATA / PROMPT_INJECTION -> SECURITY_GUARD"]
    CFG["3. Kiểm tra AiConfig.isEnabled === false -> SYSTEM_CONFIG (Bảo trì)"]
    CTX["4. Tải dữ liệu MongoDB thật (cinemaContextService.fetchCinemaContextOptimized) | Lỗi DB -> DB_UNAVAILABLE"]
    NLU["5. verifyPageContext + extractEntities + classifyIntent (19 intents) + resolveMultiTurnContext + JWT Auth"]
    EARLY["5a-5d. Nhánh ưu tiên trực tiếp (không qua LLM): Taste opt-out/in, Ticket Eligibility, Booking Lookup, Smart Booking 6 bước, Budget Planner"]
    FAQ["6. Admin FAQ Training (matchFaqRule — không đè truy vấn động) -> ADMIN_FAQ_TRAINING"]
    DBR["7. Handoff LIVE_AGENT + Taste Profile (>=3 đơn PAID) + buildVerifiedDatabaseResponse + secondaryIntents"]
    GEM{"8. intent === UNKNOWN & !SPOILER_REQUEST & có GEMINI_API_KEY?"}
    G_OK["callGeminiWithGuardrails + validateAndSanitizeAiReply -> GEMINI_RAG"]
    G_FB["Gemini lỗi/rỗng -> DATABASE_FALLBACK"]
    DB_OUT["9. Trả kết quả xác thực từ DB -> DATABASE_RAG"]
    LOG["Lưu AiChatLog (skipLog=false) + trả messageId, movieCards, richCard, quickReplies, sessionContext"]

    UI --> API --> VAL --> SEC --> CFG --> CTX --> NLU --> EARLY
    EARLY -->|Không khớp nhánh ưu tiên| FAQ
    FAQ -->|Không khớp FAQ| DBR --> GEM
    GEM -->|Có| G_OK --> LOG
    GEM -->|Lỗi / rỗng| G_FB --> LOG
    GEM -->|Không| DB_OUT --> LOG
    EARLY -->|Khớp| LOG
    FAQ -->|Khớp| LOG
```

### Kiến trúc Admin AI Copilot (Tách biệt hoàn toàn)

- Endpoint riêng: `POST /api/ai/admin/copilot` trong `backend/src/routes/aiRoutes.js`, bảo vệ bằng middleware `authenticateAdmin`.
- Controller: `backend/src/controllers/aiCopilotController.js` (rate limit 20 req/phút/Admin).
- Service: `backend/src/services/ai/aiCopilotService.js` — **chỉ đọc (read-only)** từ `Room`, `Showtime`, `ShowtimeSeat`, `Booking` trong cửa sổ 1–30 ngày (mặc định 7 ngày, múi giờ `Asia/Ho_Chi_Minh`).
- Giao diện: `frontend/src/components/admin/AdminAiCopilotPanel.jsx` (bố cục 2 cột: khung chat tư vấn + biểu đồ trực quan tỷ lệ lấp đầy, doanh thu `VERIFIED`/`SIMULATED`, combo).

---

## 2. Danh sách Intent & Phân luồng Rule vs. Gemini

### 2.1. Chatbox khách hàng — **19 Intent** (`INTENTS` trong `backend/src/services/ai/intentService.js`)

| # | Intent | Nhóm xử lý | Dùng Rule/DB hay Gemini? | Nguồn phản hồi (`source`) |
|---|---|---|---|---|
| 1 | `MOVIE_SEARCH` | Tìm phim đang chiếu / sắp chiếu / theo thể loại, độ tuổi | 100% Rule + MongoDB | `DATABASE_RAG` |
| 2 | `MOVIE_DETAIL` | Thông tin phim, tóm tắt chính thức, chặn spoiler | 100% Rule + MongoDB (**chặn tuyệt đối Gemini** nếu `SPOILER_REQUEST`) | `DATABASE_RAG` |
| 3 | `MOVIE_RECOMMENDATION` | Gợi ý phim (có xếp hạng Taste Profile nếu ≥ 3 đơn `PAID`) | 100% Rule + MongoDB | `DATABASE_RAG` |
| 4 | `SHOWTIME_SEARCH` | Tra cứu suất chiếu theo phim, ngày, khung giờ | 100% Rule + MongoDB | `DATABASE_RAG` |
| 5 | `SHOWTIME_3D` | Suất chiếu 3D / IMAX / Dolby / Gold Class | 100% Rule + MongoDB | `DATABASE_RAG` |
| 6 | `ROOM_INFO` | Thông tin phòng chiếu, công nghệ, sơ đồ ghế | 100% Rule + MongoDB | `DATABASE_RAG` |
| 7 | `TICKET_PRICE` | Bảng giá vé & báo giá N vé | 100% Rule (`pricingService.calculateTicketQuote`) | `DATABASE_RAG` |
| 8 | `SEAT_AVAILABILITY` | Ghế trống, ghế liền nhau, tư vấn ghế đẹp theo `ShowtimeSeat` | 100% Rule + MongoDB | `DATABASE_RAG` |
| 9 | `CINEMA_LOCATION` | Địa chỉ, giờ mở cửa, hotline rạp Flagship | 100% Rule + MongoDB | `DATABASE_RAG` |
| 10 | `CONCESSION_COMBO` | Danh sách combo bắp nước & giá | 100% Rule + MongoDB | `DATABASE_RAG` |
| 11 | `PROMOTION_VOUCHER` | Ưu đãi theo thứ trong tuần + voucher còn hạn | 100% Rule + MongoDB | `DATABASE_RAG` |
| 12 | `BOOKING_GUIDE` | Hướng dẫn đặt vé, chính sách đổi/hủy, quy trình đặt vé 6 bước, kiểm tra điều kiện đổi/hủy đơn cụ thể | 100% Rule + MongoDB | `SMART_BOOKING_FLOW` / `BOOKING_POLICY_CHECK` / `DATABASE_RAG` |
| 13 | `BOOKING_LOOKUP` | Tra cứu mã vé & lịch sử đặt vé cá nhân | 100% Rule + JWT + MongoDB (không gửi LLM) | `BOOKING_AUTH_LOOKUP` |
| 14 | `BUDGET_PLANNER` | Lập gói xem phim tối ưu theo ngân sách + Mini Seat Map | 100% Rule (`budgetPlannerService.buildBudgetPlan`) | `BUDGET_PLANNER` |
| 15 | `PAYMENT_SUPPORT` | Hỗ trợ thanh toán & đối chiếu trạng thái | 100% Rule + MongoDB | `DATABASE_RAG` |
| 16 | `CUSTOMER_SUPPORT` | CSKH, tạo phiếu chuyển tiếp nhân viên (`LIVE_AGENT`) | 100% Rule + MongoDB | `DATABASE_RAG` / `ADMIN_FAQ_TRAINING` |
| 17 | `GENERAL_CHAT` | Chào hỏi, cảm ơn, bật/tắt Taste Profile phiên | 100% Rule | `DATABASE_RAG` / `TASTE_PREFERENCE` |
| 18 | `OUT_OF_SCOPE` | Câu hỏi ngoài phạm vi rạp chiếu phim | 100% Rule | `DATABASE_RAG` |
| 19 | `UNKNOWN` | Câu hỏi mở chưa khớp intent cụ thể | **Gemini RAG** (khi có `GEMINI_API_KEY` và không phải `unmatchedMovieTitle`/`SPOILER_REQUEST`); fallback về **Rule/DB** khi không có key hoặc lỗi | `GEMINI_RAG` → `DATABASE_FALLBACK` / `DATABASE_RAG` |

### 2.2. Admin AI Copilot — **5 Intent** (`COPILOT_INTENTS` trong `backend/src/services/ai/aiCopilotService.js`)

| # | Intent | Dữ liệu tổng hợp (100% tính bằng code từ MongoDB) | Vai trò Gemini (tùy chọn) |
|---|---|---|---|
| 1 | `OCCUPANCY_REPORT` | Tỷ lệ lấp đầy theo phòng, loại phòng, khung giờ (tách đã chiếu / sắp chiếu) | Chỉ diễn giải/tóm tắt văn bản từ số liệu đã tổng hợp (không tự tính) |
| 2 | `COMBO_PERFORMANCE` | Doanh thu & số lượng combo bán ra theo `priceSnapshot` | Chỉ diễn giải văn bản từ số liệu đã tổng hợp |
| 3 | `LOW_TRAFFIC_SLOTS` | Khung giờ vắng khách & đề xuất hành động tham khảo (Action Preview) | Chỉ diễn giải văn bản từ số liệu đã tổng hợp |
| 4 | `REVENUE_7D` | Doanh thu theo cửa sổ ngày, tách bạch `VERIFIED` và `SIMULATED` | Chỉ diễn giải văn bản từ số liệu đã tổng hợp |
| 5 | `OVERVIEW_BRIEFING` | Bản tin tổng quan vận hành (lấp đầy + doanh thu + combo + giờ vắng) | Chỉ diễn giải văn bản từ số liệu đã tổng hợp |

---

## 3. Các Quy tắc An toàn & Bằng chứng Kiểm thử

| # | Quy tắc an toàn | Triển khai trong mã nguồn (File & Hàm) | Kiểm thử chứng minh |
|---|---|---|---|
| 1 | **LLM không tính số / không định giá / không bịa link đặt vé** | `backend/src/services/ai/pricingService.js` (`calculateTicketQuote`), `backend/src/services/ai/budgetPlannerService.js` (`buildBudgetPlan`), `backend/src/services/ai/aiCopilotService.js` (`resolveCopilotBookingSplit`, `getRoomOccupancyAnalytics`), `backend/src/services/ai/geminiService.js` (`validateAndSanitizeAiReply` xóa link `/booking/seat/...` giả) | `chatbot-step2-budget-seatmap.test.js` (#2: khớp `calculateTicketQuote`), `chatbot-step4-admin-copilot.test.js` (#2: khớp `statisticsService.js`), `chatbot-step5-edge-coverage.test.js` (#4: xóa link giả & redact secret) |
| 2 | **`userId` và phân quyền chỉ lấy từ JWT Backend** | `backend/src/services/ai/bookingLookupService.js` (`extractAuthenticatedUserFromHeader`), `backend/src/services/aiService.js` (`resolveVerifiedObjectId`), `backend/src/controllers/aiController.js` (`submitAiFeedback` kiểm tra `logDoc.userId === authUser.id`), `backend/src/routes/aiRoutes.js` (`authenticateAdmin` trên `/admin/copilot`) | `chatbot-step1-context-feedback.test.js` (#5, #9), `chatbot-upgrade-and-sync.test.js` (Section 6), `chatbot-step4-admin-copilot.test.js` (#1: 401/403/200), `cskh-isolated.test.js` (Nhóm A, B) |
| 3 | **`pageContext` từ client không đáng tin — phải sanitize và đối chiếu DB** | `backend/src/services/ai/pageContextService.js` (`sanitizeRawPageContext`, `verifyPageContext`), `backend/src/services/ai/intentService.js` (`resolveMultiTurnContext` ưu tiên phim khách nhắc rõ thay vì ép `pageContext`) | `chatbot-step1-context-feedback.test.js` (#1, #2, #5: giả mạo `movieId`/`showtimeId`/`page` bị bỏ qua an toàn) |
| 4 | **Admin Copilot tuyệt đối chỉ đọc (Read-only)** | `backend/src/services/ai/aiCopilotService.js` chỉ gọi `.find().lean()` và `.aggregate()` trên `Room`, `Showtime`, `ShowtimeSeat`, `Booking`; không có lệnh `create`/`update`/`delete` | `chatbot-step4-admin-copilot.test.js` (#3: xác minh số lượng bản ghi DB không thay đổi trước/sau khi gọi Copilot) |
| 5 | **Không gửi PII / đơn hàng / mật khẩu cho Gemini & Chặn Prompt Injection / Anti-Spoiler** | `backend/src/services/ai/intentService.js` (`classifySecurityThreat`), `backend/src/services/ai/geminiService.js` (`buildSelectivePromptContext` chỉ gửi dữ liệu công khai rạp/phim/suất/combo/ưu đãi; `validateAndSanitizeAiReply` redact `AIza...`, `mongodb://`, `JWT_SECRET`), `backend/src/services/aiService.js` (L787–789: `!isSpoilerRequest` chặn gọi Gemini cho câu hỏi kết phim), `backend/src/services/ai/aiCopilotService.js` (`sanitizeDataLabel` làm sạch nhãn dữ liệu trước khi đưa vào prompt) | `chatbot-step2-budget-seatmap.test.js` (#5), `chatbot-step3-antispoiler-taste.test.js` (#2: `SPOILER_REQUEST` không gọi Gemini, #4: không PII trong `summaryLabel`), `chatbot-step4-admin-copilot.test.js` (#4: prompt Copilot không chứa PII & bọc chống indirect injection, #5: khách dò doanh thu bị `SECURITY_GUARD` chặn), `chatbot-step5-edge-coverage.test.js` (#4). *(Lưu ý trung thực: `buildSystemPrompt` vẫn truyền `userInfo.userName` làm tên xưng hô nếu user nhập; không gửi email, số điện thoại hay lịch sử đơn hàng sang Gemini — chưa có unit test riêng assert từng ký tự payload gửi SDK Gemini thật cho nhánh khách hàng.)* |
| 6 | **Tách bạch giao dịch/doanh thu `VERIFIED` và `SIMULATED`** | `backend/src/services/ai/aiCopilotService.js` (`getRevenueAndComboAnalytics`, `resolveCopilotBookingSplit` đối chiếu cùng quy tắc `statisticsService.js`, tách riêng `verifiedRevenue` và `simulatedRevenue`) | `chatbot-step4-admin-copilot.test.js` (#2: đối chiếu khớp 100% với `statisticsService.js`) |
