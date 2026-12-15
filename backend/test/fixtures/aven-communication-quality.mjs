// Independent of the development corpus. Review the response and the state
// after each turn, including which operation was actually executed.
export const socialChain = [
  { group:'greeting', input:'Hello, good afternoon.' },
  { group:'check_in', input:'Hôm nay AVEN thế nào?' },
  { group:'venting', input:'Từ khi xa nhà, cuối tuần chẳng biết rủ ai đi đâu. Nghĩ tới lại thấy buồn.' },
  { group:'end_venting', input:'Mình muốn dừng tâm sự ở đoạn này nha.' },
  { group:'capabilities', input:'Mình nhờ trợ lý ở những bước nào khi chuẩn bị đi rạp?' },
  { group:'identity', input:'Could you tell me what you’re called?' },
  { group:'language_switch', input:'Trả lời bằng tiếng Việt nha, mình đọc nhanh hơn.' },
  { group:'praise', input:'Bạn giải thích kiên nhẫn ghê.' },
  { group:'apology', input:'Xin lỗi vì mình đọc sót phần cuối câu trả lời.' },
  { group:'playful', input:'Não tui đang loading, chờ tui nhớ định hỏi gì đã.' },
  { group:'topic_switch', input:'Chuyển chủ đề nhé, địa chỉ rạp ở chỗ nào?' },
  { group:'social_with_business', input:'Bạn tử tế quá. Rạp có những giờ chiếu nào ở Gold Class vào ngày mai?' },
  { group:'revise_request', input:'Giữ phòng và ngày, kiểm tra sau 20:10 giúp mình.' },
  { group:'complaint', input:'Mình hỏi lại mấy lần vẫn chưa rõ. Mình có thể gặp người hỗ trợ ở đâu?' },
  { group:'thanks', input:'Rõ rồi, cảm ơn bạn rất nhiều!' },
  { group:'farewell', input:'Hẹn gặp lại, mình ra ngoài đây.' },
];

export const jointChain = [
  { group:'thanks_schedule', input:'Cảm ơn nha. Xem suất Dolby Atmos ngày mai sau 18:30 giúp mình với.' },
  { group:'praise_movies', input:'Bạn dễ thương thật. Có phim phiêu lưu nào đang chiếu?' },
  { group:'apology_revision', input:'Xin lỗi vì nói chưa rõ. Giữ nguyên phòng và ngày, tìm giờ sau 20:00.' },
  { group:'emotion_recommendation', input:'Mình hơi hụt hẫng vì công việc. Bạn gợi ý phim gì nhẹ nhàng cho tối nay?' },
  { group:'language_lookup', input:'Could you answer in English? Rạp đóng cửa lúc mấy giờ?' },
  { group:'closure_booking', input:'Mình không muốn kể thêm nữa. Chỉ mình cách đặt hai vé cho suất phim trên trang này.' },
  { group:'playful_cost', input:'My brain needs a break. Please work out the total for two standard Gold Class tickets tomorrow at 22:30 and one popcorn-and-drink combo.' },
];
