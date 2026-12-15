# D’AVENOR CINEMA

## Bảo toàn chức năng đã nghiệm thu

- Mốc ổn định đã nghiệm thu là SHA `63170629d86732a7c103e6b0ce72836415a67b1b`. Hồi quy đạt 154/154 và GitHub Actions PASS.
- Giữ nguyên giao diện, bố cục, màu sắc, công thức, nghiệp vụ và dữ liệu đã nghiệm thu. Không tự tối ưu, tái cấu trúc, xóa, thay thế hoặc bổ sung chức năng ngoài yêu cầu. Giữ các phần đang hoạt động đúng, kể cả khi có cách triển khai khác. Mọi thay đổi phải bảo toàn tính ổn định của các chức năng còn lại.
- Bảo vệ các phân hệ đã hoàn thành:
  - Quản lý phim, phòng chiếu và ghế.
  - Quản lý lịch chiếu và phân bổ phòng.
  - Đặt vé, thanh toán, hủy vé, đổi vé và hoàn tiền.
  - Bộ điều chỉnh số lượng bắp, nước và combo trong `CheckoutCombos.jsx` giữ logic đã nghiệm thu tại `a431206` và giao diện đã chốt tại `f9b2c11`. Số lượng 0 hiển thị `+ Thêm vào vé`. Khi đã thêm, hiển thị `− số lượng +`. Bấm tăng hoặc giảm một đơn vị, nhấn giữ bằng chuột hoặc cảm ứng tăng tốc dần và dừng khi thả. Cho phép nhập trực tiếp, giới hạn theo tồn kho và cập nhật tổng tiền tức thời. Bảo vệ giao diện và logic này theo quy tắc phê duyệt bên dưới.
  - Thống kê, doanh thu, chi phí, lợi nhuận, hiệu suất và quỹ dự phòng.
  - Quản lý đơn vé, khách hàng và xuất Excel.
  - Đăng ký, đăng nhập, phân quyền, OTP và Gmail API.
  - OTP qua Gmail OAuth2 đã nghiệm thu cho đăng ký và quên mật khẩu. Giữ scope `gmail.send`, cơ chế dùng Refresh Token để lấy Access Token, thời hạn và giới hạn gửi, giới hạn xác minh, mã dùng một lần và xử lý lỗi gửi. Chỉ thử gửi thật tới hộp thư được phép và dùng MongoDB cô lập cho dữ liệu kiểm thử. Xoay vòng thông tin xác thực theo phạm vi đã duyệt và giữ bí mật ngoài source, log và báo cáo.
  - Launcher Windows `scripts/dev.mjs` đã nghiệm thu tại `bcd8f7e`. Giữ lệnh `npm run dev` ở thư mục gốc, quản lý trực tiếp nodemon và Vite, kiểm tra frontend cổng 5173 và backend cổng 5000 với `LIVE`, `movietix_db` và checkout `SIMULATED`. Giữ xử lý Ctrl+C và đóng terminal, chỉ dừng tiến trình do launcher tạo, giải phóng cổng và báo lỗi thật khi tiến trình con dừng bất thường hoặc có xung đột cổng. Vận hành chuẩn giữ cơ chế tự tạo index của Mongoose và đồng bộ vòng đời suất chiếu. Khi sửa launcher đã được duyệt, kiểm tra ba chu kỳ khởi động và dừng liên tiếp trên Windows.
  - Đồng bộ dữ liệu MongoDB và cập nhật thời gian thực.
  - AVEN Customer/Guest đã nghiệm thu tại SHA `95fdd5ca0830997a06f610a6a2217be39d9cd636`, gồm hội thoại, tư vấn phim và lịch chiếu, ghế 2D/3D, báo giá, chuyển sang đặt vé, tra cứu vé theo quyền và CSKH hai chiều.
  - Mốc hoàn thiện AVEN Customer/Guest là `035d8b6`. Giữ quyết định intent đã kiểm chứng, ngữ cảnh phim, ngày, giờ và phòng, phương án đang chọn và yêu cầu đang chờ, kiểm tra ghế cho nhóm lớn, báo giá vé và bắp nước từ danh mục hiện hành, phụ thu, quyền tra vé và chuyển CSKH. Baseline phát hành là 199 PASS và 9 BLOCKED trên 208 ca A+B.
