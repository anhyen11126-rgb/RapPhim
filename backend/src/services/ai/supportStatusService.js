import mongoose from 'mongoose';
import SupportTicket from '../../models/SupportTicket.js';

const statuses = {
  PENDING:'Phiếu đang chờ tiếp nhận.',
  PROCESSING:'Phiếu đang được xử lý.',
  RESOLVED:'Phiếu đã được hệ thống ghi nhận là đã giải quyết.',
};

export async function describeOwnSupportStatus(code, identity) {
  const supportLink='[Trung tâm hỗ trợ](/support)';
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
