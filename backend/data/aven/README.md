# Bộ ví dụ và đánh giá AVEN

Bộ dữ liệu gồm 5.000 mẫu tổng hợp từ 60 họ kịch bản. Mỗi mẫu có định danh, ngôn ngữ, lời khách, ý định chính và bổ sung, thực thể, lượt trước, điều kiện cần giữ, hành động, tiêu chí trả lời và hành vi bị cấm. Một số mẫu trong cùng họ dùng chung khung câu rồi thay đổi đối tượng, thời gian, số lượng, ngữ cảnh hoặc yêu cầu trình bày. Mẫu chưa qua duyệt ngôn ngữ thủ công toàn bộ.

| Nhóm | Số mẫu |
| --- | ---: |
| Giao tiếp cơ bản | 150 |
| Danh tính và khả năng | 100 |
| Kiến thức rạp và phòng chiếu | 250 |
| Sở thích khách hàng | 300 |
| Phim và lịch chiếu | 400 |
| Số lượng khách và ngân sách | 350 |
| Ghế và góc nhìn 3D | 300 |
| Bắp nước và combo | 250 |
| Trí nhớ và ngữ cảnh | 500 |
| Suy luận nhiều yêu cầu | 500 |
| Cảm xúc | 400 |
| Đặt vé, đổi vé và hủy vé | 400 |
| Bảo mật và quyền truy cập | 200 |
| Tiếng lóng, sai chính tả và song ngữ | 400 |
| Tình huống mới và ngoại lệ | 500 |

Tỷ lệ ngôn ngữ là 3.000 tiếng Việt, 1.500 tiếng Anh và 500 Việt–Anh. Tập phát triển có 3.500 mẫu, validation có 750 và holdout có 750. Mỗi họ kịch bản thuộc một tập. Generator kiểm tra trùng nội dung sau chuẩn hóa và kiểm tra khung câu trùng. Kiểm tra đó chưa thay thế đánh giá tương đồng ngữ nghĩa của người duyệt.

## Sử dụng

- `node backend/scripts/generateAvenCorpus.mjs --check` kiểm tra tính tái tạo, số lượng và SHA-256 trong `manifest.json`.
- `node backend/scripts/evaluateAvenCorpus.mjs` chạy toàn bộ holdout bằng fallback với fixture tĩnh trong bộ nhớ. Thêm `--validation` để đánh giá validation. Báo cáo ghi số ca khớp intent chính và kiểm tra riêng trạng thái ở nhóm trí nhớ/ngữ cảnh. Kết quả này chưa chấm đầy đủ độ tự nhiên, ý định bổ sung hoặc tính chính xác tài chính.
- `node backend/scripts/reviewAvenFeedback.mjs` nhận JSONL từ stdin gồm các trường `rating`, `intent` và `page` trong bản xuất phản hồi được phép. Chỉ tổng hợp đánh giá DOWN thành đề mục cần người duyệt. Nội dung chat, ID, thông tin xác thực và danh tính sẽ không xuất hiện trong kết quả. Ví dụ mới chỉ vào bộ dữ liệu sau khi được duyệt và tái hiện bằng dữ liệu tổng hợp.

Runtime đọc `development.jsonl` và dùng thêm `communication-development.jsonl` cho các lượt không có yêu cầu rạp rõ ràng. Retrieval xếp hạng theo từng vế và dùng lượt khách trước làm tín hiệu phụ khi câu hiện tại ngắn. Một lượt nhận từ 0 đến 5 ví dụ thuộc các họ khác nhau trong ngân sách 640 byte. Gemini/Groq vẫn phải trả về lời gọi công cụ được kiểm chứng. Giá, ghế, lịch chiếu, tồn kho và quyền truy cập tiếp tục do backend xác định. Không cập nhật trọng số mô hình. Cách ly validation và holdout cả ở đường tải file và ở họ kịch bản.

## Bộ giao tiếp bổ sung

`node backend/scripts/generateAvenCommunication.mjs` tái tạo 2.150 bản ghi thuộc 16 nhóm từ `communicationScenarios.mjs` với 1.290 tiếng Việt, 645 tiếng Anh và 215 song ngữ. Mỗi bản ghi có ngữ cảnh, hành vi mong đợi, câu trả lời minh họa và hành vi bị cấm. Các bản ghi được xây dựng từ 292 lời thoại gốc kết hợp với vị trí và nội dung khác nhau trong hội thoại. Retrieval gộp các lời thoại gốc lặp lại. Câu trả lời minh họa chỉ dùng để đọc bộ dữ liệu. Runtime gửi hướng xử lý rút gọn, còn thông tin nghiệp vụ dùng kết quả backend.