- Trước khi sửa code, xác định file cần sửa, phạm vi ảnh hưởng và chức năng phụ thuộc. Chỉ chỉnh sửa phần trực tiếp liên quan đến nhiệm vụ. Nếu cần thay đổi chức năng đã nghiệm thu, giải thích nguyên nhân, đánh giá ảnh hưởng và xin người dùng phê duyệt trước khi thực hiện.
- Giữ các bài test đã xác nhận nghiệp vụ đúng. Không xóa test hay sửa kỳ vọng chỉ để đạt PASS. Chạy kiểm thử tập trung sau mỗi nhiệm vụ có thay đổi code và chạy toàn bộ hồi quy trước khi push. Nếu phát hiện lỗi hồi quy ở chức năng đã hoàn thiện, khắc phục trước khi chuyển sang nhiệm vụ mới. Không ghi MongoDB chính để kiểm thử.
- AVEN Customer/Guest và CheckoutCombos đã chốt. Chỉ sửa lỗi thực tế đã tái hiện trong phạm vi được yêu cầu, kiểm tra lại luồng liên quan và bảo toàn baseline AVEN 199 PASS, 9 BLOCKED. Không tự nâng cấp, tối ưu hoặc train thêm. AVEN dùng API và dữ liệu nghiệp vụ đã xác minh của hệ thống hiện có.

**Nguyên tắc cao nhất: Hoàn thiện chức năng mới nhưng tuyệt đối không làm mất tính ổn định của chức năng cũ.**

## Cấu trúc

- `frontend/` dùng React, Vite và Axios. Trang khách hàng và Admin dùng API trong `src/services/api.js`, mặc định `http://localhost:5000/api`, có thể đặt `VITE_API_URL`.
- `backend/` dùng Node.js, Express và MongoDB/Mongoose. Đi từ `src/server.js` qua `src/routes/`, `src/controllers/`, `src/services/` và `src/models/`. Kiểm thử ở `backend/test/`, script dữ liệu ở `backend/scripts/`.
- Đối chiếu quy tắc từ source và test. `docs/admin-verification.md` và các báo cáo là ảnh chụp tại thời điểm nghiệm thu. Kiểm tra `/api/health` khi cần xác nhận backend, chế độ và database đang chạy.

## Phạm vi và dữ liệu

- Chỉ sửa phần được yêu cầu. Giữ thay đổi sẵn có trong workspace và tái sử dụng luồng hiện tại. Giữ bố cục, màu sắc, hiệu ứng, sơ đồ ghế, 3D và giao diện Admin trừ khi yêu cầu có chỉ định khác.
- Duy trì một website chính ở http://localhost:5173, dùng backend cổng 5000 và database nghiệp vụ `movietix_db`. Website phục vụ CDIO với checkout `SIMULATED`. Customer, Admin và AVEN dùng chung dữ liệu nghiệp vụ và đồng hồ hệ thống. Database CDIO cũ (`movietix_demo_cdio_db`) đã ngừng vận hành và được lưu trong bản sao mã hóa đã thử phục hồi. Nếu cần đối chiếu bản sao, chỉ thực hiện trong kiểm tra tự động cô lập theo phạm vi đã duyệt. Đối chiếu tên database thực tế trước mọi thao tác ghi.
- Dùng MongoDB cô lập có transaction cho kiểm thử ghi. Sao chép hoặc migration cần kiểm tra đích, sao lưu, chạy dry run và được người dùng phê duyệt trước khi áp dụng. Bảo toàn tài khoản, `_id`, phân quyền và liên kết dữ liệu gốc trong `movietix_db`. Không nhập tài khoản trình diễn, đơn thử hoặc dữ liệu kiểm thử từ CDIO vào bản chính. Không reset, seed, ghi đè hoặc xóa database, đổi ngày phát hành hay tạo lịch ngoài phạm vi được duyệt. Giữ Cinema Flagship và ánh xạ URL cũ. Lưu trữ Cinema phụ cần xác minh tham chiếu và phê duyệt.
- Đọc cấu hình mẫu trong `backend/.env.example`. Giữ bí mật, thông tin đăng nhập và dữ liệu cá nhân ngoài source, log và báo cáo.

