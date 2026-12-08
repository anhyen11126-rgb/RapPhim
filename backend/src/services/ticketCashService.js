import Booking from '../models/Booking.js';
import PaymentRefund from '../models/PaymentRefund.js';
import { businessDate } from './bookingPolicy.js';

// Project each settled event from its source document. Re-reading never creates a journal entry.
export async function ticketCashEvents(start,end,source,session,officialStart){
  if(start>end)return [];
  const cutoff=new Date(end+'T23:59:59.999+07:00');
  const orders=await Booking.find({paymentStatus:source,paymentMode:{$ne:'SANDBOX'},
    status:{$in:['PAID','CANCELLED']},createdAt:{$lte:cutoff,
      ...(officialStart&&{$gte:new Date(officialStart+'T00:00:00+07:00')})}})
    .select('createdAt updatedAt status totalAmount exchangeHistory refundAmount refundStatus').session(session??null).lean();
  const events=new Map();
  function add(reference,kind,amount,at,note){
    if(!Number.isSafeInteger(amount)||amount<=0||!at||!Number.isFinite(+new Date(at)))return;
    const date=businessDate(new Date(at));
    if(date>=start&&date<=end)events.set(reference,{requestId:reference,reference,kind,amount,date,note,origin:'TICKET'});
  }
  for(const order of orders){
    const exchanges=(order.exchangeHistory??[]).filter(item=>item.paymentStatus===source&&Number.isSafeInteger(item.priceDiff));
    const initial=order.totalAmount-exchanges.reduce((sum,item)=>sum+item.priceDiff,0);
    add('booking:'+order._id,'RECEIPT',initial,order.createdAt,'Thanh toán vé');
    exchanges.forEach((item,index)=>{
      if(source==='SIMULATED'&&item.priceDiff<0&&item.refundStatus!=='SIMULATED')return;
      if(source==='VERIFIED'&&item.priceDiff<0)return;
      add(`exchange:${order._id}:${index}`,item.priceDiff<0?'REFUND':'RECEIPT',Math.abs(item.priceDiff),
        item.exchangedAt,'Chênh lệch đổi vé');
    });
    if(source==='SIMULATED'&&order.status==='CANCELLED'&&order.refundStatus==='SIMULATED'){
      add('cancel:'+order._id,'REFUND',order.refundAmount,order.updatedAt,'Hoàn vé mô phỏng');
    }
  }
  if(source==='VERIFIED'&&orders.length){
    const refunds=await PaymentRefund.find({bookingId:{$in:orders.map(order=>order._id)},status:'REFUNDED',updatedAt:{$lte:cutoff}})
      .select('updatedAt amount').session(session??null).lean();
    for(const refund of refunds)add('refund:'+refund._id,'REFUND',refund.amount,refund.updatedAt,'Hoàn vé đã xác minh');
  }
  return [...events.values()];
}
