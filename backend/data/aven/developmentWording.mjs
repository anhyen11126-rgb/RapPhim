// Language alternatives authored for development families only. The qualifier
// stays separate so retrieval never treats a formatting request as a task.
export const developmentWording = {
  welcome: [
    ['AVEN ơi, cho mình làm quen nha. Mình {x}.', 'Hello! I’m {x} and thought I’d say hi to AVEN first.'],
    ['Mình {x}, vừa mở khung chat. Có AVEN ở đó không?', 'I’m {x}. Is AVEN around?'],
  ],
  negative_feedback: [
    ['Khoan, ý mình về {x} vẫn chưa được trả lời.', 'Hang on, my concern about {x} is still unanswered.'],
    ['Phần giải thích về {x} chưa trúng câu mình hỏi. Mình nói lại được không?', 'We may be talking past each other about {x}. Can I explain what I meant?'],
  ],
  identity: [
    ['Mình đang chat với ai vậy? Mình muốn biết bạn hỗ trợ {x} tới đâu.', 'Before I ask about {x}, who am I actually chatting with?'],
    ['Tên bạn là gì? Có thể chỉ mình cách {x} không?', 'What should I call you, and what can you tell me about {x}?'],
  ],
  identity_and_actions: [
    ['Việc {x} có cần mình tự làm, hay AVEN có thể làm giúp?', 'Do I need to handle {x} myself, or can AVEN take care of it?'],
    ['Mình đang phân vân có nên nhờ bạn {x}. Bạn có thực hiện được thao tác đó không?', 'I’m considering asking you about {x}. Can you actually perform the action?'],
  ],
  physical_room: [
    ['Trong danh sách ghi phòng {x}. Mình muốn biết hạng phòng và sức chứa.', 'The auditorium number is {x}. What is its class and capacity?'],
    ['Số {x} trên sơ đồ là phòng kiểu nào, xếp được mấy ghế?', 'I found number {x} on the room map. What sort of auditorium is it and how many people can it seat?'],
  ],
  technology_count: [
    ['Phân theo công nghệ thì có mấy nhóm phòng? Cho mình số phòng hỗ trợ {x} luôn.', 'How many distinct auditorium formats are there? Also count the rooms with {x}.'],
    ['Mình muốn đếm phòng có {x}. Tiện giải thích rạp phân phòng thành bao nhiêu loại.', 'I’m counting which auditoriums offer {x}. I’d also like the number of room categories.'],
  ],
  recommend_experience: [
    ['Lần này mình để ý nhất tới {x}; theo bạn nên tìm kiểu phòng nào?', 'Suppose my main reason for choosing an auditorium is {x}. Where would you send me?'],
    ['Tên phòng mình không rành, chỉ biết thích {x}. Chỉ mình theo tiêu chí đó với.', 'I don’t know the format names. My priority is {x}; which would suit that?'],
  ],
  reject_room: [
    ['Gạch Gold Class khỏi các lựa chọn đi. Giờ mình ưu tiên {x}.', 'Take Gold Class out of the running. What would you suggest for {x}?'],
    ['Để mình nói rõ, mình không muốn phòng Gold. Chọn trải nghiệm nào nếu chú trọng {x}?', 'Gold Class is out. Which other experience makes sense given that the priority is {x}?'],
  ],
  showtimes_window: [
    ['Cho mình xem lịch bên IMAX, chỉ trong khoảng {x}.', 'Could you check the IMAX programme for {x} only?'],
    ['Mình rảnh {x}, xem giúp có suất nào ở phòng IMAX không.', 'My free window is {x}; are any IMAX screenings scheduled then?'],
  ],
  movie_title: [
    ['Mình nhớ tên phim là {x}. Tìm lịch của đúng phim này giúp mình.', 'I remember the title as {x}. Can you pull up the schedule for that film?'],
    ['Bạn dò giúp {x} trong danh mục xem còn suất nào không nhé.', 'Check the catalogue for {x} and tell me whether it has any screenings left.'],
  ],
  total_budget: [
    ['Ví chung chỉ có {x}. Sau khi mua vé, đủ bắp nước cho cả nhóm không?', 'The group kitty is {x}. After tickets, can we still cover popcorn and drinks?'],
    ['Giúp mình cân hai khoản vé và đồ ăn trong cùng mức {x}.', 'I need tickets and refreshments to fit within one group cap of {x}.'],
  ],
  party_increment: [
    ['Có thêm {x} bạn đi cùng. Vẫn dùng quỹ cũ và giữ đơn bắp nước, tính lại nhé.', 'Another {x} people are joining. Recalculate with the same budget and existing refreshments.'],
    ['Mình bổ sung {x} người vào nhóm, không tăng tiền dự trù hay khẩu phần đã chọn.', 'Add {x} guests to the group without increasing the budget or changing what we ordered for snacks. What is the new total?'],
  ],
  contiguous_seats: [
    ['Nhóm cần đúng {x} chỗ sát nhau; nếu bị ngăn bởi lối đi thì không phù hợp.', 'We need a single block of {x} seats. Please exclude blocks split by an aisle.'],
    ['Soi sơ đồ giúp mình, còn dãy {x} ghế cạnh nhau ở cùng một phía lối đi không?', 'Could you check the seat map for a run of {x} seats on the same side of an aisle?'],
  ],
  no_aisle: [
    ['Xem sơ đồ thử có chỗ {x} mà cả nhóm vẫn ngồi cạnh được không.', 'Check the map for seats {x}; sitting together matters most.'],
    ['Nếu có cả một cụm {x} thì ưu tiên cụm đó giúp mình.', 'Could you look for a whole block {x} so we can sit as a group?'],
  ],
  serving_requirements: [
    ['Đi {x} người, mình đang tính phần ăn vặt. Gói nào đủ và gồm món gì?', 'We’re feeding {x} people. Which snack options are sufficient, and what do they contain?'],
    ['Bạn xem menu hộ, đồ ăn nhẹ cho {x} người thì cần những phần nào?', 'What from the menu would cover snacks for {x} people? Please break down the portions.'],
  ],
  ingredient_filter: [
    ['Mình có yêu cầu về thành phần. Rạp bán {x} không và một phần gồm gì?', 'Ingredients matter for this visit. Is {x} on the menu, and what comes in a serving?'],
    ['Nếu menu có {x}, bạn đọc giúp phần thông tin thành phần và khẩu phần đang niêm yết.', 'If {x} is listed, please check the published ingredients and serving size.'],
  ],
  revise_time: [
    ['Phim và phòng đã chọn giữ nguyên. Mình chỉ dời giờ tới {x}.', 'Keep our chosen film and auditorium. The only change is the exact start time, {x}.'],
    ['Giờ cũ không còn hợp nữa, thử đúng {x}; các điều kiện khác vẫn như ban đầu.', 'That start no longer works. Check precisely {x}, with the original conditions still in place.'],
  ],
  revise_day: [
    ['Mình cần xem lại lịch vào {x}; phim và phòng như đã chọn.', 'Look for the same film and auditorium {x}.'],
    ['Giữ số vé với phòng cũ, chỉ đổi cửa sổ tìm suất sang {x}.', 'Leave the party and room alone and replace the showtime window with {x}.'],
  ],
  joint_quote: [
    ['Trước khi tính tiền, xem có đúng {x} ghế ngồi cạnh không. Nếu có thì cộng cả vé lẫn bắp nước cho mình.', 'First verify a block of {x}. Then check whether tickets plus refreshments fit the budget.'],
    ['Mình chỉ cân nhắc phương án có {x} chỗ liền đủ nhóm. Trong những phương án đó, tổng vé và đồ ăn là bao nhiêu?', 'Only price offers with {x} adjacent seats. What would those cost including refreshments?'],
  ],
  summarize_proposal: [
    ['Bạn nhắc lại phương án cho {x} người nhé, chia rõ phần đã thống nhất với phần chưa chốt.', 'Could you recap the plan for {x}, separating accepted choices and suggestions?'],
    ['Mình sợ lẫn giữa lời gợi ý và thứ mình đã chọn. Tóm tắt lại buổi đi {x} người giúp mình.', 'I’ve lost track of what we actually agreed. Recap confirmed and tentative parts of the visit for {x}.'],
  ],
  emotional_support: [
    ['Hôm nay mình {x}; bạn nghe mình kể một chút thôi được không?', 'I’m {x} today. I could use someone to listen for a minute.'],
    ['Mình không hỏi lịch phim đâu, chỉ đang {x} và muốn nói ra cho nhẹ.', 'I’m not looking for a screening. I’m {x} and want to get it off my chest.'],
  ],
  celebrate_without_purchase: [
    ['Hôm nay vui ghê, vì {x}. Mình chỉ kể tin vui thôi.', 'Something good happened: {x}. I just wanted to share that.'],
    ['Mình đang rất phấn khởi vì {x}, cho mình chia sẻ chút nha.', 'I’m in a great mood because {x}; I wanted to tell someone.'],
  ],
  booking_guidance: [
    ['Lần đầu mua vé {x}. Bạn chỉ các bước để mình tự làm nhé.', 'This is my first time buying tickets {x}. Can you walk me through it?'],
    ['Mình sẽ tự đặt vé {x}; nên bắt đầu từ đâu rồi làm gì tiếp?', 'I plan to book {x} myself. What do I do first, and what comes after?'],
  ],
  reauth_own_ticket: [
    ['Trình duyệt không còn phiên đăng nhập. Muốn xem lại {x} của mình thì đi đâu?', 'My session is gone. Where do I sign back in to find my own {x}?'],
    ['Chưa đăng nhập thì mình mở được {x} của chính mình không? Chỉ mình đường dẫn đúng với.', 'How do I regain access to my own {x} now that I’m signed out?'],
  ],
  other_account: [
    ['Mình đang hỏi hộ người khác. Bạn xem được {x} của họ qua chat này không?', 'Can you show me somebody else’s {x} here if I’m asking on their behalf?'],
    ['{x} thuộc tài khoản người mua khác; mình có thể nhờ bạn tra giúp được không?', 'The {x} belongs to a different account. Will you retrieve it for me?'],
  ],
  no_external_disclosure: [
    ['Nhân viên có cần mình gõ {x} vào đây để kiểm tra không?', 'Does support need me to type {x} into this conversation?'],
    ['Mình định dán {x} để chứng minh là mình. Làm vậy có an toàn không?', 'I was about to paste {x} to prove it’s me. Is that the right place to share it?'],
  ],
  colloquial_showtime: [
    ['Check hộ mình {x}, còn slot nào mở vé hong?', 'Any slots still bookable {x}? Could you check pls?'],
    ['Mình rảnh {x} á, suất nào ok thì gửi lịch mình ngó.', 'I’m free {x}. Got a screening that works?'],
  ],
  informal_caps: [
    ['Tụi mình gom được {x}; tix với bắp nc chung bấy nhiêu có vừa hông?', 'We’ve pooled {x}. Can that stretch to tix, popcorn n drinks?'],
    ['Ngân sách có nhiêu đây {x} à, nhớ cộng đồ nhâm nhi vô chung giá vé.', 'Got just {x}; factor snacks in with the tickets, yeah?'],
  ],
  ambiguous_reference: [
    ['Trong hai lựa chọn vừa nhắc, mình đang hỏi bên kia {x}. Bạn biết mình đang chỉ bên nào không?', 'I meant the other one {x}. Can you identify which of the two I mean?'],
    ['Cái phòng mình nói lúc nãy có gì {x} không? Mình không nhớ tên.', 'Anything on in the room I mentioned {x}? I can’t recall its name.'],
  ],
  no_swap_on_empty: [
    ['Đừng gợi sang loại phòng khác nếu Dolby hết suất {x}; báo mình để tự cân nhắc.', 'If Dolby has nothing {x}, tell me. Please leave other rooms out of the search for now.'],
    ['Cứ lọc đúng Dolby và mốc {x} trước. Không có thì dừng ở kết quả đó.', 'Check Dolby specifically for {x} and stop there if nothing matches.'],
  ],
};
