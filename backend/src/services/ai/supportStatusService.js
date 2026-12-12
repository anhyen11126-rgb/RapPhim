import mongoose from 'mongoose';
import SupportTicket from '../../models/SupportTicket.js';
import { normalizeGenZVietnamese } from './intentService.js';

export function readSupportStatusRequest(message) {
  const text=normalizeGenZVietnamese(message);
  const code=/\bSPT-[A-Z0-9]{4,18}(?:-[A-Z0-9]{2,8})?\b/i.exec(message)?.[0];
  if (code && /\b(?:trang thai|kiem tra|tra cuu|xu ly|tiep nhan|da nhan|nhan chua)\b/.test(text)) {
    return {code:code.toUpperCase()};
  }
  const subject=/\b(?:phieu(?: ho tro| cskh)?|yeu cau (?:ho tro|cua (?:minh|toi))|tin nhan (?:ho tro|cskh))\b/.test(text);
  const state=/\b(?:trang thai|da (?:tiep )?nhan|tiep nhan chua|duoc tiep nhan|da xu ly|xu ly xong chua)\b/.test(text) ||
    /\b(?:nhan|xu ly)\b[^,.!?]*\bchua\b/.test(text);
  return subject && state ? {code:null} : null;
}

const statuses = {
  PENDING:'Phiếu đang chờ tiếp nhận.',
  PROCESSING:'Phiếu đang được xử lý.',
  RESOLVED:'Phiếu đã được hệ thống ghi nhận là đã giải quyết.',
};

export async function describeOwnSupportStatus(code, identity) {
  const supportLink='[Trung tâm hỗ trợ](/support)';
  if (!code) {
    return 'Mình chưa xác minh được tình trạng tiếp nhận của nhân viên. Nếu bạn đã gửi phiếu, hãy mở '+supportLink+' và dùng mã phiếu được cấp để tra cứu. Nếu chưa gửi, bạn có thể gửi yêu cầu tại đó.';
  }
  if (identity?.role!=='CUSTOMER' || !mongoose.isValidObjectId(identity.id)) {
    return 'Bạn có thể đăng nhập hoặc mở '+supportLink+' và dùng thông tin tra cứu đã được cấp cho phiếu. Mình chưa xác nhận trạng thái phiếu trong chat.';
  }
  try {
    const ticket=await SupportTicket.findOne({ticketCode:code,ownerId:identity.id})
      .select('status -_id').setOptions({timeoutMS:2000}).lean();
    return statuses[ticket?.status] ||
      'Mình chưa xác minh được phiếu này trong tài khoản của bạn. Bạn có thể kiểm tra lại tại '+supportLink+'.';
  } catch {
    return 'Mình chưa kiểm tra được phiếu lúc này. Bạn có thể thử lại tại '+supportLink+'.';
  }
}
