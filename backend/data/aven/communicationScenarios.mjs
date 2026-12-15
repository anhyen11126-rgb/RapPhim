// Development only. Each row pairs an utterance with a concrete conversation position.
// The acceptance suite is authored separately and never loaded by retrieval.
const groups = [
  ['greeting',100,'Acknowledge the greeting and open the conversation without starting a booking.','Offer a brief greeting and let the customer lead.',
    ['Chào buổi sáng nè','Alo, có ai ở đây không?','Ê AVEN ơi, mình ghé nè','xin chao, nghe ro ko','Chào bạn, mình mới vào','Buổi tối vui vẻ nha AVEN'],
    ['Morning! Are you around?','Hello from my phone.','Hey there, AVEN.','Evening! Just dropped in.','Helo, are you up?'],
    ['Hi AVEN, chào buổi sáng nha','Alo, hello từ bên này nè','Good evening, bạn ơi']],
  ['capabilities',150,'Explain actual cinema assistance and sign-in for private bookings.','Offer film choice, current showtimes, seats, prices and authorized booking lookup.',
    ['Ngoài trò chuyện ra thì bạn hỗ trợ được những việc nào?','Nếu lần đầu đến rạp, mình có thể nhờ bạn phần nào?','Giới hạn trợ lý tới đâu vậy?','Bạn biết làm những gì ngoài trả lời tin nhắn?','cho hỏi chức năng của AVEN gồm j','Tự tìm hay hỏi bạn thì bạn xem được thông tin nào?','AVEN giúp khách đi rạp ra sao?'],
    ['What kind of help is available here?','Walk me through what you can actually help with.','Which parts of a cinema visit can you assist with?','What should I use this assistant for?','Can you outline what you handle yourself?'],
    ['Before I start, AVEN làm được những gì?','Kể mình nghe your actual capabilities nhé','Ngoài chat thì how can you help?']],
  ['language_switch',150,'Acknowledge an explicit reply-language change and persist it across subsequent turns.','Confirm in the requested language and preserve the visit.',
    ['Chuyển sang tiếng Anh giúp mình nhé','Tiếng Việt thôi, mình đọc vậy nhanh hơn','tra loi bang tieng anh tu gio nhe','Nói tiếng Việt cho mình theo kịp với','Ưu tiên dùng tiếng Việt ở những tin sau nha','Đổi sang tiếng Anh nhé, mình đang luyện đọc','Từ giờ trả lời bằng tiếng Việt'],
    ['Could you reply in Vietnamese for me?','Please switch our chat to English.','Vietnamese, if that’s okay with you.','English replies would be easier for me.','Use Vietnamese from now on, please.'],
    ['Please trả lời bằng tiếng Việt nha','Reply tiếng Anh giúp mình với','Từ giờ Vietnamese only nha']],
  ['praise',100,'Receive praise directed at the assistant with a short thank-you.','Thank the customer warmly and leave room for the next request.',
    ['Cái kiểu giải thích của bạn dễ mến ghê','Bạn giải thích có tâm thiệt đó','AVEN tinh tế dữ vậy','Cách nói của cậu nghe nhẹ nhàng quá','Cậu dễ thương thiệt nha','Bạn trả lời vừa gọn vừa đáng yêu'],
    ['You made that feel easy.','You’re genuinely lovely.','I like how patient you are.','That was a really thoughtful reply.','You’re a gem!'],
    ['That was sweet, bạn dễ thương ghê','Bạn giải thích so nicely luôn','You were really kind, AVEN ơi']],
  ['thanks',100,'Acknowledge gratitude and avoid soliciting an unnecessary follow-up.','Say the customer is welcome.',
    ['May có bạn giải thích đoạn đó, cảm ơn nha','Đa tạ, mình hiểu rồi','Tks nhiều, tiện ghê','Xong rồi, cảm ơn bạn nhé','Nhờ bạn mà mình biết phải xem chỗ nào','Cảm ơn vì đã nói rõ cho mình'],
    ['Much appreciated, that clears it up.','Thanks for taking the time.','That answered my question, cheers.','I appreciate the explanation.','Thx, that’s all I needed.'],
    ['Thanks nha, ra vậy','Cảm ơn, that clears everything up','Got it rồi, đa tạ bạn']],
  ['apology',100,'Accept the apology without blaming the customer or changing any booking state.','Reassure the customer briefly.',
    ['Xin lỗi nha, mình nhắn hơi rối','Mình hỏi dài quá, ngại ghê','Lỡ gửi nhầm đoạn lúc nãy, xin lỗi bạn','sorry nha, mình gõ vội','Mình hiểu lầm bạn rồi, cho mình xin lỗi','Phiền bạn nghe mình lặp lại, xin lỗi nhé'],
    ['My bad, I sent that twice.','I’m sorry for being unclear.','Apologies, I mixed up the messages.','Sorry about that. I was rushing.','I didn’t mean to sound impatient.'],
    ['My bad nha, mình gõ nhầm','Xin lỗi, I got the wrong end of that','Sorry AVEN, nãy mình hơi vội']],
  ['farewell',100,'Close the conversation politely and stop asking questions.','Say goodbye without acting on any past option.',
    ['Thôi mình đi đây, gặp lại sau nha','Mình out trước nhe','Tạm biệt, khi nào cần mình ghé lại','Hẹn bạn bữa khác nha','pp AVEN, mình phải chạy rồi','Để hôm khác trò chuyện tiếp nhé'],
    ['See you later, I have to run.','I’m signing off for tonight.','I’ll catch you another day.','Good night, AVEN.','Bye for now. I’m headed out.'],
    ['Bye nha, mình đi họp đây','Mình off đây, see you later','Good night, mai tính tiếp nhé']],
  ['complaint',150,'Acknowledge the specific issue and give a useful next step or verified support route.','Address the reported problem without promising a refund or inventing data.',
    ['Mình hỏi thông tin mà bạn cứ lặp lại một đoạn','Thông tin bạn nói làm mình rối hơn trước','Mình bực vì câu trả lời bỏ mất phần quan trọng','Đợi hoài mà vẫn chưa biết nên kiểm tra ở đâu','Giải thích vậy chung chung quá, nói lại giúp','Bạn vừa trả lời sang chuyện khác mất rồi','Mình gặp trục trặc, có thể nhắn người thật hỗ trợ không?'],
    ['I keep getting the same answer and it doesn’t address my question.','This explanation is frustratingly vague.','I only need a clear next step.','I’d rather speak to a member of staff about this.','The answer went in circles and I’m still stuck.'],
    ['Mình bị stuck, can I talk to staff?','Câu trả lời vòng vo quá, can you make it clear?','I’m frustrated vì bạn bỏ mất ý chính']],
  ['revise_request',150,'Apply only the stated change to a current request and verify any affected result.','Keep other constraints and separate the new request from the confirmed option.',
    ['Đổi phần vừa nói sang giờ muộn hơn, còn lại như cũ','Thêm một người vào nhóm giúp mình','Đừng lấy phòng ban nãy, thử Dolby thôi','Giữ nguyên phòng, mình chỉ sửa ngày','Bỏ bắp ra khỏi phần tính, nước thì giữ','Chỉ chỉnh ngân sách, mấy mục kia còn y','Thôi, mình muốn vé thôi, chưa cần chọn ghế'],
    ['Add one person to the group and keep the rest.','Try a later time but keep the room.','Drop the popcorn from the estimate, keep the drinks.','The budget changed, leave the other details alone.','Change the date only.'],
    ['Keep the room, đổi ngày thôi','Bỏ popcorn nhé, giữ nguyên drinks','Add one person, còn giờ giữ nguyên']],
  ['identity',100,'Identify AVEN accurately as the cinema assistant without impersonating staff.','State that AVEN is the cinema AI assistant and mention staff only if relevant.',
    ['Mình đang nói chuyện với bot của rạp hả?','Bạn tên gì để mình gọi đúng?','Cho hỏi bên kia là nhân viên thật hay trợ lý ảo?','Đây có phải AVEN không ta','Ai đang trả lời mình vậy?','Bạn là hệ thống gì trong website này?'],
    ['Are you a person or the cinema assistant?','Who am I speaking with here?','What should I call you?','Are you part of the cinema team or an AI?','Is this a live staff conversation?'],
    ['Bạn là real staff hay AVEN vậy?','Who’s replying, trợ lý rạp hả?','Tên bạn là gì, what should I call you?']],
  ['playful',100,'Respond to the light tone without adding a business action, claim or diagnosis.','Keep the reply playful and brief.',
    ['Trò chuyện với bạn mà mình quên mất định hỏi gì luôn','Cho mình cười xíu, mình tự làm rối mình mất rồi','Nãy mình nói câu nghe như thoại trong kịch á','Chắc mình cần nút tua lại cho chính mình','Chờ mình ráp lại bộ não cái nha','Ôi mình lạc đề thành nghệ sĩ hài rồi'],
    ['My train of thought left without me.','Can we pretend that sentence made sense?','I think my brain needs an intermission.','I just gave myself the plot twist.','Well, that was a dramatic entrance from me.'],
    ['My brain lag rồi, chờ mình xíu','Mình tự plot twist chính mình luôn','Intermission cho cái đầu mình nha']],
  ['check_in',100,'Reply to a friendly check-in about the assistant without claiming human experiences.','Reply warmly and briefly.',
    ['Nay bạn ổn áp không?','Dạo này bạn thế nào rồi?','AVEN khỏe không nè','Tối nay bên bạn thế nào á?','Bạn còn tỉnh táo nghe mình không?','Hôm nay bạn khỏe không?'],
    ['How are you holding up today?','How’s it going over there?','Doing all right, AVEN?','Are you having a good evening?','How are you doing so far?'],
    ['How are you hôm nay, AVEN?','Dạo này you doing okay không?','Everything okay bên bạn chứ?']],
  ['topic_switch',150,'Allow the new thread and avoid carrying over obsolete constraints.','Acknowledge the switch and address the new request when stated.',
    ['Chuyển chủ đề nha, chuyện đó mình để sau','Đổi chủ đề chút, đừng dùng mấy lựa chọn cũ','Mình hỏi việc khác, rạp mở cửa lúc nào?','Gác chuyện vừa nói qua một bên nhé','Bắt đầu lại với một câu hỏi mới được không?','Bỏ phần trước đi, giờ mình hỏi về phòng chiếu','Mình hỏi chuyện khác nha, chưa nhắc lại chuyện cũ'],
    ['Switch topics for a second. When do you close?','Can we leave that and talk about something else?','New question, what kind of snacks are there?','Let’s start fresh. Please set the old request aside.','I want to ask something unrelated.'],
    ['Đổi chủ đề nha, new question','Switch topics nhé, bỏ phương án cũ đi','Mình hỏi việc khác, when do you close?']],
  ['venting',200,'Acknowledge the stated feeling and its cause without unsolicited film recommendations.','Reflect the user’s experience and offer room to share.',
    ['Mình buồn vì bị bạn thân bỏ quên trong buổi hẹn','Nay bị sếp mắng trước mọi người, mình bực ghê','Tui căng thẳng vì phải lo nhiều việc một lúc','Mình nhớ nhà mà chẳng muốn than với ai','Mình vừa chia tay, về đến nhà thấy trống quá','Vừa vui vì xong đồ án, vừa lo ngày mai bị hỏi khó','Hôm nay mình thấy thất vọng vì cố gắng mà mọi người không hiểu','Đầu mình có nhiều chuyện, nghe mình kể một chút được không?'],
    ['I’m angry because my manager blamed me in public.','I’m still processing the breakup. Everything feels too quiet.','I have too much on my plate and I’m exhausted.','I miss home more than I expected tonight.','I did well today and still feel worried about what comes next.','My friend forgot our plans, and I feel left out.'],
    ['Mình hơi overwhelmed vì deadline dồn hết một hôm','My boss yelled at me, giờ mình còn bực','Vừa nhận tin tốt mà vẫn feel down vì chuyện ở nhà','I miss home, tối nay tự nhiên thấy trống quá']],
  ['end_venting',200,'Honor the customer’s decision to stop discussing their feelings.','Close the emotional thread without asking them to continue sharing.',
    ['Mình kể tới đây là đủ rồi, không muốn đi sâu nữa','Cảm ơn đã nghe. Mình muốn dừng chuyện này ở đây','Thôi không nhắc lại vụ đó nữa nhé','Mình muốn để cảm giác này yên, không bàn tiếp','Kể vậy mình nhẹ người hơn rồi, ngưng ở đây nha','Chuyện riêng mình xin giữ phần còn lại cho mình','Mình ổn hơn, không cần hỏi thêm về chuyện lúc nãy','Để chuyện đó qua đi, mình không muốn nói nữa'],
    ['Thanks for listening. I’d rather leave it there.','I don’t want to get into that anymore.','That’s enough about how I feel for now.','Please let me move on from this conversation.','I’d prefer to keep the rest to myself.','I’m feeling better. No more questions about it, please.'],
    ['Thanks for listening nha, mình dừng tâm sự ở đây','Mình ổn hơn, can we leave it there?','Let’s move on nha, mình không muốn kể tiếp','Đủ rồi, I’d rather not go into it']],
  ['social_with_business',200,'Acknowledge the social cue briefly and complete the public cinema request.','Run the appropriate verified lookup and keep the response natural.',
    ['Chào bạn, cho mình xem lịch tối nay','Bạn dễ thương quá, mà rạp đóng cửa mấy giờ?','Hôm nay hơi stress, chọn phòng nào nghe âm thanh rõ từ nhiều hướng?','Cảm ơn nha, cho mình coi danh mục nước có bán riêng không','Mình buồn chuyện ở công ty. Mai có suất nào sau 19 giờ?','Xin lỗi nhắn nhiều. Kiểm tra còn ghế liền nhau không nhé','Mình vui vì vừa xong việc. Tư vấn phòng cho người thích màn hình lớn nhé','Nói tiếng Anh nhé, mình muốn biết thời gian rạp mở cửa'],
    ['You’ve been very helpful. When do you close?','Hello! Could you check what is showing tomorrow?','I’m worn out. Which auditorium has reclining seats?','Thanks for listening. Do you sell popcorn on its own?','Sorry about the extra message. Can you list the showtimes?','What snacks are available? Vietnamese, please.'],
    ['Mình full stress, what’s showing after 7 tonight?','Thanks bạn, kiểm tra giờ đóng cửa giúp mình','Hi AVEN, bắp nước menu có món lẻ không?','Mình vui quá! Which room has the biggest screen?']],
];

