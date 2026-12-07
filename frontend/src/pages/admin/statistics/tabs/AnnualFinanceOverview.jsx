import { useEffect, useState } from 'react';
import api from '../../../../services/api';

export const currency = value => value==null?'—':new Intl.NumberFormat('vi-VN',{maximumFractionDigits:0}).format(value)+' đ';
export const percent = value => value==null?'—':new Intl.NumberFormat('vi-VN',{style:'percent',maximumFractionDigits:2}).format(value);
export const financeBasis = (row,source)=>source==='SIMULATED'?row?.model?.SIMULATED:source==='VERIFIED'?row?.actual:null;
export const monthState = item=>item.status==='FUTURE'?'Tương lai':!item.hasData?'Chưa có dữ liệu'
  :item.status==='CURRENT'?'Đang diễn ra':'Đã kết thúc';
export const field = 'rounded-lg border border-slate-700 bg-[var(--bg-surface)] px-3 py-2 text-sm text-white';

export function useAnnualFinance(filters,revision,scope='year',enabled=true) {
  const [result,setResult]=useState(null);
  const {year,movieId,roomId,roomType,timeRange,month,quarter,customStart,customEnd}=filters;
  const period=scope==='period'?JSON.stringify({timeRange,month,quarter,customStart,customEnd}):'{}';
  const requestKey=JSON.stringify([year,movieId,roomId,roomType,scope,period,revision]);
  useEffect(()=>{
    if(!enabled)return;
    const controller=new AbortController();
    api.get('/admin/statistics/film-business/year',{params:{year,movieId,roomId,roomType,scope,...JSON.parse(period)},signal:controller.signal})
      .then(response=>{if(!controller.signal.aborted)setResult({key:requestKey,data:response.data.data,error:'',loading:false});})
      .catch(error=>{if(!controller.signal.aborted)setResult({key:requestKey,data:null,error:error.response?.data?.message||'Không tải được báo cáo tài chính.',loading:false});});
    return ()=>controller.abort();
  },[year,movieId,roomId,roomType,scope,period,requestKey,enabled]);
  return enabled&&result?.key===requestKey?result:{data:null,error:'',loading:enabled};
}

export default function AnnualFinanceOverview({filters,revision}) {
  const {data,error,loading}=useAnnualFinance(filters,revision);
  const summary=financeBasis(data?.summary,data?.source), months=data?.monthly??[];
  return <section className="space-y-4 rounded-2xl border border-[var(--border-default)] bg-[var(--bg-secondary)] p-4" aria-label="Kết quả kinh doanh năm">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <h2 className="font-semibold text-white">Kết quả kinh doanh năm {filters.year}</h2>
      {data?.source&&<span className="text-xs text-slate-400">{data.source==='SIMULATED'?'SIMULATED · Chi phí dự toán':'VERIFIED · Chi phí thực tế'}</span>}
    </div>
    {loading&&<p role="status">Đang tải tổng kết năm…</p>}
    {error&&<p role="alert" className="text-rose-300">{error}</p>}
    {summary&&<dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3 xl:grid-cols-6">
      {[
        ['Doanh thu đã chiếu lũy kế',currency(summary.revenue)],
        [summary.cost==null&&summary.fixed!=null?'Chi phí cố định lũy kế đã xác định':'Chi phí lũy kế',currency(summary.cost??summary.fixed)],
        ['Chi phí chung chưa phân bổ',currency(summary.common)],['Lãi / lỗ lũy kế',currency(summary.profit)],
        ['Tháng đã kết thúc lời / lỗ',summary.profitMonths+' / '+summary.lossMonths],['Tháng thiếu dữ liệu chi phí',summary.incompleteMonths],
      ].map(([label,value])=><div key={label}><dt className="text-slate-400">{label}</dt><dd className="font-semibold text-white">{value}</dd></div>)}
    </dl>}
    {months.length>0&&<GroupedFinanceChart months={months} source={data.source}/>}
    {summary?.target!=null&&<p className="text-sm">Mục tiêu thu hồi chi phí cố định cả năm: <strong>{currency(summary.target)}</strong></p>}
    <p className="text-xs text-slate-400">Số liệu lũy kế đến ngày {data?.asOf??'—'} theo giờ Việt Nam. Tháng đang diễn ra hiển thị kết quả tạm tính.</p>
  </section>;
}

