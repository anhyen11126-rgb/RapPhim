import mongoose from 'mongoose';
import { businessDate } from './bookingPolicy.js';
import { ticketCashEvents } from './ticketCashService.js';
import { getFilmBusinessRevision } from './filmBusinessConfigService.js';

const accountSchema = new mongoose.Schema({
  _id: String, start: String, operating: Number, reserve: Number, monthlyBudget: Number,
  version: Number, sequence: Number, adminId: String,
}, { timestamps: true, autoCreate:false, autoIndex:false });
const entrySchema = new mongoose.Schema({
  source: String, requestId: String, date: String, kind: String, amount: Number,
  reference: String, note: String, adminId: String, sequence: Number,
}, { timestamps: true, autoCreate:false, autoIndex:false });
entrySchema.index({ source: 1, requestId: 1 }, { unique: true });
entrySchema.index({ source: 1, date: 1, sequence: 1 });
const Account = mongoose.model('CinemaCashAccount', accountSchema);
const Entry = mongoose.model('CinemaCashEntry', entrySchema);

export const cashSource = () => process.env.PAYMENT_MODE?.trim().toLowerCase()==='simulated'?'SIMULATED':'VERIFIED';
const failure = (message,status=400) => Object.assign(new Error(message), { status });
const money = value => Number.isSafeInteger(value)&&value>=0;
const validDay = value => typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
const kinds = ['PAYABLE','PAYMENT','RESERVE_IN','RESERVE_OUT'];
const legacyTicket = entry => entry.kind==='RECEIPT'||entry.kind==='REFUND';
const sorted = entries => entries.sort((a,b)=>a.date.localeCompare(b.date)||(a.sequence??0)-(b.sequence??0));

export async function configureCash(input,adminId,source=cashSource(),today=businessDate(new Date())) {
  const {start,operating,reserve,monthlyBudget,version,confirmed}=input;
  const officialStart=(await getFilmBusinessRevision())?.model?.officialStart;
  if(confirmed!==true||!validDay(start)||start>today||officialStart&&start<officialStart||![operating,reserve,monthlyBudget,version].every(money))
    throw failure('Kiểm tra ngày mở sổ, số tiền và xác nhận trước khi lưu.');
  const current=await Account.findById(source).lean();
  if(!current&&version===0){
    try { return await Account.create({_id:source,start,operating,reserve,monthlyBudget,sequence:0,version:1,adminId}); }
    catch(error){ if(error.code!==11000)throw error; throw failure('Cấu hình đã thay đổi. Tải lại báo cáo.',409); }
  }
  const changed=current&&(start!==current.start||operating!==current.operating||reserve!==current.reserve);
  const result=await Account.findOneAndUpdate({_id:source,version,...(changed?{sequence:0}:{})},
    {$set:{start,operating,reserve,monthlyBudget,adminId},$inc:{version:1}},{returnDocument:'after'}).lean();
  if(!result)throw failure('Cấu hình đã thay đổi hoặc đã phát sinh giao dịch. Tải lại báo cáo.',409);
  return result;
}

function applyEntry(state, entry) {
  const {kind,amount,reference,requestId}=entry;
  if(kind==='RECEIPT'){ state.receipts+=amount; state.operating+=amount; }
  if(kind==='REFUND'){ state.refunds+=amount; state.operating-=amount; }
  if(kind==='PAYABLE'){ state.payables+=amount; state.open.set(requestId,amount); }
  if(kind==='PAYMENT'){
    state.paid+=amount; state.operating-=amount;
    state.open.set(reference,(state.open.get(reference)??0)-amount);
  }
  if(kind==='RESERVE_IN'){ state.added+=amount; state.operating-=amount; state.reserve+=amount; }
  if(kind==='RESERVE_OUT'){ state.used+=amount; state.operating+=amount; state.reserve-=amount; }
}

function balances(account, entries) {
  const state={operating:account.operating,reserve:account.reserve,receipts:0,refunds:0,payables:0,paid:0,added:0,used:0,open:new Map()};
  for(const entry of entries)applyEntry(state,entry);
  return state;
}