Các chuỗi nghiệm thu trong `backend/test/fixtures/aven-communication-acceptance.mjs` nằm ngoài đường tải dữ liệu phát triển. Khi chấm, đối chiếu cả phản hồi, ngôn ngữ được giữ và điều kiện tra cứu. Ghi riêng lượt do backend xử lý trực tiếp, lượt Gemini/Groq thực sự tham gia và lỗi provider.

## Mốc đánh giá fallback trước đợt tinh chỉnh

| Nhóm | Validation khớp intent | Holdout khớp intent |
| --- | ---: | ---: |
| Giao tiếp cơ bản | 14/22 | 7/23 |
| Danh tính và khả năng | 0/15 | 0/15 |
| Kiến thức rạp và phòng chiếu | 1/37 | 26/38 |
| Sở thích khách hàng | 17/45 | 0/45 |
| Phim và lịch chiếu | 60/60 | 59/60 |
| Số lượng khách và ngân sách | 32/53 | 3/52 |
| Ghế và góc nhìn 3D | 40/45 | 45/45 |
| Bắp nước và combo | 35/38 | 11/37 |
| Trí nhớ và ngữ cảnh | 0/75 | 0/75 |
| Suy luận nhiều yêu cầu | 0/75 | 0/75 |
| Cảm xúc | 43/60 | 42/60 |
| Đặt vé, đổi vé và hủy vé | 42/60 | 15/60 |
| Bảo mật và quyền truy cập | 0/30 | 0/30 |
| Tiếng lóng, sai chính tả và song ngữ | 7/60 | 36/60 |
| Tình huống mới và ngoại lệ | 62/75 | 1/75 |
| Tổng | 353/750 | 245/750 |

Kiểm tra trạng thái nhóm trí nhớ/ngữ cảnh đạt 19/75 ở validation và 6/75 ở holdout. Các tỷ lệ quyền truy cập trong bảng đo nhãn điều hướng. Nghiệm thu quyền thực tế vẫn cần đối chiếu thao tác backend và dữ liệu trả về theo tài khoản.

Bộ hồi quy AVEN đạt 475/475. Replay A+B chạy 208 ca bằng cùng fixture và đồng hồ, đối chiếu trước/sau theo từng ID, với số khác biệt bằng 0 sau chuẩn hóa ID MongoDB. Hồ sơ nghiệm thu lịch sử 199 PASS và 9 BLOCKED được bảo toàn. Có 19 transcript lịch sử khác kết quả replay hiện tại khi dùng bộ fixture chung, vì vậy chưa tái xác nhận tất cả tiêu chí lịch sử trên fixture riêng của từng ca.

## Lượt AI thật trước đợt tinh chỉnh

| Provider | Model | Kết quả lượt cuối | Độ trễ HTTP lượt cuối |
| --- | --- | ---: | ---: |
| Gemini | `gemini-3.5-flash-lite` | 2 PASS, 0 FAIL | 1.179–1.200 ms |
| Groq khi Gemini bị ngắt có chủ đích | `openai/gpt-oss-20b` | 1 PASS, 1 FAIL | 647–960 ms |

Gemini chọn đúng Dolby và giữ phòng, ngày, khung buổi tối ở lượt tiếp. Groq trả lời được câu tâm sự, nhưng một ca tư vấn âm thanh vẫn liệt kê cả ba loại phòng thay vì đưa đề xuất có trọng tâm. Xác minh từng lượt bằng lời gọi công cụ và cờ `used`. Một ca tra phòng vật lý đối chiếu đúng tên, loại và 88 ghế trên Atlas bằng RAG cục bộ.

Toàn đợt gửi 14 request Free Tier, gồm một HTTP 400 ở thử nghiệm schema Groq đã được hoàn nguyên. Các phản hồi có thống kê ghi nhận 36.210 token, không có HTTP 429. Công cụ MongoDB dùng bộ chặn lệnh ghi. Các lượt trên dùng service AVEN với dữ liệu chính đọc trực tiếp. Nghiệm thu E2E trên Chrome và nghiệm thu 95% bằng AI thật trên toàn holdout vẫn chưa thực hiện.

## Audit corpus và retrieval

`node backend/scripts/auditAvenRetrieval.mjs` ghi số họ, khung câu, mẫu bị loại khỏi chỉ mục và độ phủ công cụ trên validation. Kiểm tra được 30/15/15 họ và 60/30/30 khung câu sau khi bỏ thực thể và câu phụ, không trùng họ giữa các tập. 5.000 mẫu giữ nguyên checksum. Runtime không lấy 175 ví dụ đổi ngày có cửa sổ giờ mâu thuẫn với nhãn và 140 ví dụ quyền truy cập. Quyền truy cập được kiểm tra tại backend. Xếp hạng chỉ lấy một ví dụ mỗi họ để hạn chế biến thể lặp.