## Tích hợp vào phiên bản chính

- Tái sử dụng giao diện, API và nghiệp vụ chung cho Admin và khách hàng. Đối chiếu từng nhóm chức năng CDIO với bản chính để tích hợp có chọn lọc.
- Dùng fixture cô lập cho kiểm thử tự động và dùng website chính cho kiểm thử thủ công. Chỉ cập nhật bản chính khi đúng phiên bản đã PASS và người dùng đã phê duyệt. Nếu có mục bắt buộc FAIL, chưa kiểm thử hoặc chưa nghiệm thu thì dừng cập nhật. Nếu phiên bản thay đổi sau nghiệm thu, kiểm thử và xin phê duyệt lại.
- Trả bảng nghiệm thu hai phía, Admin và khách hàng. Ghi kết quả thực tế và các mục chưa kiểm thử. Báo cáo sai lệch ngoài phạm vi và giữ nguyên các phần đó.

## Tự chủ và xác nhận

- Làm trực tiếp trên nhánh main cục bộ và dùng ứng dụng đang chạy tại http://localhost:5173. Chỉ commit, push hoặc deploy khi được duyệt. Việc tạo DEMO, website sandbox, cổng preview hoặc bản sao dự án cần phê duyệt riêng.
- Khi đối chiếu hội thoại AVEN với movietix_db, xác minh đúng tên database rồi dùng đường chạy chỉ đọc. Bỏ qua ghi log và lưu continuation, kiểm tra đa lượt với trạng thái giữ trong bộ nhớ. API chat mặc định có thể ghi log và continuation, nên không dùng đường ghi đó để thử với dữ liệu chính. Các bài test cần ghi dùng fixture MongoDB cô lập.
- Giữ các thay đổi AVEN đã nghiệm thu từ 349d328. Sửa theo nguyên nhân, kiểm thử tập trung phần thay đổi và các luồng liên quan. Không sửa theo từng câu hỏi hoặc train lại toàn bộ.
- Gộp lệnh và các lượt xin quyền liên quan khi công cụ hỗ trợ, tái sử dụng quyền đã cấp. Dùng lại kết quả audit và test còn hiệu lực. Chỉ kiểm tra lại khi có thay đổi hoặc cần xác minh kết quả.
- Chỉ xin phê duyệt nghiệp vụ bổ sung khi push GitHub, ghi DB chính hoặc thay đổi nghiệp vụ ngoài phạm vi đã duyệt. Các quy tắc bảo vệ dữ liệu, ENV và main vẫn áp dụng. Dừng và báo nếu xung đột không thể giải quyết an toàn.
- Khi người dùng đã duyệt đúng SHA và yêu cầu cập nhật main, tự hoàn thành kiểm tra, tích hợp, push, xác minh CI và dọn candidate an toàn sau khi thành công theo phạm vi được duyệt. Nếu SHA thay đổi sau nghiệm thu, kiểm thử phần bị ảnh hưởng và trình SHA mới để duyệt.
- Tuân thủ cơ chế bảo mật và quyền thực thi của công cụ. Xin quyền kỹ thuật khi công cụ yêu cầu, giới hạn theo thao tác cần thiết. Không bypass sandbox hoặc cấp quyền PowerShell toàn bộ.
- Báo cáo ngắn gọn SHA, PASS/FAIL, phần chưa kiểm thử và tình trạng tại http://localhost:5173.

## Push main an toàn

