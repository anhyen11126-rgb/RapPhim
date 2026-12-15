import { useState } from 'react';
import api from '../../../../services/api';
import { cinemaDate } from '../../../../utils/cinemaCalendar';
import { currency, field } from './AnnualFinanceOverview';
import FinanceHint from '../components/FinanceHint';

const endpoint='/admin/statistics/film-business/cash';
const labels={RECEIPT:'Thu tiền',REFUND:'Hoàn tiền',PAYABLE:'Ghi nhận phải chi',PAYMENT:'Thanh toán khoản phải chi',
  RESERVE_IN:'Bổ sung từ tiền vận hành',RESERVE_OUT:'Chuyển quỹ về tiền vận hành'};

function Figures({ items }) {
  return <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
    {items.map(([label, value, topic, color])=><div key={label}>
      <dt className="text-slate-400">{label}<FinanceHint label={label} topic={topic} /></dt><dd className={color??'text-white'}>{currency(value)}</dd>
    </div>)}
  </dl>;
}

export default function CinemaCash({cash,section,onRefresh,panel}) {
  const [form,setForm]=useState(null);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const account=cash?.account,t=cash?.totals;
  const fund=section==='fund';
  const entries=cash?.entries?.filter(entry=>entry.kind.startsWith('RESERVE_'))??[];
  const startConfig=()=>setForm({type:'config',start:account?.start??cash?.officialStart??cinemaDate(),operating:account?.operating??'',
    reserve:account?.reserve??'',monthlyBudget:account?.monthlyBudget??'',version:account?.version??0});
  const startEntry=()=>setForm({type:'entry',requestId:crypto.randomUUID(),kind:fund?'RESERVE_IN':'PAYABLE',amount:'',note:'',reference:''});
  const set=(key,value)=>setForm(current=>({...current,[key]:value,confirmed:false}));

  async function submit(event) {
    event.preventDefault();
    if(busy||!form.confirmed)return;
    setBusy(true);setMessage('');
    try{
      if(form.type==='config'){
        await api.put(endpoint+'/config',{...form,source:cash.source,operating:Number(form.operating),reserve:Number(form.reserve),
          monthlyBudget:Number(form.monthlyBudget)});
      }else{
        await api.post(endpoint+'/entries',{...form,source:cash.source,amount:Number(form.amount)});
      }
      setForm(null);onRefresh();
    }catch(error){setMessage(error.response?.data?.message??'Không lưu được. Kiểm tra kết nối và thử lại.');}
    finally{setBusy(false);}
  }

  const data=fund?[
    ['Số dư đầu kỳ',t?.reserveOpening,'reserveOpening'],['Bổ sung',t?.added,'reserveAdded'],
    ['Sử dụng',t?.used,'reserveUsed'],['Còn lại',t?.reserve,'reserveBalance'],
    ['Ngân sách dự phòng tháng',account?.monthlyBudget,'reserveBudget'],
  ]:[
    ['Số dư đầu kỳ',t?.opening,'opening'],['Tiền thu',t?.received??cash?.ticketActivity?.received,'receipts'],
    ['Tiền hoàn',t?.refunds??cash?.ticketActivity?.refunds,'refunds'],['Tổng tiền phải chi',t?.due,'due'],
    ['Đã chi',t?.paid,'paid'],['Còn phải chi',t?.remaining,'outstanding'],['Tiền hiện có',t?.operating,'operating',
      t?.operating==null?'':t.operating<0?'text-[#F87171]':'text-[#34D399]'],
    ['Số tiền thiếu cần bù',t?.shortfall,'shortfall',t?.shortfall>0?'text-[#F87171]':t?.shortfall===0?'text-[#34D399]':''],
  ];
  return <section className={panel+' space-y-3'} aria-label={fund?'Quỹ dự phòng toàn rạp':'Nguồn tiền toàn rạp'}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold text-white">{fund?'Quỹ dự phòng':'Nguồn tiền'} toàn rạp</h3>
      {cash&&<div className="flex flex-wrap gap-2">
        {!fund&&<button type="button" className={field} onClick={startConfig}>{account?'Sửa cấu hình':'Thiết lập số dư'}</button>}
        {account&&<button type="button" className={field} onClick={startEntry}>{fund?'Điều chuyển quỹ':'Ghi sổ tiền'}</button>}
      </div>}
    </div>
    <p className="text-xs text-slate-400">{cash?.source==='SIMULATED'?'Mô phỏng':'Thực tế'} · Toàn rạp theo kỳ chung, kể cả khi lọc phim hoặc phòng.
      {fund?' Ngân sách tháng theo dõi riêng với số dư quỹ.':' Thu và hoàn vé lấy từ giao dịch hợp lệ. Phải chi và đã chi lấy từ sổ tiền; dự toán theo dõi riêng.'}</p>
    {!t&&<p className="text-sm text-[#FBBF24]">{account?'Kỳ này nằm ngoài thời gian ghi sổ.':'Chưa thiết lập số dư cho nguồn tiền này.'}</p>}
    {!fund&&cash?.legacyTicketEntries&&<p role="status" className="text-sm text-[#FBBF24]">
      Có thu/hoàn ghi tay chưa đối chiếu. Số dư vẫn dùng sổ cũ để tránh cộng trùng.
      Giao dịch vé trong kỳ: thu {currency(cash.ticketActivity?.received)}, hoàn {currency(cash.ticketActivity?.refunds)}.
    </p>}
    <Figures items={data}/>
    {fund&&<details className="text-sm">
      <summary className="cursor-pointer text-slate-200">Lịch sử giao dịch quỹ ({entries.length})</summary>
      {entries.length?<ul className="mt-2 space-y-2">{entries.map(entry=><li key={entry.requestId}>
        {entry.date} · {labels[entry.kind]} · {currency(entry.amount)} · {entry.note}
      </li>)}</ul>:<p className="mt-2 text-slate-400">Chưa có giao dịch trong kỳ.</p>}
    </details>}
    {!fund&&!!cash?.series?.length&&<details className="text-sm">
      <summary className="cursor-pointer">Dòng tiền theo kỳ</summary>
      <div className="overflow-x-auto"><table className="mt-2 w-full min-w-[36rem] text-left text-xs">
        <thead><tr>{['Kỳ','Đầu kỳ','Thu','Hoàn','Đã chi','Cuối kỳ'].map(title=><th key={title}>{title}</th>)}</tr></thead>
        <tbody>{cash.series.map(row=><tr key={row.key} className="border-t border-slate-800">
          <th scope="row" className="py-2">{row.key}</th>
          {[row.opening,row.received,row.refunds,row.paid,row.closing].map((value,i)=><td key={i}>{currency(value)}</td>)}
        </tr>)}</tbody>
      </table></div>
    </details>}
    {form&&<form onSubmit={submit} className="grid gap-3 rounded-xl bg-[var(--bg-surface)] p-3 text-sm">
      {form.type==='config'?<>
        <label>Ngày mở sổ <input className={field} type="date" required disabled={Boolean(account?.sequence)}
          value={form.start} onChange={event=>set('start',event.target.value)}/></label>
        {[['operating','Vốn vận hành đầu kỳ'],['reserve','Quỹ dự phòng đầu kỳ'],['monthlyBudget','Ngân sách dự phòng/tháng']]
          .map(([key,label])=><label key={key}>{label} <input className={field} type="number" min="0" step="1" required
            disabled={key!=='monthlyBudget'&&Boolean(account?.sequence)} value={form[key]} onChange={event=>set(key,event.target.value)}/></label>)}
      </>:<>
        <label>Loại giao dịch <select className={field} value={form.kind} onChange={event=>setForm(current=>({...current,
          kind:event.target.value,reference:'',confirmed:false}))}>
          {Object.entries(labels).filter(([kind])=>kind.startsWith('RESERVE_')===fund&&!['RECEIPT','REFUND'].includes(kind))
            .map(([kind,label])=><option key={kind} value={kind}>{label}</option>)}
        </select></label>
        {form.kind==='PAYMENT'&&<label>Khoản phải chi <select className={field} required value={form.reference}
          onChange={event=>set('reference',event.target.value)}>
          <option value="">Chọn khoản phải chi</option>
          {cash.outstanding.map(item=><option key={item.reference} value={item.reference}>{item.note} · {currency(item.amount)}</option>)}
        </select></label>}
        <label>Số tiền <input className={field} type="number" required min="1" step="1" value={form.amount} onChange={event=>set('amount',event.target.value)}/></label>
        <label>Diễn giải <input className={field} required maxLength={300} value={form.note} onChange={event=>set('note',event.target.value)}/></label>
        <p className="text-slate-400">Ngày ghi sổ {cinemaDate()}.</p>
      </>}
      <label className="flex gap-2"><input type="checkbox" required checked={Boolean(form.confirmed)}
        onChange={event=>setForm(current=>({...current,confirmed:event.target.checked}))}/>
        Xác nhận ghi vào sổ {cash.source==='SIMULATED'?'mô phỏng':'thực tế'} toàn rạp
      </label>
      <div className="flex gap-2">
        <button type="submit" className={field} disabled={busy||!form.confirmed}>{busy?'Đang lưu…':'Xác nhận và lưu'}</button>
        <button type="button" className={field} disabled={busy} onClick={()=>setForm(null)}>Đóng</button>
      </div>
    </form>}
    {message&&<p role="alert" className="text-sm text-[#F87171]">{message}</p>}
  </section>;
}