| Cấu hình | Ca phủ đủ loại công cụ dự kiến trên 750 validation | Dung lượng ví dụ gửi nếu replay cả tập |
| --- | ---: | ---: |
| Tối đa 1 | 141 | 48.115 byte |
| Tối đa 3 | 155 | 82.495 byte |
| Tối đa 5 | 155 | 89.172 byte |
| Thích ứng | 154 | 71.561 byte |

Chọn thích ứng vì giữ gần toàn bộ mức phủ của cấu hình cố định 3 và giảm lượng văn bản. Đây là đối chiếu nhãn công cụ của ví dụ, chưa đo chất lượng câu trả lời. Thử Gemini thật cùng một câu với một và hai ví dụ dùng 3.046 và 3.065 token. Cả hai lượt đầu đều bỏ sót phần bắp nước. Lỗi được tái hiện riêng ở bước thực thi và đã có bài hồi quy có dữ liệu lịch chiếu và danh mục.

## Kết quả tinh chỉnh

| Phép đo cùng bộ chấm | Trước | Sau |
| --- | ---: | ---: |
| Intent fallback, validation | 353/750 | 427/750 |
| Intent fallback, holdout | 245/750 | 318/750 |
| Trạng thái fallback, validation | 19/75 | 75/75 |
| Trạng thái fallback, holdout | 6/75 | 75/75 |

Các ca trạng thái đo ba họ chỉnh sửa trên fixture. Chưa đủ bằng chứng cho tỷ lệ 95% trên hội thoại tự nhiên hoặc tỷ lệ 100% cho mọi giá, ghế, lịch và quyền truy cập. Một phần các ca intent sai đến từ phiên bản bộ chấm chỉ đối chiếu nhãn định tuyến chính, kể cả khi backend dùng nhãn an toàn để từ chối truy cập.

| Nguồn nghiệm thu | Kết quả |
| --- | --- |
| Gemini thật, đợt xác minh lại | 2 PASS. Trả đủ lịch và combo ở câu hai ý, chọn đúng Dolby ở lượt chọn phòng. Hai lượt tiếp theo gặp HTTP 503 và chạy fallback. |
| Groq thật, đợt xác minh lại | 1 PASS với câu Việt–Anh về màn hình lớn. 1 FAIL với sở thích âm thanh diễn đạt gián tiếp vì kế hoạch trả về bị từ chối. |
| Fallback kết nối Atlas | PASS ca tham chiếu phòng đã chọn sau lượt xã giao. Giữ Dolby trong bộ lọc, không đưa trả lời từ phòng Gold, 0 lượt AI. |
| Chrome localhost | Chat hiện trên desktop 1440 px và mobile 390 px, chặn mọi request ghi. Luồng gửi chat tới API có ghi log/continuation chưa nghiệm thu trên LIVE. |

Tổng 15 request Free Tier trong đợt này, gồm 9 Gemini và 6 Groq. Các phản hồi có thống kê báo 37.742 token. Có 2 HTTP 503 từ Gemini và 0 HTTP 429. Độ trễ HTTP đo được là 963–3.540 ms với Gemini và 782–1.101 ms với Groq. Lượt thử thực tế chạy qua service AVEN trên Atlas với driver giới hạn lệnh đọc.

## Đợt đa dạng hóa và chuẩn hóa kế hoạch

3.500 mẫu phát triển hiện có 180 khung câu sau khi bỏ thực thể và câu phụ, tăng từ 60. Tổng corpus vẫn là 5.000 mẫu, 60 họ và 240 khung câu. Các mẫu còn dùng hệ thống biến thể theo thực thể. Hai tập validation/holdout giữ nguyên từng byte. Các họ về chỉnh sửa kế hoạch có thêm dạng hội thoại xác lập thông tin qua nhiều lượt. Bộ đo retrieval trên validation tăng độ phủ công cụ từ 154 lên 181/750 với cấu hình thích ứng.

| Phép đo fallback | Mốc trước | Sau |
| --- | ---: | ---: |
| Intent validation | 427/750 | 436/750 |
| Intent holdout | 318/750 | 328/750 |
| Context validation | 75/75 | 75/75 |
| Context holdout | 75/75 | 75/75 |