- Sau khi clone, dùng Node.js 24 và cài hook chung một lần bằng `git config --local core.hooksPath .githooks`.
- Trước khi push, chạy `git fetch origin main`, kiểm tra `git status` và diff đã stage. Giữ bản sao thay đổi local trước khi hợp nhất nếu cần. Hợp nhất `origin/main` và giải quyết hết conflict. Giữ cache, backup, tệp môi trường và thông tin xác thực ngoài commit.
- Kiểm tra trước bằng `node scripts/main-check.mjs check <SHA-origin-main> <SHA-HEAD>`. Sau đó chạy `git push origin main`. Hook đối chiếu SHA remote do Git báo, quét cả commit trung gian và kiểm thử snapshot đúng commit. Không bỏ qua hook hoặc force push. Nếu remote thay đổi, fetch, hợp nhất và kiểm thử lại.
- Hook và GitHub Actions chạy test backend khi backend hoặc mã dùng chung liên quan thay đổi, và build frontend khi frontend hoặc mã dùng chung thay đổi. Thay đổi tài liệu bỏ qua hai job này sau khi kiểm tra diff, conflict và dấu hiệu secret. Backend chỉ dùng MongoDB replica set cô lập của bộ test.
- Kiểm tra trạng thái **Main validation** trên GitHub sau push hoặc trên pull request vào main. GitHub Actions báo kết quả sau khi nhận thay đổi, còn hook chặn lỗi trước khi push từ máy đã cài.

## Nghiệp vụ cần giữ

- Lịch hàng loạt xét từng ngày theo giờ Việt Nam và tháng khởi chiếu. Suất bắt đầu trong 08:00–22:30, hoàn tất chiếu và vệ sinh trước hoặc đúng 02:00 hôm sau. Kiểm tra chồng lấn theo phòng. Preview và xác nhận dùng cùng quy tắc.
- Backend mở bán suất chưa bắt đầu trong cửa sổ do Admin cấu hình (mặc định 72 giờ), kể cả khi suất thuộc tháng kế tiếp và đúng kỳ phát hành của phim. Hạn hủy và đổi theo chính sách lưu trên đơn, mặc định 24 giờ. Đơn cũ thiếu snapshot dùng hạn 24 giờ. Chọn ghế không tạo khóa giữ ghế. Checkout định giá ở backend, dùng transaction cho ghế và đơn, và giữ index duy nhất `(showtimeId, seatNumber)`.
- Sau khi chuyển đổi được phê duyệt, bản chính tạm dùng thanh toán mô phỏng để hoàn thành CDIO. Gắn nhãn giao dịch và doanh thu mô phỏng, tách khỏi giao dịch và doanh thu đã xác minh. Khi thay module mô phỏng bằng thanh toán thật, giữ nguyên phân loại lịch sử và chỉ cấp vé thanh toán qua cổng sau IPN hoặc QueryDR đã xác minh. Sandbox chỉ dùng để kiểm thử tích hợp.

## Kiểm thử

### Chống hồi quy AVEN theo từng ca

- Sau mỗi lần sửa AVEN, chạy kiểm thử tập trung và đối chiếu các ID liên quan đã PASS. Trước nghiệm thu phát hành hoặc push, chạy lại và đối chiếu toàn bộ ID đã PASS ở baseline gần nhất đã xác minh. Ghi SHA, phiên bản bộ ca, chế độ Gemini hoặc fallback và điều kiện fixture của hai lượt. Đối chiếu từng ID kể cả khi tổng số PASS tăng.
- Với mỗi ca mất PASS, ghi ID, kết quả trước/sau, bằng chứng và nguyên nhân. Phân biệt lỗi runtime với timeout, quota, lỗi hạ tầng, fixture thiếu hoặc sai và thiếu tín hiệu chấm. Khôi phục điều kiện kiểm thử và chạy lại các ca bị chặn khi có thể.
- Khắc phục và kiểm thử lại mọi lỗi hồi quy runtime đã xác nhận trước khi tiếp tục nâng cấp. Giữ nguyên tiêu chí nghiệp vụ và bộ evaluation độc lập. Chỉ ghi PASS khi có bằng chứng mới trên SHA đang chấm. Các ca chưa đủ bằng chứng giữ trạng thái BLOCKED và lý do cụ thể.

- Chọn kiểm thử theo thay đổi. Backend chạy `node --test test/<file>.test.js` hoặc `npm test` từ `backend/` khi cần hồi quy rộng. Frontend chạy `npm run build` từ `frontend/` khi thay đổi có ảnh hưởng tới build.
- Đổi luồng qua giao diện, API hoặc dữ liệu thì xác minh đường đi thực tế tương ứng. Việc chỉ sửa tài liệu dùng kiểm tra diff và nội dung, bỏ qua test và build. Báo rõ phần chưa xác minh.
