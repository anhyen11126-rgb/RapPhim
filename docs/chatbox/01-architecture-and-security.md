# Kiến trúc Hybrid Router & Quy tắc An toàn — Trợ lý AI AVEN (D'AVENOR Concierge v3.0)

Tài liệu này mô tả kiến trúc thực tế của hệ thống chatbox khách hàng (`/api/ai/chat`) và **Admin AI Copilot — Trợ lý AVEN** (`/api/ai/admin/copilot`) bám sát mã nguồn hiện tại sau khi hoàn thiện cả 6 bước và hợp nhất với bản mới nhất của nhóm.

---

## 1. Kiến trúc Hybrid Router & Luồng xử lý một tin nhắn

Hệ thống dùng mô hình **Hybrid Router (Rule-based NLU + MongoDB RAG + Gemini Guardrails)**:
- Mọi nghiệp vụ có tính đúng/sai tuyệt đối (lịch chiếu, giá vé, số ghế trống, lập gói ngân sách, tra cứu vé cá nhân, chống spoiler, đổi/hủy vé, đặt vé 6 bước, tôn trọng cửa sổ bảo trì phòng) được xử lý **100% bằng code xác định (deterministic) trên dữ liệu MongoDB thật**.
- **Google Gemini** (`gemini-2.0-flash`, fallback `gemini-1.5-flash`, timeout `8500ms`, `temperature: 0.3`) chỉ được gọi cho nhánh câu hỏi mở (`INTENTS.UNKNOWN`) của chatbox khách hàng khi có `GEMINI_API_KEY` hợp lệ và **không** phải yêu cầu hỏi kết phim/spoiler. Nếu không có key hoặc Gemini lỗi/timeout, hệ thống tự động hạ cấp về `DATABASE_FALLBACK` / `DATABASE_RAG` mà không gián đoạn dịch vụ.
- **Smart Suggestions**: backend vẫn tính toán và trả `suggestions` / `quickReplies` theo trang (`pageContextService.buildSmartSuggestions`, `GET /api/ai/config?page=...`), còn trên giao diện khách hàng (`ChatWidget.jsx`) dãy chip gợi ý phía trên ô nhập hiện **chủ ý ẩn** để khung chat gọn mắt.

### Sơ đồ luồng một tin nhắn khách hàng