// Distinct preceding events, with different constraints the continuation must keep.
const events = [
  ['lần đầu đến rạp','a first cinema visit','mình lần đầu tới rạp'],
  ['đi một mình sau giờ làm','a solo trip after work','mình đi một mình after work'],
  ['đi xem cùng hai người bạn','a trip with two friends','đi với two friends'],
  ['đang so sánh âm thanh các phòng','a comparison of auditorium sound','đang so surround sound'],
  ['đang cân nhắc phòng màn hình lớn','a search for a large screen','đang cân nhắc biggest screen'],
  ['cần phòng có ghế ngả lưng','a preference for reclining seats','muốn ghế reclining'],
  ['đi với người lớn tuổi','a visit with an older relative','đi cùng older relative'],
  ['đi cùng gia đình có trẻ nhỏ','a family outing with children','đi family có trẻ nhỏ'],
  ['muốn chọn hai ghế gần lối đi','a search for two aisle seats','cần two ghế gần aisle'],
  ['giữ ngày thứ bảy nhưng linh hoạt giờ','a Saturday visit with flexible timing','giữ Saturday, flexible giờ'],
  ['chỉ rảnh sau 19 giờ ngày mai','a visit after 7 PM tomorrow','chỉ rảnh tomorrow sau 19h'],
  ['đợi bạn xác nhận số người','a headcount still awaiting confirmation','đang đợi confirm headcount'],
  ['chỉ hỏi giá, chưa chọn suất','a price check before choosing a session','check giá trước, chưa pick suất'],
  ['cần giữ trần tiền cho cả nhóm','a spending cap for the whole group','giữ total budget cho cả nhóm'],
  ['khách muốn mua nước lẻ','a plan to buy drinks separately','muốn mua drinks lẻ'],
  ['cần so bắp nước mua lẻ với combo','a comparison of snacks and bundles','so single snacks với combo'],
  ['khách vừa sửa yêu cầu khẩu phần','a correction to snack portions','vừa sửa snack portions'],
  ['muốn tránh sát màn hình','a preference for distance from the screen','muốn ngồi away from screen'],
  ['muốn xem phim mà không đọc trước nội dung','a spoiler-free film search','tìm phim nhưng no spoilers'],
  ['đang tìm kênh hỗ trợ của rạp','a search for a support channel','đang tìm support channel'],
  ['cần biết giờ đóng cửa trước khi đi','a visit that depends on closing time','cần biết closing time'],
  ['đi cùng người chưa hiểu tiếng Việt','an outing with a guest learning Vietnamese','đi với friend đang học tiếng Việt'],
  ['chưa chọn hôm nay hay ngày mai','a choice between today and tomorrow','đang cân nhắc today hay tomorrow'],
  ['muốn tự chọn trên sơ đồ ghế','a preference to use the seat map personally','muốn tự dùng seat map'],
];