export async function postCash(input,adminId,source=cashSource(),today=businessDate(new Date())) {
  const {kind,amount,requestId,confirmed}=input;
  const note=String(input.note??'').trim(),reference=String(input.reference??'');
  if(confirmed!==true||!kinds.includes(kind)||!money(amount)||amount===0||
    typeof requestId!=='string'||!/^[-\w]{16,80}$/.test(requestId)||!note||note.length>300||reference.length>80)
    throw failure('Kiểm tra số tiền, diễn giải và xác nhận giao dịch.');
  if(!await Account.exists({_id:source}))throw failure('Cần thiết lập số dư đầu kỳ trước khi ghi sổ.',409);
  const officialStart=(await getFilmBusinessRevision())?.model?.officialStart;
  if(officialStart&&today<officialStart)throw failure('Sổ tiền chính thức chưa mở.',409);
  await Entry.createIndexes();
  return mongoose.connection.transaction(async session=>{
    const prior=await Entry.findOne({source,requestId}).session(session).lean();
    if(prior){
      if(prior.kind!==kind||prior.amount!==amount||prior.note!==note||prior.reference!==reference)
        throw failure('Mã giao dịch đã được sử dụng cho nội dung khác.',409);
      return prior;
    }
    // Serialize changes for this source before checking balances and inserting the journal entry.
    const account=await Account.findOneAndUpdate({_id:source},{$inc:{sequence:1}},{returnDocument:'after',session}).lean();
    if(!account||today<account.start)throw failure('Cần thiết lập số dư đầu kỳ trước khi ghi sổ.',409);
    const entries=await Entry.find({source,...(officialStart&&{date:{$gte:officialStart}})})
      .session(session).sort({sequence:1}).lean();
    if(entries.at(-1)?.date>today)throw failure('Ngày ghi sổ sớm hơn giao dịch gần nhất.',409);
    const ticketEntries=entries.some(legacyTicket)?[]:await ticketCashEvents(account.start,today,source,session,officialStart);
    const state=balances(account,sorted([...entries,...ticketEntries]));
    if(kind==='PAYMENT'&&amount>(state.open.get(reference)??0))throw failure('Số chi vượt khoản còn phải trả.',409);
    if(kind==='RESERVE_IN'&&amount>state.operating)throw failure('Nguồn tiền vận hành không đủ để bổ sung quỹ.',409);
    if(kind==='RESERVE_OUT'&&amount>state.reserve)throw failure('Quỹ dự phòng không đủ số dư.',409);
    const [entry]=await Entry.create([{source,kind,amount,requestId,reference,note,adminId,date:today,sequence:account.sequence}],{session});
    return entry;
  });
}

export async function readCash(period,source=cashSource(),today=businessDate(new Date()),officialStart){
  const account=await Account.findById(source).lean();
  if(!period||period.start>today||officialStart&&period.end<officialStart)return {source,account,officialStart,totals:null,entries:[],series:[],outstanding:[]};
  const end=period.end<today?period.end:today;
  const ticketEntries=await ticketCashEvents(account&&account.start<period.start?account.start:period.start,end,source,null,officialStart);
  const selectedTickets=ticketEntries.filter(entry=>entry.date>=period.start);
  const ticketActivity={
    received:selectedTickets.reduce((sum,entry)=>sum+(entry.kind==='RECEIPT'?entry.amount:0),0),
    refunds:selectedTickets.reduce((sum,entry)=>sum+(entry.kind==='REFUND'?entry.amount:0),0),
  };
  if(!account||end<account.start)return {source,account,officialStart,totals:null,ticketActivity,entries:selectedTickets,series:[],outstanding:[]};
  const scope={source,sequence:{$lte:account.sequence}};
  const [manual,legacy]=await Promise.all([
    Entry.find({...scope,date:{$lte:end,...(officialStart&&{$gte:officialStart})}}).lean(),
    Entry.exists({...scope,...(officialStart&&{date:{$gte:officialStart}}),kind:{$in:['RECEIPT','REFUND']}}),
  ]);
  const legacyTicketEntries=Boolean(legacy);
  const entries=sorted([...manual,...(legacyTicketEntries?[]:ticketEntries.filter(entry=>entry.date>=account.start))]);
  const before=entries.filter(entry=>entry.date<period.start);
  const inPeriod=entries.filter(entry=>entry.date>=period.start);
  const opening=balances(account,before);
  const state=balances(account,before);
  for(const entry of inPeriod)applyEntry(state,entry);
  const remaining=[...state.open.values()].reduce((sum,amount)=>sum+amount,0);
  const openingRemaining=[...opening.open.values()].reduce((sum,amount)=>sum+amount,0);
  const totals={opening:opening.operating,received:state.receipts-opening.receipts,refunds:state.refunds-opening.refunds,
    due:openingRemaining+state.payables-opening.payables,paid:state.paid-opening.paid,remaining,
    operating:state.operating,shortfall:Math.max(0,remaining-state.operating),
    reserveOpening:opening.reserve,added:state.added-opening.added,used:state.used-opening.used,reserve:state.reserve};
  const groupByMonth=period.start.slice(0,7)!==period.end.slice(0,7);
  const series=[];
  const running=balances(account,before);
  for(const [key,bucket] of Map.groupBy(inPeriod,entry=>groupByMonth?entry.date.slice(0,7):entry.date)){
    const start={...running};
    for(const entry of bucket)applyEntry(running,entry);
    series.push({key,opening:start.operating,received:running.receipts-start.receipts,refunds:running.refunds-start.refunds,
      paid:running.paid-start.paid,closing:running.operating,reserve:running.reserve});
  }
  const outstanding=entries.filter(entry=>entry.kind==='PAYABLE'&&state.open.get(entry.requestId)>0)
    .map(entry=>({reference:entry.requestId,note:entry.note,amount:state.open.get(entry.requestId)}));
  return {source,account,officialStart,totals,ticketActivity,legacyTicketEntries,entries:inPeriod,series,outstanding};
}