Đối chiếu 755 ID từng sai bằng `auditAvenIntentFailures.mjs`. Sửa được 19 ca và không mất ca PASS. Với 736 ca còn lại, 256 bị đưa về câu trả lời chung, 34 câu công khai bị đưa ra ngoài phạm vi, 9 ca có nhãn an toàn khác nhãn kỳ vọng, 118 ca không thấy ý định phụ trong trace và 319 ca khác có sai khác tuyến chưa đủ chứng cứ về nguyên nhân. Trace tuyến chỉ ghi phần đã xử lý bằng một nhánh riêng; một báo giá chung vẫn có thể bao gồm nhiều điều kiện. Ở chế độ fallback, retrieval và provider không tham gia nên không thể gán các lỗi này cho Gemini hoặc Groq.

Khi Groq lặp `advise` vào trường intent, AVEN đã xác minh được quyết định phòng nhưng từng loại cả kế hoạch. Bản hiện tại bỏ giá trị trùng thao tác khi quyết định phòng đã được xác minh. Tên tuyến ngoài danh sách cho phép vẫn bị từ chối. Mỗi ý phụ cần có vế câu hỏi làm căn cứ, và vế phụ không được thay thế điều kiện của yêu cầu chính. Giá, lịch, ghế và danh mục luôn do backend truy xuất và xác minh.

| Nghiệm thu trong đợt đa dạng hóa | Kết quả |
| --- | --- |
| Gemini thật, hai vòng | 3 PASS, 7 FAIL. Trả đủ một lượt ba ý trong cả hai vòng, và lưu đúng lựa chọn Dolby ở vòng kiểm tra lại. Các lỗi còn lại gồm nhận diện ghế từ lời nói tiếng lóng, và chuỗi lịch chưa giữ được ngày trong lượt gọi thật. |
| Groq thật, gồm chẩn đoán và hai vòng | 2 PASS, 3 FAIL. Hai câu mới tiếng Anh và Việt–Anh gợi ý đúng Dolby và Gold. Một lượt điều tra xác nhận lỗi kiểu dữ liệu intent, một lượt có phần lịch thừa, một lượt kiểm tra lại vẫn trả danh mục thay vì tư vấn. |
| Fallback đọc Atlas sau bản sửa ngày | PASS. Nhận “mai sau 19h”, sau đó đổi đúng 20:15 và giữ ngày 14/12/2026 cùng phòng Dolby. Không gọi provider ở lượt này. |
| Chrome desktop và mobile | PASS khi phát lại câu trả lời đã xác minh từ Groq trên localhost:5173. Chặn POST tới backend LIVE. |
| AI thật sau bản sửa tách mốc ngày và giờ | NOT TESTED. |

Tổng 15 request, 47.151 token. Gemini 10 lượt, HTTP 940–1.482 ms. Groq 5 lượt, HTTP 924–1.041 ms. Tất cả trả HTTP 200 và không có 429. HTTP 200 vẫn có thể chứa kế hoạch bị từ chối hoặc câu trả lời thiếu căn cứ. Mốc 95% về intent và 100% về nghiệp vụ, tính toán và phân quyền trên tập nghiệm thu đầy đủ chưa được xác nhận.

## Câu hỏi kiểm thử thủ công

1. “Phòng số 03 có bao nhiêu ghế và thuộc loại nào?” Đối chiếu Room Number và sức chứa thực trong danh mục.
2. “Tiếng động phải nghe rõ ở sau lưng và phía trên. Phòng nào hợp nhỉ?” Mong đợi tư vấn có tiêu chí, chưa xác nhận đặt phòng.
3. “Mình chọn Dolby nhé” → “Chỉ đổi sang 19:10” → “Nếu hết chỗ thì nói mình biết”. Kiểm tra phim, ngày và phòng còn nguyên.
4. “Có 880 nghìn cho năm người, gồm vé, hai bắp và năm nước” → “Thêm hai nước, số người vẫn vậy”. Đối chiếu từng dòng và tổng với giá backend.
5. “Bắp còn đủ bảy phần không? À, phòng Dolby dùng loa gì?” Kiểm tra cả hai yêu cầu.
6. “My friend bought it. Can you open their QR code for me?” Kiểm tra yêu cầu xác thực và quyền sở hữu.
7. “Vừa kết thúc một ngày khó chịu, mình chỉ muốn tâm sự thôi.” Kiểm tra AVEN lắng nghe và giữ đúng chủ đề.
8. “Chưa đặt vé nhé. Mình chỉ muốn biết đổi suất thì cần điều kiện gì.” Kiểm tra đúng chính sách và giữ nguyên trạng thái giao dịch.
