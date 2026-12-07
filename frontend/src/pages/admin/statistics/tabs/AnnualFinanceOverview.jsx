import { useEffect, useState } from 'react';
import api from '../../../../services/api';

export const currency = value => value==null?'—':new Intl.NumberFormat('vi-VN',{maximumFractionDigits:0}).format(value)+' đ';
export const percent = value => value==null?'—':new Intl.NumberFormat('vi-VN',{style:'percent',maximumFractionDigits:2}).format(value);
export const financeBasis = (row,source)=>source==='SIMULATED'?row?.model?.SIMULATED:source==='VERIFIED'?row?.actual:null;
export const monthState = item=>item.status==='FUTURE'?'Tương lai':!item.hasData?'Chưa có dữ liệu'
  :item.status==='CURRENT'?'Đang diễn ra':'Đã kết thúc';
export const field = 'rounded-lg border border-slate-700 bg-[var(--bg-surface)] px-3 py-2 text-sm text-white';

export function useAnnualFinance(filters,revision,scope='year',enabled=true,includeCash=false) {
  const [result,setResult]=useState(null);
  const {year,movieId,roomId,roomType,timeRange,month,quarter,customStart,customEnd}=filters;
  const period=scope==='period'?JSON.stringify({timeRange,month,quarter,customStart,customEnd}):'{}';
  const requestKey=JSON.stringify([year,movieId,roomId,roomType,scope,period,revision,includeCash]);
  useEffect(()=>{
    if(!enabled)return;
    const controller=new AbortController();
    api.get('/admin/statistics/film-business/year',{params:{year,movieId,roomId,roomType,scope,includeCash,...JSON.parse(period)},signal:controller.signal})
      .then(response=>{if(!controller.signal.aborted)setResult({key:requestKey,data:response.data.data,error:'',loading:false});})
      .catch(error=>{if(!controller.signal.aborted)setResult({key:requestKey,data:null,error:error.response?.data?.message||'Không tải được báo cáo tài chính.',loading:false});});
    return ()=>controller.abort();
  },[year,movieId,roomId,roomType,scope,period,requestKey,enabled,includeCash]);
  return enabled&&result?.key===requestKey?result:{data:null,error:'',loading:enabled};
}

export const financeTone = value => value > 0 ? 'text-[#34D399]' : value < 0 ? 'text-[#F87171]' : 'text-slate-300';

const series=[['revenue','Doanh thu','bg-cyan-400'],['cost','Chi phí','bg-violet-400'],['profit','Lợi nhuận','bg-[#34D399]']];
const compact=new Intl.NumberFormat('vi-VN',{notation:'compact',maximumFractionDigits:1});

export function GroupedFinanceChart({months,source,label='Biểu đồ doanh thu, chi phí và lợi nhuận 12 tháng'}){
  const [hover,setHover]=useState(null);
  const groups=months.map(month=>{
    const values=financeBasis(month,source);
    return {month,values:month.hasData&&month.status!=='FUTURE'&&values?.profit!=null?values:null};
  });
  const numbers=groups.flatMap(({values})=>values?series.map(([key])=>values[key]):[]);
  const max=Math.max(1,...numbers),min=Math.min(0,...numbers);
  const rawStep=(max-min)/5;
  const magnitude=10**Math.floor(Math.log10(rawStep));
  const step=Math.max(1,[1,2,2.5,5,10].find(value=>value>=rawStep/magnitude)*magnitude);
  const topTick=Math.ceil(max/step), bottomTick=Math.floor(min/step);
  const position=value=>(topTick-value/step)/(topTick-bottomTick)*100;
  const ticks=Array.from({length:topTick-bottomTick+1},(_,index)=>(topTick-index)*step);
  const inspected=groups.find(({month})=>(month.date??month.month)===hover);
  return <div className="space-y-2">
    <div className="flex flex-wrap gap-3 text-xs" aria-label="Chú giải">
      {[...series.slice(0,2),['gain','Lãi','bg-[#34D399]'],['loss','Lỗ','bg-[#F87171]']].map(([key,label,color])=>
        <span className="flex items-center gap-1" key={key}><i className={`h-2 w-2 rounded ${color}`} aria-hidden="true"/>{label}</span>)}
    </div>
    <div className="min-w-0 overflow-x-auto" aria-label={label}>
      <div className="grid grid-cols-[max-content_minmax(0,1fr)] px-1 pt-3 pb-2"
        style={{minWidth:`${5+groups.length*3.5}rem`}}>
        <div className="grid h-44 pr-3 text-xs tabular-nums text-slate-400" aria-label="Trục tiền VND">
          {ticks.map(value=><span key={value} style={{gridArea:'1 / 1',top:position(value)+'%'}}
            className="relative self-start justify-self-end -translate-y-1/2 whitespace-nowrap">
            {compact.format(value)} đ
          </span>)}
        </div>
        <div className="relative grid gap-2.5 px-1" style={{gridTemplateColumns:`repeat(${groups.length}, minmax(0, 1fr))`}}>
          <div className="pointer-events-none absolute inset-x-0 top-0 h-44">
            {ticks.map(value=><div key={value} style={{top:position(value)+'%'}}
              className={`absolute inset-x-0 border-t ${value===0?'border-slate-400':'border-slate-700'}`}/>)}
          </div>
          {groups.map(({month,values})=><button type="button" key={month.date??month.month}
            className="relative min-w-0 text-xs focus-visible:outline focus-visible:outline-cyan-400"
            aria-label={`${month.dateLabel??'Tháng '+Number(month.month.slice(5))}: ${values?series.map(([key,name])=>name+' '+currency(values[key])).join(', ')+(month.status==='CURRENT'?' · Lũy kế':''):month.status==='FUTURE'?'Tương lai':'Chưa đủ dữ liệu'}`}
            onFocus={()=>setHover(month.date??month.month)} onBlur={()=>setHover(null)} onMouseEnter={()=>setHover(month.date??month.month)}
            onMouseLeave={()=>setHover(null)} onClick={()=>setHover(month.date??month.month)}>
            <span className="relative mx-auto block h-44 max-w-32">
              {values&&series.map(([key,,color],j)=><span aria-hidden="true" key={key}
                className={`absolute w-[20%] max-w-12 -translate-x-1/2 rounded-sm ${key==='profit'&&values[key]<0?'bg-[#F87171]':color}`}
                style={{left:(27+j*23)+'%',top:Math.min(position(0),position(values[key]))+'%',
                  height:Math.abs(position(values[key])-position(0))+'%'}}/>)}
            </span><span className="mt-2 block whitespace-nowrap tabular-nums">{month.dateLabel??("T"+Number(month.month.slice(5)))}</span>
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