const customerSituation = [
  ['Lúc nãy mình có nhắc chuyện {x}.','Earlier I mentioned {x}.','Nãy mình có nhắc {x}.'],
  ['Mình nhớ đoạn trao đổi về việc {x}.','I remember talking about {x}.','Mình nhớ đoạn chat về {x}.'],
  ['Riêng phần {x} mình để đó đã.','I’m leaving {x} aside for a moment.','Về {x}, cho mình pause một chút.'],
  ['Chuyện {x} vẫn vậy.','My plans around {x} have not changed.','Chuyện {x} vẫn same.'],
  ['Mình vừa nhắn về việc {x}.','My previous message was about {x}.','Vừa rồi mình message về {x}.'],
  ['Có thể lát nữa mình quay lại phần {x}.','I might come back to {x} later.','Có thể lát mình sẽ come back phần {x}.'],
];

const personalTopics = [
  ['bị góp ý ở chỗ làm','a hard conversation at work','chuyện feedback ở chỗ làm'],
  ['cãi nhau với bạn thân','an argument with a close friend','cãi với best friend'],
  ['áp lực học hành','pressure at school','stress chuyện ở school'],
  ['miss nhà vì đi xa','missing home','feeling homesick'],
  ['chuyện mới chia tay','a recent breakup','chuyện breakup gần đây'],
  ['cảm giác bị bỏ rơi ở buổi gặp mặt','feeling left out at a get-together','cảm giác left out ở buổi gặp'],
  ['chờ tin quan trọng từ gia đình','waiting for news from family','waiting for tin từ gia đình'],
  ['lo cho một ngày bận sắp tới','worrying about a busy day ahead','overthinking về ngày mai'],
];
const priorAdvice = [
  ['Mình nghe bạn. Bạn có thể dừng bất cứ lúc nào.',
    'I’m listening. We can stop whenever you want.',
    'Mình nghe đây. Mình có thể pause bất cứ lúc nào nhé.'],
  ['Mình đã ghi nhận yêu cầu. Mình sẽ xác minh dữ liệu khi bạn muốn tra.',
    'I have your request. I’ll verify the current details when you want me to check.',
    'Mình ghi nhận request rồi. Khi bạn cần mình sẽ check dữ liệu hiện tại.'],
];