```mermaid
flowchart TD
    UI["ChatWidget.jsx (Avatar AVEN; gửi message, history, sessionContext, pageContext, JWT Header)"]
    API["POST /api/ai/chat -> aiController.chatWithAI (Rate limit 25 req/phút/IP + sanitizeRawPageContext)"]
    VAL["1. Input Validation & Language Detect (aiService.js)"]
    SEC["2. Security Guard 3 lớp: API_KEY / MONGODB_DATA / PROMPT_INJECTION -> SECURITY_GUARD"]
    CFG["3. Kiểm tra AiConfig.isEnabled === false -> SYSTEM_CONFIG (Bảo trì)"]
    CTX["4. Tải dữ liệu MongoDB thật (cinemaContextService.fetchCinemaContextOptimized + roomUnavailable) | Lỗi DB -> DB_UNAVAILABLE"]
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

### Kiến trúc Admin AI Copilot — Trợ lý AVEN (Tách biệt hoàn toàn, Chỉ đọc)

- **Endpoint riêng**: `POST /api/ai/admin/copilot` trong `backend/src/routes/aiRoutes.js`, bảo vệ bằng middleware `authenticateAdmin`.
- **Controller**: `backend/src/controllers/aiCopilotController.js` (rate limit 20 req/phút/Admin; nhận `{ message, days, history?, sessionContext? }`, tương thích ngược với payload cũ chỉ `{ message, days }`).
- **Services**: `backend/src/services/ai/aiCopilotService.js` phối hợp cùng 2 helper thuần `copilotInsightsHelper.js` và `copilotNumberGuard.js`:
  - **100% chỉ đọc (Read-only)** trên `Room`, `Showtime`, `ShowtimeSeat`, `Booking` trong cửa sổ 1–30 ngày (mặc định 7 ngày, múi giờ `Asia/Ho_Chi_Minh`, giới hạn `MAX_SHOWTIMES_SCAN = 500`, `MAX_BOOKINGS_SCAN = 2000`).
  - **Persona & Nhớ ngữ cảnh phiên**: xưng *"em"*, gọi *"Quản lý"*; nhận tối đa 6 lượt `history` gần nhất (cắt ≤ 300 ký tự, xóa thẻ `<AGGREGATED_DATA>`, không tin như chỉ thị) và `sessionContext` đã whitelist (`lastIntent` trong 5 intent hợp lệ, `lastWindowDays` chỉ `7 / 14 / 30`). Hỗ trợ câu nối tiếp (*"còn tuần trước?"*, *"phòng nào thấp nhất?"*, *"vậy nên làm gì?"*, *"chi tiết hơn"*), hỏi lại 1 câu ngắn khi mơ hồ (`needsClarification: true`), và từ chối lịch sự yêu cầu ngoài quyền (`OUT_OF_SCOPE_READONLY`).
  - **So sánh kỳ trước**: truy vấn song song kỳ hiện tại và kỳ liền trước cùng độ dài; tách bạch `VERIFIED`/`SIMULATED` (khớp `statisticsService.js`); so tỷ lệ lấp đầy **suất đã chiếu với suất đã chiếu** (cùng cơ sở); có cờ `truncated` cảnh báo rõ và bỏ phần so sánh nếu dữ liệu chạm trần `MAX_*_SCAN`.
  - **Điểm đáng chú ý (Insights bằng rule)**: 6 rule cố định (`ZERO_VERIFIED_REVENUE`, `LOW_TRAFFIC_BUCKET` với *ngưỡng tham khảo 35%*, `PEAK_BUCKET`, `COMBO_DRIVER`, `ROOM_EXTREMES`, `UNSOLD_UPCOMING`), gắn `confidence: 'LOW_SAMPLE'` khi mẫu nhỏ.
  - **Lớp kiểm chứng số liệu (`copilotNumberGuard.verifyCopilotNumbers`)**: kiểm tra mọi con số trong câu trả lời LLM so với JSON số liệu tổng hợp (siết chặt dung sai với số tiền lớn `<= 1đ` cho VND đầy đủ, không chặn nhầm `1–2 suất`, `24/7`, `7 ngày`, khoảng giờ); phát hiện số lạ → loại bỏ câu LLM và hạ cấp về bản rule-based (`GEMINI_GUARD_FALLBACK`).
  - **Trạng thái trung thực về Gemini ở Copilot**: đợt hiện tại **chưa nối Gemini SDK thật** cho Admin Copilot; Copilot chạy rule-based tự nhiên, còn nhánh `customGeminiCaller` + `number-guard` đã được kiểm thử đầy đủ bằng mock trong `chatbot-step6-copilot-analyst.test.js`.
- **Giao diện**: `ChatbotManagePage.jsx` mặc định mở thẳng **Trợ lý AVEN** (`AdminAiCopilotPanel.jsx` — bố cục 2 cột kiểu Messenger, cột đồ thị cuộn độc lập gồm KPI, biểu đồ 4 khung giờ, cơ cấu doanh thu, top combo, điểm đáng chú ý và Action Preview chỉ xem trước; 3 công cụ quản trị thu gọn thành 3 icon trên header).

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

| # | Intent | Dữ liệu tổng hợp (100% tính bằng code từ MongoDB) | Diễn đạt & Bảo vệ |
|---|---|---|---|
| 1 | `OCCUPANCY_REPORT` | Tỷ lệ lấp đầy theo phòng, loại phòng, khung giờ (tách đã chiếu / sắp chiếu, so sánh kỳ trước cùng cơ sở suất đã chiếu, loại suất bảo trì chưa bán) | Rule-based tự nhiên (chưa nối Gemini SDK thật; mock Gemini qua `number-guard`) |
| 2 | `COMBO_PERFORMANCE` | Doanh thu & số lượng combo bán ra theo `priceSnapshot` + so sánh kỳ trước | Rule-based tự nhiên + `number-guard` |
| 3 | `LOW_TRAFFIC_SLOTS` | Phân tích cả khung giờ hút khách nhất (dễ cháy vé) & khung giờ vắng (dưới ngưỡng tham khảo 35%) + Action Preview chỉ xem trước | Rule-based tự nhiên + `number-guard` |
| 4 | `REVENUE_7D` | Doanh thu kỳ hiện tại & kỳ trước, tách bạch `VERIFIED` và `SIMULATED` khớp `statisticsService.js` | Rule-based tự nhiên + `number-guard` |
| 5 | `OVERVIEW_BRIEFING` | Bản tin tổng quan vận hành (doanh thu + lấp đầy + combo + điểm đáng chú ý + gợi ý tiếp theo) | Rule-based tự nhiên + `number-guard` |

---

## 3. Các Quy tắc An toàn & Bằng chứng Kiểm thử

| # | Quy tắc an toàn | Triển khai trong mã nguồn (File & Hàm) | Kiểm thử chứng minh |
|---|---|---|---|
| 1 | **LLM không tính số / không bịa số / không bịa link đặt vé** | `pricingService.js` (`calculateTicketQuote`), `budgetPlannerService.js` (`buildBudgetPlan`), `aiCopilotService.js` (`resolveCopilotBookingSplit`, `getRoomOccupancyAnalytics`), `copilotNumberGuard.js` (`verifyCopilotNumbers`), `geminiService.js` (`validateAndSanitizeAiReply`) | `chatbot-step2-budget-seatmap.test.js` (#2), `chatbot-step4-admin-copilot.test.js` (#2), `chatbot-step5-edge-coverage.test.js` (#4), `chatbot-step6-copilot-analyst.test.js` (#5, #6, #7, #10) |
| 2 | **`userId` và phân quyền chỉ lấy từ JWT Backend** | `bookingLookupService.js` (`extractAuthenticatedUserFromHeader`), `aiService.js` (`resolveVerifiedObjectId`), `aiController.js` (`submitAiFeedback`), `aiRoutes.js` (`authenticateAdmin` trên `/admin/copilot`) | `chatbot-step1-context-feedback.test.js` (#5, #9), `chatbot-upgrade-and-sync.test.js` (Section 6), `chatbot-step4-admin-copilot.test.js` (#1: 401/403/200), `cskh-isolated.test.js` (Nhóm A, B) |
| 3 | **`pageContext`, `history`, `sessionContext` từ client không đáng tin** | `pageContextService.js` (`sanitizeRawPageContext`, `verifyPageContext`), `copilotInsightsHelper.js` (`sanitizeCopilotSessionContext` whitelist `lastIntent` & `lastWindowDays` `[7,14,30]`, `sanitizeCopilotHistory` 6 lượt ≤ 300 ký tự) | `chatbot-step1-context-feedback.test.js` (#1, #2, #5), `chatbot-step6-copilot-analyst.test.js` (#1, #9: giả mạo `lastWindowDays: 999` & số giả trong `history` bị bỏ qua) |
| 4 | **Admin Copilot tuyệt đối chỉ đọc (Read-only)** | `aiCopilotService.js` chỉ gọi `.find().lean()` và `.aggregate()`; `copilotInsightsHelper.js` (`detectOutOfScopeAdminAction`) từ chối lịch sự yêu cầu đổi lịch/sửa giá/xem PII khách | `chatbot-step4-admin-copilot.test.js` (#3), `chatbot-step6-copilot-analyst.test.js` (#4, #11: 0 ghi DB) |
| 5 | **Không gửi PII / mật khẩu cho Gemini & Chặn Prompt Injection / Anti-Spoiler** | `intentService.js` (`classifySecurityThreat`), `geminiService.js` (`buildSelectivePromptContext`, `validateAndSanitizeAiReply`), `aiService.js` (`!isSpoilerRequest`), `aiCopilotService.js` (`sanitizeDataLabel`, `<AGGREGATED_DATA>`) | `chatbot-step2-budget-seatmap.test.js` (#5), `chatbot-step3-antispoiler-taste.test.js` (#2, #4), `chatbot-step4-admin-copilot.test.js` (#4, #5), `chatbot-step5-edge-coverage.test.js` (#4) |
| 6 | **Tách bạch `VERIFIED` / `SIMULATED` & Tôn trọng bảo trì phòng** | `aiCopilotService.js` (`getRevenueAndComboAnalytics`, `getRoomOccupancyAnalytics` loại suất bảo trì chưa bán), `cinemaContextService.js` (`roomUnavailable`), `budgetPlannerService.js` (chặn `isRoomUnavailable`) | `chatbot-step4-admin-copilot.test.js` (#2, #6), `chatbot-step5-edge-coverage.test.js` (#7, #8), `chatbot-step6-copilot-analyst.test.js` (#2, #7: khớp `statisticsService` cả 2 kỳ) |
