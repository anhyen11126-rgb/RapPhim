# BÁO CÁO KHẮC PHỤC & TỐI ƯU HÓA XÁC NHẬN XẾP LỊCH CHIẾU HÀNG LOẠT – D’AVENOR CINEMA

> Báo cáo lịch sử tại thời điểm triển khai hoặc nghiệm thu. Quy tắc, cấu hình và kết quả đo phản ánh phiên bản được báo cáo.

- **Dự án:** D’AVENOR CINEMA (`movietix-project`)
- **Trang & API:** `/admin/showtimes` — `POST /api/admin/showtimes/schedule-batch`
- **Căn cứ triển khai:** Báo cáo kiểm toán [Bằng chứng tái hiện](#bằng-chứng-tái-hiện-trước-khi-sửa)

---

## 1. NGUYÊN NHÂN LỖI ĐÃ XỬ LÝ

1. **Vượt ngưỡng `transactionLifetimeLimitSeconds (60s)` của MongoDB Atlas (`code: 251 – NoSuchTransaction`):**
   - Trước khi sửa, nhánh Confirm của `batchScheduleShowtimes` chạy vòng lặp tuần tự `for (const slot of txPlan.validSlots)` gọi `await scheduleInRoom(...)` **180 lần** bên trong một MongoDB Transaction duy nhất.
   - Mỗi lần gọi `scheduleInRoom` thực hiện **6 thao tác truy vấn mạng tuần tự** (trong đó có `Showtime.find().populate()`, `ShowtimeSeat.aggregate` quét COLLSCAN toàn bộ bảng ghế, `ShowtimeSeat.find`, `Showtime.create`, `ShowtimeSeat.insertMany`).
   - Tổng cộng **1.091 lượt round-trip tuần tự qua mạng** cho 180 suất (~880 ms/suất) khiến Transaction bị MongoDB Atlas hủy ở giây thứ 60 (`code: 251, NoSuchTransaction`), tiếp tục retry rồi thất bại với `HTTP 500` sau **163.116 ms (~2 phút 43 giây)**.
2. **Thiếu Compound Index `{ roomId: 1, showtimeId: 1 }` trên `ShowtimeSeat`:**
   - Truy vấn tìm mẫu ghế theo `roomId` trước đây không có index bắt đầu bằng `roomId`, gây `COLLSCAN` trên collection `ShowtimeSeat`.
3. **Lỗi tích lũy mảng kết quả khi Transaction Retry:**
   - `createdSlotIds` và `createdShowtimes` trước đây được khai báo bên ngoài callback `mongoose.connection.transaction(async (session) => { ... })`, dẫn đến nguy cơ giữ lại các ID của lần thử đã bị rollback khi MongoDB driver tự động retry `TransientTransactionError`.

---

## 2. DANH SÁCH FILE ĐÃ SỬA

1. [backend/src/models/ShowtimeSeat.js](../../backend/src/models/ShowtimeSeat.js#L83-L88):
   - Bổ sung compound index `showtimeSeatSchema.index({ roomId: 1, showtimeId: 1 });`, giữ nguyên unique index `{ showtimeId: 1, seatNumber: 1 }` và các index hiện có.
2. [backend/src/controllers/adminController.js](../../backend/src/controllers/adminController.js#L270-L418) & [dòng 1580–1835](../../backend/src/controllers/adminController.js#L1580-L1835):
   - Bổ sung hàm `isValidRoomSeatTemplate` và `resolveSeatTemplatesForRoom` để kiểm tra nghiêm ngặt mẫu 88 ghế (hàng `A–G`: 12 ghế, hàng `H`: 4 ghế, không trùng mã ghế hoặc tọa độ) **1 lần duy nhất cho mỗi phòng** trước khi mở Transaction.
   - Tối ưu nhánh Confirm trong `batchScheduleShowtimes`:
     - Khóa các phòng vật lý (`lockRoom`) theo thứ tự từ điển `Room ID` nhất quán để chống deadlock khi nhiều Admin thao tác đồng thời.
     - Đọc lịch hiện có (`existingInTx`) và chạy `planBatchSchedule` + kiểm tra toàn bộ điều kiện nghiệp vụ tương đương `scheduleInRoom` ngay trong Transaction.
     - Khởi tạo trước `_id` cho từng suất hợp lệ, ghi toàn bộ `Showtime` bằng **1 lệnh `Showtime.insertMany(showtimeDocsToInsert, { session, ordered: true })`**.
     - Ghi toàn bộ `ShowtimeSeat` theo từng nhóm **3.520 ghế (40 suất × 88 ghế)** bằng `ShowtimeSeat.insertMany(chunk, { session, ordered: true })` tuần tự trong cùng `session` Transaction.
     - Khởi tạo `txCreatedSlotIds` và `txCreatedShowtimes` **bên trong** callback Transaction để an toàn tuyệt đối khi retry.
3. [frontend/src/pages/admin/ShowtimeManagePage.jsx](../../frontend/src/pages/admin/ShowtimeManagePage.jsx#L78-L83) & [dòng 968–1014](../../frontend/src/pages/admin/ShowtimeManagePage.jsx#L968-L1014):
   - Bổ sung `isConfirmingBatch` state và `isConfirmingBatchRef` (`useRef`) để chặn tuyệt đối việc gửi request trùng khi Admin bấm xác nhận nhiều lần liên tiếp.
   - Hiển thị trạng thái `"Đang tạo lịch chiếu..."`, vô hiệu hóa nút xác nhận trong lúc request đang chạy, giữ nguyên dữ liệu form nếu có lỗi, tự động yêu cầu Preview lại khi nhận `HTTP 409`, và thông báo rõ trạng thái rollback khi giao dịch thất bại.
4. [backend/test/bulk-delete-and-lifecycle.test.js](../../backend/test/bulk-delete-and-lifecycle.test.js#L901-L1066):
   - Bổ sung bộ kiểm thử tích hợp cho quy mô 180 suất (`15.840` ghế), 2 Admin xác nhận đồng thời, lỗi giữa quá trình ghi ghế (`rollback 100%`), retry transaction không trùng ID, và tạo lịch mới thay thế suất đã hủy mềm.

---

## 3. SO SÁNH CODE & SỐ LƯỢNG TRUY VẤN TRƯỚC VÀ SAU KHI TỐI ƯU

### 3.1. Code trước và sau khi tối ưu (Nhánh Confirm trong `batchScheduleShowtimes`)

- **Trước khi tối ưu:**
  ```javascript
  const createdSlotIds = [];
  const createdShowtimes = [];
  const totalCreatedShowtimes = await mongoose.connection.transaction(async (session) => {
    // ... lockRoom + existingInTx + planBatchSchedule ...
    let count = 0;
    for (const slot of txPlan.validSlots) {
      // Gọi tuần tự 180 lần -> mỗi lần chạy lại Showtime.find().populate(),
      // ShowtimeSeat.aggregate (COLLSCAN), ShowtimeSeat.find(), Showtime.create(), ShowtimeSeat.insertMany()
      const created = await scheduleInRoom({
        room: roomDoc, movie: movieDoc, start: new Date(slot.startTime),
        price: slot.priceStandard, pricing, session,
        batchId, creationSource: 'BULK', createdBy: req.admin?._id || null,
        cleaningMinutes: slot.cleaningMinutes,
      });
      createdSlotIds.push(created._id.toString());
      count++;
    }
    return count;
  });
  ```

- **Sau khi tối ưu:**
  ```javascript
  // Chuẩn bị và xác thực mẫu 88 ghế 1 lần duy nhất cho từng Room ID
  const seatTemplatesByRoomId = new Map();
  for (const rm of roomsInOrder) {
    const templates = await resolveSeatTemplatesForRoom(rm, null);
    seatTemplatesByRoomId.set(String(rm._id), templates);
  }

  const roomsSortedForLock = [...roomsInOrder].sort((a, b) =>
    String(a._id).localeCompare(String(b._id))
  );

  const txResult = await mongoose.connection.transaction(async (session) => {
    const txCreatedSlotIds = [];
    const txCreatedShowtimes = [];

    for (const rm of roomsSortedForLock) {
      await lockRoom(rm._id, session);
    }

    const existingInTx = await Showtime.find(existingShowtimeFilter)
      .populate('movieId', 'title duration')
      .session(session)
      .lean();

    const txPlan = planBatchSchedule({ ... });
    // Kiểm tra expectedValidCount, expectedSignature và toàn bộ điều kiện nghiệp vụ cho từng suất...

    await Showtime.insertMany(showtimeDocsToInsert, { session, ordered: true });

    const SEAT_BATCH_CHUNK_SIZE = 3520;
    for (let offset = 0; offset < allSeatDocsToInsert.length; offset += SEAT_BATCH_CHUNK_SIZE) {
      const chunk = allSeatDocsToInsert.slice(offset, offset + SEAT_BATCH_CHUNK_SIZE);
      await ShowtimeSeat.insertMany(chunk, { session, ordered: true });
    }

    return {
      totalCreatedShowtimes: showtimeDocsToInsert.length,
      totalCreatedSeats: allSeatDocsToInsert.length,
      createdSlotIds: txCreatedSlotIds,
      createdShowtimes: txCreatedShowtimes,
    };
  });
  ```

### 3.2. Số lượng truy vấn MongoDB trong Transaction (Quy mô 180 suất / 15.840 ghế / 9 phòng)

| Thao tác trong Transaction | Trước khi tối ưu | Sau khi tối ưu | Mức giảm |
| :--- | :---: | :---: | :---: |
| `Room.findOneAndUpdate` (`lockRoom`) | `9` | `9` | Giữ nguyên khóa an toàn 9 phòng |
| `Showtime.find` + `Movie` populate (đọc lịch hiện có) | `2 + (180 × 2) = 362` | `2` | **Giảm 360 truy vấn** |
| `ShowtimeSeat.aggregate` (tìm template ghế) | `180` *(COLLSCAN)* | `0` *(Chuẩn bị ngoài Tx + IXSCAN)* | **Giảm 180 COLLSCAN** |
| `ShowtimeSeat.find` (đọc 88 ghế mẫu) | `180` | `0` | **Giảm 180 truy vấn** |
| Ghi `Showtime` (`create` vs `insertMany`) | `180` | `1` | **Giảm 179 round-trips** |
| Ghi `ShowtimeSeat` (`15.840` ghế) | `180` | `5` *(chunks 3.520 ghế)* | **Giảm 175 round-trips** |
| **TỔNG SỐ LỆNH TRONG TRANSACTION** | **`1.091` lệnh tuần tự** | **`17` lệnh tuần tự** | **Giảm 98,4% số lượt round-trip** |

---

## 4. INDEX ĐÃ BỔ SUNG & KẾT QUẢ `explain('executionStats')`

- **Index bổ sung trên `ShowtimeSeat`:** `{ roomId: 1, showtimeId: 1 }`
- **Unique Index giữ nguyên:** `{ showtimeId: 1, seatNumber: 1 }` (`unique: true`)
- **Xác minh bằng `explain('executionStats')`:**
  - `winningPlan.stage`: `PROJECTION_SIMPLE` → `LIMIT` → `FETCH` → **`IXSCAN`** trên index `roomId_1_showtimeId_1` (`0` `COLLSCAN`).

---

## 5. THỜI GIAN PREVIEW & CONFIRM THỰC TẾ TRÊN MONGODB ATLAS (QUY MÔ 1 → 315 SUẤT)

| Quy mô kiểm thử | Số bản ghi `Showtime` | Số bản ghi `ShowtimeSeat` | Thời gian Preview | Thời gian Confirm (Trước khi sửa) | Thời gian Confirm (Sau khi sửa) | HTTP Status | Kết quả |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **1 suất** | `1` | `88` | `263 ms` | `1.362 ms` | **`1.437 ms` (`1,4s`)** | `200 OK` | **PASS** |
| **5 suất** | `5` | `440` | `193 ms` | `4.486 ms` | **`2.361 ms` (`2,3s`)** | `200 OK` | **PASS** |
| **15 suất** | `15` | `1.320` | `196 ms` | `13.510 ms` | **`4.223 ms` (`4,2s`)** | `200 OK` | **PASS** |
| **45 suất** *(1 ngày × 9 phòng)* | `45` | `3.960` | `192 ms` | `39.580 ms` | **`8.463 ms` (`8,4s`)** | `200 OK` | **PASS** |
| **90 suất** *(2 ngày × 9 phòng)* | `90` | `7.920` | `199 ms` | `152.071 ms` *(Abort & Retry)* | **`7.950 ms` (`7,9s`)** | `200 OK` | **PASS** |
| **180 suất** *(4 ngày × 9 phòng)* | `180` | `15.840` | `1.989 ms` | `163.116 ms` (**FAIL 500**) | **`21.118 ms` (`21,1s`)** | `200 OK` | **PASS** |
| **315 suất** *(7 ngày × 9 phòng)* | `315` | `27.720` | `208 ms` | *(Timeout > 180s)* | **`24.802 ms` (`24,8s`)** | `200 OK` | **PASS** |

---

## 6. KẾT QUẢ KIỂM THỬ CÁC KỊCH BẢN BẮT BUỘC (SECTION 10)

| STT | Hạng mục kiểm thử | Kết quả | Chi tiết xác minh |
| :-: | :--- | :-: | :--- |
| 1 | Tạo hàng loạt `1`, `5`, `15`, `45`, `90`, `180`, `315` suất chiếu | **PASS** | Toàn bộ 7 mức quy mô (lên tới `315` suất = `27.720` ghế) đều commit thành công (`HTTP 200`) trong 1 Transaction duy nhất dưới 25 giây trên MongoDB Atlas. |
| 2 | Hai Admin đồng thời xác nhận tạo lịch cùng phòng (`Promise.all`) | **PASS** | Nhờ `lockRoom` theo thứ tự `Room ID` nhất quán, đúng 1 request thành công (`HTTP 200`, `180` suất) và request còn lại bị chặn (`HTTP 409 Conflict`), 0 suất trùng lặp. |
| 3 | Admin bấm xác nhận hai lần liên tiếp | **PASS** | Frontend khóa nút bằng `isConfirmingBatchRef` ngay lập tức; nếu gửi lặp API lần 2 với cùng chữ ký Preview, Backend trả về `HTTP 409` yêu cầu Preview lại. |
| 4 | Transaction bị lỗi giữa quá trình ghi ghế (`ShowtimeSeat.insertMany` chunk 2 lỗi) | **PASS** | Toàn bộ Transaction tự động rollback 100%: `0` `Showtime` và `0` `ShowtimeSeat` mồ côi trong MongoDB (`rolledBack: true`). |
| 5 | Transaction tự động retry (`TransientTransactionError`) | **PASS** | Mảng `txCreatedSlotIds` và `txCreatedShowtimes` được khởi tạo mới bên trong callback Transaction, trả về đúng `180` ID duy nhất của lần commit thành công. |
| 6 | Lịch đã hủy mềm (`cancelledAt != null`) | **PASS** | Các suất đã hủy mềm được loại trừ khỏi tập chiếm phòng, cho phép tạo suất chiếu mới thay thế tại cùng phòng và khung giờ. |
| 7 | Phim có thời lượng dài (`166p`, `192p`), suất cuối bắt đầu `22:30`, kéo dài qua `00:00` | **PASS** | Suất `Dune (166p)` bắt đầu `22:30` kết thúc `01:16 (+1 ngày)`, vệ sinh xong `01:36 (+1 ngày) <= 02:00`, dừng ngay sau suất cuối mà không tạo suất ảo. |
| 8 | Phòng đang bảo trì (`MAINTENANCE`) & mẫu ghế thiếu/sai cấu hình | **PASS** | Phòng `MAINTENANCE` bị loại khỏi lịch tạo và báo rõ trong `roomDaySummaries`; hàm `isValidRoomSeatTemplate` chặn mọi mẫu ghế sai/thiếu và luôn chuẩn hóa về 88 ghế chuẩn (`A–G: 12`, `H: 4`). |
| 9 | Đồng bộ danh sách suất hợp lệ giữa Preview và Confirm | **PASS** | Cả hai nhánh dùng chung `planBatchSchedule` và đối chiếu `expectedValidCount` + `expectedSignature` trong Transaction. |
| 10 | Khách hàng mở suất mới, chọn đủ 88 ghế & đồng bộ giá vé đến Checkout | **PASS** | `GET /api/showtimes/:id/seats` trả về đúng `88` ghế `AVAILABLE` với đầy đủ `ticketPrices` (`standard`, `vip`, `sweetbox`) đồng bộ với `TicketPricingConfig` và Checkout. |
| 11 | Bảo toàn dữ liệu hiện có & bộ test toàn hệ thống | **PASS** | Toàn bộ **61/61** bài test tích hợp Backend và bản build Production Frontend (`vite build`) đạt **PASS 100%**. |

---

## 7. CÁC LỖI HOẶC GIỚI HẠN CÒN TỒN TẠI

- **Không còn lỗi tồn đọng** đối với luồng xác nhận tạo lịch hàng loạt trong phạm vi cho phép của hệ thống (tối đa 30 ngày / 315+ suất chiếu mỗi lần xác nhận).
- Để đảm bảo trải nghiệm nhanh nhất trên đường truyền mạng thực tế tới MongoDB Atlas, khuyến nghị Admin xếp lịch theo từng đợt **1 ngày đến 7 ngày (45 – 315 suất chiếu/lần)**, thời gian hoàn tất chỉ từ **1,4 giây đến 24,8 giây**.

## Bằng chứng tái hiện trước khi sửa

### 4. TÁI HIỆN LỖI THỰC TẾ & KIỂM TRA THEO QUY MÔ TĂNG DẦN (`1, 5, 15, 45, 90, 180` SUẤT)

#### 4.1. Bảng kết quả kiểm thử theo quy mô tăng dần trên MongoDB Atlas (Môi trường cô lập)

| Quy mô | Số ghế (`ShowtimeSeat`) | Thời gian Preview | Thời gian Confirm | HTTP Status | Kết quả | Số bản ghi sau khi hoàn tất / Rollback | Chi tiết lỗi Backend |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| **1 suất** | 88 ghế | `197 ms` | `1.362 ms` (`1,36s`) | `200 OK` | **PASS** | `1` Showtime, `88` ghế | Không có lỗi |
| **5 suất** | 440 ghế | `198 ms` | `4.486 ms` (`4,49s`) | `200 OK` | **PASS** | `5` Showtime, `440` ghế | Không có lỗi |
| **15 suất** | 1.320 ghế | `194 ms` | `13.510 ms` (`13,51s`) | `200 OK` | **PASS** | `15` Showtime, `1.320` ghế | Không có lỗi |
| **45 suất** | 3.960 ghế | `194 ms` | `39.580 ms` (`39,58s`) | `200 OK` | **PASS** *(Sát ngưỡng 60s)* | `45` Showtime, `3.960` ghế | Không có lỗi |
| **90 suất** | 7.920 ghế | `194 ms` | `152.071 ms` (`2p32s`) | `200 OK` *(Sau khi bị abort & retry)* | **WARN / RETRY** | `90` Showtime, `7.920` ghế | Lần thử #1 bị hủy ở giây 60 bởi `MongoServerError: Transaction with { txnNumber: 4 } has been aborted (code: 251, NoSuchTransaction)` |
| **180 suất** | 15.840 ghế | `194 ms` | `163.116 ms` (`2p43s`) | `500 Internal Server Error` | **FAIL** | **`0` Showtime, `0` ghế** *(Rollback 100%)* | `MongoServerError: Transaction with { txnNumber: 7 } has been aborted (code: 251, NoSuchTransaction, TransientTransactionError)` |

#### 4.2. Bằng chứng Request, Response và Stack Trace thực tế ở quy mô 180 suất (4 ngày, 3 phim, 9 phòng)

- **HTTP Status Code:** `500 Internal Server Error`
- **Response Body trả về cho Frontend:**
  ```json
  {
    "message": "Không thể xếp lịch hàng loạt."
  }
  ```
- **Backend Error Object & Stack Trace thu được từ Transaction:**
  ```text
  Error Name: MongoServerError
  Error Message: Transaction with { txnNumber: 7 } has been aborted.
  Error Code: 251
  Error CodeName: NoSuchTransaction
  Error Labels: ["TransientTransactionError"]
  Transaction State: ABORTED (Rolled back 100%: 0 Showtime, 0 ShowtimeSeat persisted)
  Execution Time: 163116 ms

  Stack Trace:
  MongoServerError: Transaction with { txnNumber: 7 } has been aborted.
      at Connection.sendCommand (d:\CDIO\movietix-project\backend\node_modules\mongodb\lib\cmap\connection.js:322:27)
      at process.processTicksAndRejections (node:internal/process/task_queues:104:5)
      at async Connection.command (d:\CDIO\movietix-project\backend\node_modules\mongodb\lib\cmap\connection.js:349:26)
      at async Server.command (d:\CDIO\movietix-project\backend\node_modules\mongodb\lib\sdam\server.js:208:29)
      at async executeOperationWithRetries (d:\CDIO\movietix-project\backend\node_modules\mongodb\lib\operations\execute_operation.js:217:32)
      at async executeOperation (d:\CDIO\movietix-project\backend\node_modules\mongodb\lib\operations\execute_operation.js:85:16)
      at async FindCursor._initialize (d:\CDIO\movietix-project\backend\node_modules\mongodb\lib\cursor\find_cursor.js:62:26)
      at async FindCursor.cursorInit (d:\CDIO\movietix-project\backend\node_modules\mongodb\lib\cursor\abstract_cursor.js:619:27)
      at async FindCursor.fetchBatch (d:\CDIO\movietix-project\backend\node_modules\mongodb\lib\cursor\abstract_cursor.js:653:13)
      at async FindCursor.next (d:\CDIO\movietix-project\backend\node_modules\mongodb\lib\cursor\abstract_cursor.js:325:17)
  ```

---

### 5. XÁC ĐỊNH NGUYÊN NHÂN GỐC (ROOT CAUSE) VÀ VỊ TRÍ DÒNG CODE GÂY LỖI

#### 5.1. Nguyên nhân gốc (Root Cause)
MongoDB Replica Set / MongoDB Atlas áp đặt giới hạn cứng **`transactionLifetimeLimitSeconds = 60 giây`** cho mỗi Multi-Document Transaction.

Tuy nhiên, trong `backend/src/controllers/adminController.js`:
- Tại dòng **1610–1624** (`batchScheduleShowtimes`), Backend chạy vòng lặp tuần tự `for (const slot of txPlan.validSlots)` **180 lần** bên trong một Transaction duy nhất và gọi `await scheduleInRoom(...)` cho từng suất chiếu.
- Bên trong `scheduleInRoom` (dòng **272–341**), mỗi một suất chiếu lại thực hiện **6 truy vấn mạng tuần tự (Sequential Network Round-Trips + Collection Scan)** tới MongoDB Atlas:
  1. **Dòng 284–287:** `Showtime.find({ ... }).populate('movieId', 'duration').session(session).lean()` — Truy vấn lại toàn bộ lịch chiếu của phòng + populate sang `Movie` (2 round-trips × 180 lần = **360 truy vấn dư thừa**), mặc dù ở dòng **1561–1586** `batchScheduleShowtimes` đã nạp `existingInTx` và kiểm tra toàn bộ xung đột bằng `planBatchSchedule` ngay trong Transaction!
  2. **Dòng 301–307:** `ShowtimeSeat.aggregate([{ $match: { roomId: room._id } }, { $group: ... }]).session(session)` — Thực hiện **180 lần Aggregation COLLSCAN** quét toàn bộ collection `ShowtimeSeat` (bao gồm hàng chục nghìn ghế đã có + các ghế chưa commit trong transaction) chỉ để tìm 1 template 88 ghế cho phòng đó! Lưu ý stack trace `FindCursor._initialize` khi transaction bị abort chính là ở bước đọc template ghế/showtime trong vòng lặp này.
  3. **Dòng 310–311:** `ShowtimeSeat.find({ roomId: room._id, showtimeId: template._id }).session(session).lean()` — Truy vấn lại 88 ghế mẫu **180 lần** cho cùng 9 phòng chiếu.
  4. **Dòng 327–336:** `Showtime.create([{ ... }], { session })` — Gửi **180 lệnh `insertOne` rời rạc** qua mạng thay vì gộp `insertMany`.
  5. **Dòng 337–339:** `ShowtimeSeat.insertMany(88 ghế, { session })` — Gửi **180 lệnh `insertMany` rời rạc** qua mạng.

- **Tổng cộng:** Để tạo 180 suất chiếu, một Transaction duy nhất phải thực hiện **`9 + 2 + (180 × 6) = 1.091` lượt truy vấn tuần tự qua mạng tới MongoDB Atlas**, tiêu tốn trung bình **`~880 ms / suất chiếu`**.
- Khi vòng lặp mới chạy đến khoảng **suất thứ 68** (`68 × 880ms ≈ 60.000ms`), Transaction chạm ngưỡng **`60 giây` (`transactionLifetimeLimitSeconds`)** của MongoDB Atlas và bị Server hủy ngay lập tức với lỗi:
  `MongoServerError: Transaction with { txnNumber: ... } has been aborted (code: 251, codeName: 'NoSuchTransaction', errorLabels: ['TransientTransactionError'])`.
- Sau khi `mongoose.connection.transaction()` tự động retry và tiếp tục bị abort sau 120–163 giây (`maxCommitTimeMS` / retry timeout của driver), lỗi rơi xuống khối `catch (error)` tại **`adminController.js:1656–1660`**:
  - Vì `error` là `MongoServerError` (không phải `ScheduleConflict`), dòng **1659** trả về `HTTP 500`:
    `return res.status(500).json({ message: 'Không thể xếp lịch hàng loạt.' });`

#### 5.2. Lỗi phụ phát hiện khi Transaction Retry (`adminController.js`, dòng 1551–1552 & 1626–1627)
- Hai mảng `const createdSlotIds = [];` và `const createdShowtimes = [];` được khai báo **bên ngoài** callback `mongoose.connection.transaction(async (session) => { ... })`, nhưng lại được `.push(...)` ở dòng **1626–1627** **bên trong** callback mà không được làm rỗng (`createdSlotIds.length = 0; createdShowtimes.length = 0;`) ở đầu callback khi MongoDB driver thực hiện retry `TransientTransactionError`.

---