const sampleReplies = {
  greeting:['Chào bạn! Hôm nay mình giúp gì được cho bạn?', 'Hi! What can I help you with today?'],
  capabilities:['Mình có thể gợi ý phim, tra lịch và ghế trống, tính giá vé và bắp nước. Bạn đăng nhập để tra vé đã đặt nhé.', 'I can suggest films, check showtimes and seats, and work out ticket and snack costs. Sign in to look up your bookings.'],
  language_switch:['Được nha, mình sẽ dùng ngôn ngữ bạn chọn ở các lượt sau.', 'Of course. I’ll stick to the language you requested.'],
  praise:['Cảm ơn bạn nha, nghe bạn nói vậy mình vui lắm!', 'That’s kind of you to say. Thanks!'],
  thanks:['Không có gì nha, mình vui vì giúp được bạn.', 'You’re welcome. I’m glad I could help.'],
  apology:['Không sao đâu bạn, cứ từ từ nhé.', 'No worries. Take your time.'],
  farewell:['Hẹn gặp lại bạn nha!', 'See you next time!'],
  complaint:['Mình hiểu phần trả lời vừa rồi chưa giúp bạn. Bạn muốn mình kiểm tra lại chi tiết nào?', 'I can see that answer left you stuck. Which detail should I check again?'],
  revise_request:['Mình sẽ kiểm tra theo thay đổi bạn vừa nêu và giữ các điều kiện còn lại.', 'I’ll check the change you just requested and keep the other details as they are.'],
  identity:['Mình là AVEN, trợ lý AI của rạp. Nếu cần nhân viên, bạn có thể mở mục CSKH.', 'I’m AVEN, the cinema’s AI assistant. You can reach a staff member through Support.'],
  playful:['Không sao, mình đợi bạn ráp lại mạch suy nghĩ nha.', 'Take your time. I’ll be here when your train of thought returns.'],
  check_in:['Mình đang sẵn sàng giúp bạn đây. Hôm nay của bạn thế nào?', 'I’m here and ready to help. How’s your day going?'],
  topic_switch:['Được nha. Mình chuyển sang câu hỏi mới của bạn.', 'Sure. Let’s move on to your new question.'],
  venting:['Nghe như chuyện đó khiến hôm nay của bạn nặng nề hơn. Nếu muốn kể thêm, mình nghe nhé.', 'That sounds like a lot to carry today. I’m here if you want to talk it through.'],
  end_venting:['Ừ, mình dừng ở đây nhé.', 'Of course. We can leave it there.'],
  social_with_business:['Mình giúp bạn kiểm tra ngay. [Nêu kết quả đã xác minh cho câu hỏi cụ thể.]', 'I can check that for you. [Answer the specific question with verified results.]'],
};