const series=[['revenue','Doanh thu','bg-cyan-400'],['cost','Chi phí','bg-violet-400'],['profit','Lợi nhuận','bg-emerald-400']];
const compact=new Intl.NumberFormat('vi-VN',{notation:'compact',maximumFractionDigits:1});

export function GroupedFinanceChart({months,source,label='Biểu đồ doanh thu, chi phí và lợi nhuận 12 tháng'}){
  const [hover,setHover]=useState(null);
  const groups=months.map(month=>{
    const values=financeBasis(month,source);
    return {month,values:month.hasData&&month.status!=='FUTURE'&&values?.profit!=null?values:null};
  });
  const numbers=groups.flatMap(({values})=>values?series.map(([key])=>values[key]):[]);
  const max=Math.max(1,...numbers),min=Math.min(0,...numbers);
  const position=value=>(max-value)/(max-min)*100;
  const ticks=[...new Set([max,(max+min)/2,0,min])].sort((a,b)=>b-a).filter((value,index,list)=>
    index===0||position(value)-position(list[index-1])>=8);
  const inspected=groups.find(({month})=>month.month===hover);
  return <div className="space-y-2">
    <div className="flex flex-wrap gap-3 text-xs" aria-label="Chú giải">
      {[...series.slice(0,2),['gain','Lãi','bg-emerald-400'],['loss','Lỗ','bg-rose-400']].map(([key,label,color])=>
        <span className="flex items-center gap-1" key={key}><i className={`h-2 w-2 rounded ${color}`} aria-hidden="true"/>{label}</span>)}
    </div>
    <div className="overflow-x-auto" aria-label={label}>
      <div className={`grid grid-cols-[5rem_1fr] ${months.length>4?'min-w-[42rem]':'min-w-60'}`}>
        <div className="relative h-44 text-xs text-slate-400" aria-label="Trục tiền VND">
          {ticks.map(value=><span key={value} style={{top:position(value)+'%'}} className="absolute right-2 -translate-y-1/2">
            {compact.format(value)} đ
          </span>)}
        </div>
        <div className="relative grid gap-1" style={{gridTemplateColumns:`repeat(${months.length}, minmax(0, 1fr))`}}>
          <div className="pointer-events-none absolute inset-x-0 top-0 h-44">
            {ticks.map(value=><div key={value} style={{top:position(value)+'%'}} className="absolute inset-x-0 border-t border-slate-700"/>)}
          </div>
          {groups.map(({month,values})=><button type="button" key={month.month}
            className="relative min-w-0 text-xs focus-visible:outline focus-visible:outline-cyan-400"
            aria-label={`Tháng ${Number(month.month.slice(5))}: ${values?series.map(([key,name])=>name+' '+currency(values[key])).join(', ')+(month.status==='CURRENT'?' · Lũy kế':''):month.status==='FUTURE'?'Tương lai':'Chưa đủ dữ liệu'}`}
            onFocus={()=>setHover(month.month)} onBlur={()=>setHover(null)} onMouseEnter={()=>setHover(month.month)}
            onMouseLeave={()=>setHover(null)} onClick={()=>setHover(month.month)}>
            <span className="relative block h-44">
              {values&&series.map(([key,,color],j)=><span aria-hidden="true" key={key}
                className={`absolute w-[20%] max-w-12 -translate-x-1/2 rounded-sm ${key==='profit'&&values[key]<0?'bg-rose-400':color}`}
                style={{left:(18+j*22)+'%',top:Math.min(position(0),position(values[key]))+'%',
                  height:Math.abs(position(values[key])-position(0))+'%'}}/>)}
            </span><span>T{Number(month.month.slice(5))}</span>
          </button>)}
        </div>
      </div>
    </div>
    <p role="status" className="min-h-5 text-xs text-slate-300">
      {inspected&&(inspected.values?series.map(([key,name])=>name+' '+currency(inspected.values[key])).join(' · ')+(inspected.month.status==='CURRENT'?' · Lũy kế':'')
        :inspected.month.status==='FUTURE'?'Tháng tương lai':'Chưa đủ dữ liệu')}
    </p>
  </div>;
}
