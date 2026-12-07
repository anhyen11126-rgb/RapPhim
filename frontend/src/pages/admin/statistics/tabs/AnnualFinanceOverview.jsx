import { useEffect, useState } from 'react';
import api from '../../../../services/api';

export const currency = value => value==null?'—':new Intl.NumberFormat('vi-VN',{maximumFractionDigits:0}).format(value)+' đ';
export const percent = value => value==null?'—':new Intl.NumberFormat('vi-VN',{style:'percent',maximumFractionDigits:2}).format(value);
export const financeOptions = [
  ['actual','Thực tế · VERIFIED và sổ chi phí'],
  ['simulated','Mô phỏng · SIMULATED và chi phí dự toán'],
  ['estimated','Doanh thu VERIFIED và chi phí dự toán'],
];
export const financeBasis = (row,basis)=>basis==='actual'?row?.actual:row?.model?.[basis==='estimated'?'VERIFIED':'SIMULATED'];
export const monthState = item=>item.status==='FUTURE'?'Tương lai':!item.hasData?'Chưa có dữ liệu'
  :item.status==='CURRENT'?'Đang diễn ra':'Đã kết thúc';
export const field = 'rounded-lg border border-slate-700 bg-[var(--bg-surface)] px-3 py-2 text-sm text-white';

export function useAnnualFinance(filters,revision) {
  const [result,setResult]=useState({data:null,error:'',loading:true});
  const {year,movieId,roomId,roomType}=filters;
  useEffect(()=>{
    const controller=new AbortController();
    setResult({data:null,error:'',loading:true});
    api.get('/admin/statistics/film-business/year',{params:{year,movieId,roomId,roomType},signal:controller.signal})
      .then(response=>{if(!controller.signal.aborted)setResult({data:response.data.data,error:'',loading:false});})
      .catch(error=>{if(!controller.signal.aborted)setResult({data:null,error:error.response?.data?.message||'Không tải được kết quả theo năm.',loading:false});});
    return ()=>controller.abort();
  },[year,movieId,roomId,roomType,revision]);
  return result;
}

export function FinanceYear({ year,onChange }) {
  const [draft,setDraft]=useState(String(year));
  return <form className="flex flex-wrap items-end gap-2" onSubmit={event=>{
    event.preventDefault();
    const value=Number(draft);
    if(Number.isInteger(value)&&value>=1&&value<=9999)onChange(value);
  }}>
    <label className="grid gap-1 text-xs">Năm kinh doanh
      <input type="number" min="1" max="9999" required value={draft}
        className={field+' w-28'} onChange={event=>setDraft(event.target.value)}/>
    </label>
    <button type="submit" className={field}>Xem năm</button>
  </form>;
}

export function FinanceBasis({ basis,onChange }) {
  return <label className="grid gap-1 text-xs">Cơ sở tài chính
    <select className={field} value={basis} onChange={event=>onChange(event.target.value)}>
      {financeOptions.map(([value,label])=><option key={value} value={value}>{label}</option>)}
    </select>
  </label>;
}

export default function AnnualFinanceOverview({filters,revision,onYear,financeMode}) {
  const {data,error,loading}=useAnnualFinance(filters,revision);
  const [override,setOverride]=useState(null);
  const basis=override??(financeMode==='VERIFIED'?'actual':'simulated');
  const summary=financeBasis(data?.summary,basis), months=data?.monthly??[];
  const max=Math.max(1,...months.map(item=>Math.abs(financeBasis(item,basis)?.profit??0)));
  return <section className="space-y-4 rounded-2xl border border-[var(--border-default)] bg-[var(--bg-secondary)] p-4" aria-label="Kết quả kinh doanh năm">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <h2 className="font-semibold text-white">Kết quả kinh doanh năm {filters.year}</h2>
      <FinanceYear key={filters.year} year={filters.year} onChange={onYear}/>
      <FinanceBasis basis={basis} onChange={setOverride}/>
    </div>
    {loading&&<p role="status">Đang tải tổng kết năm…</p>}
    {error&&<p role="alert" className="text-rose-300">{error}</p>}
    {summary&&<dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3 xl:grid-cols-6">
      {[
        ['Doanh thu đã chiếu',currency(summary.revenue)],['Tổng chi phí',currency(summary.cost)],
        ['Chi phí chung chưa phân bổ',currency(summary.common)],['Lãi / lỗ',currency(summary.profit)],
        ['Tháng lời / lỗ',summary.profitMonths+' / '+summary.lossMonths],['Tháng thiếu dữ liệu chi phí',summary.incompleteMonths],
      ].map(([label,value])=><div key={label}><dt className="text-slate-400">{label}</dt><dd className="font-semibold text-white">{value}</dd></div>)}
    </dl>}
    {months.length>0&&<div className="overflow-x-auto">
      <div className="grid min-w-[32rem] grid-cols-12 gap-2" aria-label="Biểu đồ lãi lỗ 12 tháng">
        {months.map((item,i)=>{
          const profit=financeBasis(item,basis)?.profit;
          const height=profit==null?0:Math.max(3,Math.abs(profit)/max*100);
          return <div key={item.month} className="text-center text-xs" aria-label={`Tháng ${i+1}: ${profit==null?monthState(item):currency(profit)}`}>
            <div className="relative h-32" title={profit==null?monthState(item):currency(profit)}>
              <div className="absolute inset-x-0 top-1/2 border-t border-slate-600"/>
              {profit!=null&&<div className={`absolute left-1/4 w-1/2 rounded-sm ${profit<0?'top-1/2 bg-rose-400':'bottom-1/2 bg-emerald-400'}`} style={{height:height/2+'%'}}/>}
            </div>
            <span>T{i+1}</span><span className="block text-slate-400">{profit==null?'—':profit<0?'Lỗ':profit>0?'Lời':'0'}</span>
          </div>;
        })}
      </div>
    </div>}
    <p className="text-xs text-slate-400">Tổng năm tính các tháng đã qua và phần đã ghi nhận của tháng hiện tại. Dự toán tháng tương lai chưa đưa vào lãi/lỗ.</p>
  </section>;
}
