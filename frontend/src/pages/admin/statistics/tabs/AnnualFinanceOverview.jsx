import { useEffect, useState } from 'react';
import api from '../../../../services/api';

export const currency = value => value==null?'—':new Intl.NumberFormat('vi-VN',{maximumFractionDigits:0}).format(value)+' đ';
export const percent = value => value==null?'—':new Intl.NumberFormat('vi-VN',{style:'percent',maximumFractionDigits:2}).format(value);
export const financeBasis = (row,source)=>source==='SIMULATED'?row?.model?.SIMULATED:source==='VERIFIED'?row?.actual:null;
export const monthState = item=>item.status==='FUTURE'?'Tương lai':!item.hasData?'Chưa có dữ liệu'
  :item.status==='CURRENT'?'Đang diễn ra':'Đã kết thúc';
export const field = 'rounded-lg border border-slate-700 bg-[var(--bg-surface)] px-3 py-2 text-sm text-white';

export function useAnnualFinance(filters,revision,scope='year',enabled=true,includeCash=false,timeline=false) {
  const [result,setResult]=useState(null);
  const {year,movieId,roomId,roomType,timeRange,month,quarter,customStart,customEnd}=filters;
  const period=scope==='period'?JSON.stringify({timeRange,month,quarter,customStart,customEnd}):'{}';
  const requestKey=JSON.stringify([year,movieId,roomId,roomType,scope,period,revision,includeCash,timeline]);
  useEffect(()=>{
    if(!enabled)return;
    const controller=new AbortController();
    let timer;
    async function refresh(){
      try{
        const response=await api.get('/admin/statistics/film-business/year',{
          params:{year,movieId,roomId,roomType,scope,includeCash,timeline,...JSON.parse(period)},signal:controller.signal,
        });
        if(!controller.signal.aborted)setResult({key:requestKey,data:response.data.data,error:'',loading:false});
      }catch(error){
        if(!controller.signal.aborted)setResult(previous=>({key:requestKey,data:previous?.key===requestKey?previous.data:null,
          error:error.response?.data?.message||'Không tải được báo cáo tài chính.',loading:false}));
      }finally{
        if(!controller.signal.aborted)timer=setTimeout(refresh,5000);
      }
    }
    refresh();
    return ()=>{controller.abort();clearTimeout(timer);};
  },[year,movieId,roomId,roomType,scope,period,requestKey,enabled,includeCash,timeline]);
  return enabled&&result?.key===requestKey?result:{data:null,error:'',loading:enabled};
}

export const financeTone = value => value > 0 ? 'text-[#34D399]' : value < 0 ? 'text-[#F87171]' : 'text-slate-300';

export function ProfitReconciliation({values}) {
  if(values?.common==null)return null;
  return <p className="mt-3 text-xs text-slate-300">
    {values.filmProfit!=null&&<>Tổng lợi nhuận phim {currency(values.filmProfit)} − </>}
    Chi phí chung chưa phân bổ {currency(values.common)}
    {values.filmProfit!=null&&values.profit!=null&&<> = Lợi nhuận toàn phạm vi lọc {currency(values.profit)}</>}
  </p>;
}