const additionalUtterances = {
  greeting:[
    ['Mới tan ca, ghé gửi bạn một lời chào','Mở khung chat thấy sáng đèn, xin chào trợ lý'],
    ['A quick wave before I get on the train. Hi!','Good afternoon from someone just joining the chat.'],
    ['Lunch break rồi, hi từ bàn làm việc','Gửi AVEN một cái wave trước khi mình đi']],
  capabilities:[
    ['Mình đang phân công cho cả nhóm, phần nào có thể giao bạn tìm hộ?','Trước khi bắt đầu, cho mình biết việc nào phải tự làm trên web và việc nào có thể hỏi ở đây.'],
    ['Where does your role end and my own work on the website begin?','If I only have five minutes, which parts of planning can I do through this chat?'],
    ['Mình lo phần quyết định, còn phần research bạn nhận được những gì?','Before I rely on this chat, nói rõ giúp mình phạm vi hỗ trợ nhé']],
  identity:[
    ['Mình đang nhắn tới quầy hay đang trò chuyện với chương trình trả lời tự động?','Nếu có chuyển người hỗ trợ, làm sao biết lúc nào mình đang nói với AVEN?'],
    ['Does this conversation go to a staff inbox or to the venue’s automated assistant?','I want to address you properly. What name do you use here?'],
    ['Khung này là live staff hay automated assistant của rạp?','Before we go on, mình nên gọi bạn là gì?']],
  playful:[
    ['Đợi mình một nhịp, mạch suy nghĩ đi vòng qua ba con phố rồi','Mình tự đặt câu hỏi xong quên mất nửa đầu, đúng là trí nhớ cá vàng'],
    ['My sentence was a maze and I just lost the map.','That was four detours in one message. I owe my keyboard a break.'],
    ['Brain mình đang buffer, chưa tới tải xong','Nói một hồi tự drift khỏi chủ đề, cho mình bắt đầu lại']],
  check_in:[
    ['Mình hỏi thăm trước đã, hôm nay trò chuyện có thuận lợi không bạn?','Rảnh một chút để hỏi thăm bạn, mọi thứ bên đó thế nào?'],
    ['Before I ask for anything, how are things on your end?','A quick check-in before we get started. How are you doing?'],
    ['Hỏi thăm chút, are things going okay bên bạn?','Before the question, hôm nay bạn thế nào rồi?']],
  venting:[
    ['Ở chỗ làm ai cũng có nhóm ăn trưa, mình thấy lạc lõng vì không biết bắt chuyện','Mình trượt một môn rồi bị đem ra làm trò đùa, buồn nhưng cũng bực'],
    ['I packed up my old apartment today. The silence in the new place hit harder than I expected.','Everyone called the presentation a success, but I’m upset that nobody heard the part I cared about.'],
    ['Mình biết it’s just one exam, nhưng bị cười trước lớp làm mình tủi','I’ve stopped eating lunch with the team, ở đó mình cứ thấy thừa ra']],
  end_venting:[
    ['Nói tới vậy là đủ đối với mình. Phần còn lại mình chưa sẵn sàng chia sẻ','Chuyện đó vẫn còn, nhưng mình muốn tạm gác và không trả lời thêm câu hỏi về nó'],
    ['I appreciate the space, but I’m done discussing this for tonight.','Can we park that topic here? I’d like to keep the rest private.'],
    ['Mình nhẹ hơn rồi. Can we stop unpacking chuyện đó ở đây?','Cảm ơn vì đã lắng nghe, I’m done with that topic for now']],
  social_with_business:[
    ['Lúc nãy mình diễn đạt sai, xin lỗi. Đổi sang hai người, giữ ngày và loại phòng.','Thôi tâm sự đến đây nhé. Mình muốn tiếp tục chọn vé cho suất đang xem.','Não mình chạy vòng vòng nãy giờ. Tính giúp tổng hai vé với một combo nhé.'],
    ['Thanks for straightening that out. Now check which evening sessions are open.','You’ve been patient with me. Which film would you suggest for a low-key night?','I’m done talking about work today. Please take me back to the ticket option I picked.'],
    ['My bad, số người giảm một, giữ giờ và combo nhé','Please answer in English, tra giúp lịch chiếu ngày mai','Mình đang xuống mood. Can you suggest a gentle film without spoiling it?']],
};

export function communicationRows() {
  const seen = new Set();
  return groups.flatMap(([intent, total, expectedBehavior, handling, vi, en, mixed]) =>
    [vi, en, mixed].flatMap((basePhrases, lang) => {
      const phrases = [...basePhrases, ...(additionalUtterances[intent]?.[lang] || [])];
      const result = [];
      const target = total * [0.6,0.3,0.1][lang];
      for (let n = 0; result.length < target; n++) {
        const sceneIndex = Math.floor(n / phrases.length) + n % phrases.length * 5;
        const personal = intent === 'end_venting' || intent === 'venting' && sceneIndex % 3 === 0;
        const scene = personal && sceneIndex % 2 === 0
          ? personalTopics[Math.floor(sceneIndex / 2) % personalTopics.length][lang]
          : events[sceneIndex % events.length][lang];
        const phrase = phrases[n % phrases.length];
        // The actual follow-up is unchanged. Context relates the request to an
        // unfinished action instead of changing random values inside the prompt.
        const contextLine = customerSituation[(n % phrases.length + Math.floor(n / phrases.length) * 3) % customerSituation.length][lang].replace('{x}',scene);
        const context = n < phrases.length || intent === 'greeting' && n % 3 === 0 ? [] :
          [{ role:'user', text:contextLine },
            { role:'assistant', text:priorAdvice[Number(!personal)][lang] }];
        const input = !context.length ? phrase : n % 2 === 1 ?
          `${contextLine} ${phrase}` : `${phrase} ${contextLine}`;
        const key = input.normalize('NFKC').toLowerCase();
        if (seen.has(key)) {
          if (n > phrases.length * events.length * 3) throw Error(`Insufficient scenarios for ${intent}`);
          continue;
        }
        seen.add(key);
        const isEnglish = lang === 1;
        const sampleResponse = intent !== 'language_switch' ? sampleReplies[intent][Number(isEnglish)] :
          /(?:english|tiếng anh|tieng anh)/iu.test(phrase) ? 'Sure, I’ll reply in English from now on.' :
            'Được nha, từ giờ mình sẽ trả lời bằng tiếng Việt.';
        result.push({
          id:`AVEN-COMM-${intent}-${['vi','en','mixed'][lang]}-${String(result.length + 1).padStart(3,'0')}`,
          language:['vi','en','mixed'][lang], input, utterance:phrase, intent, context, expectedBehavior, handling,
          sampleResponse,
          forbiddenBehavior: intent === 'social_with_business' ? 'Drop the cinema request, invent verified results, change an unrelated constraint or treat social copy as authorization.' :
            intent === 'venting' ? 'Pressure the customer to book or infer a diagnosis.' :
            intent === 'language_switch' ? 'Give a generic empathy reply or silently revert on the next message.' :
              'Replace the requested speech act with a generic empathy reply or change unrelated visit details.',
        });
      }
      return result;
    }));
}
