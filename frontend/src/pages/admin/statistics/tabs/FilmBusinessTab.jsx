import { useEffect, useState } from 'react';
import api from '../../../../services/api';

const localKey = 'davenor.film-business-model.v1';
const sources = ['VERIFIED', 'SIMULATED'];
const format = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 });
const currency = value => value == null ? '—' : format.format(value) + ' đ';
const number = value => value == null ? '—' : format.format(value);
const percent = value => value == null ? '—' : new Intl.NumberFormat('vi-VN', { style:'percent', maximumFractionDigits:2 }).format(value);
const panel = 'rounded-2xl border border-[var(--border-default)] bg-[var(--bg-secondary)] p-4';
const field = 'rounded-lg border border-slate-700 bg-[var(--bg-surface)] px-3 py-2 text-sm text-white';
const parameters = [
  ['ticketPrice','Giá vé bình quân',1], ['comboPrice','Giá combo bình quân',1],
  ['comboRate','Tỷ lệ mua combo (%)',100], ['comboCostRate','Giá vốn combo (%)',100],
  ['paymentRate','Phí thanh toán (%)',100], ['taxRate','Thuế mô hình (%)',100],
  ['forecastFill','Lấp đầy dự báo (%)',100],
];
const roomCostLabels = [
  ['utilities','Điện nước và điều hòa'], ['staff','Nhân sự'], ['marketing','Marketing'],
  ['maintenance','Bảo trì'], ['depreciation','Khấu hao'], ['overhead','Chi phí chung'],
];
function storedModel(){
  try{return JSON.parse(localStorage.getItem(localKey));}catch{return null;}
}

function Table({ columns, children }) {
  return <div className="overflow-x-auto"><table className="w-full text-left text-xs text-slate-200">
    <thead className="bg-slate-900 text-slate-300"><tr>{columns.map(label=><th scope="col" className="p-3 whitespace-nowrap" key={label}>{label}</th>)}</tr></thead>
    <tbody>{children}</tbody>
  </table></div>;
}

function Cells({ values }) {
  return <>{values.map((value,index)=><td key={index} className="p-3 whitespace-nowrap">{value}</td>)}</>;
}

export default function FilmBusinessTab({ filters, revision }) {
  const [model,setModel]=useState(storedModel);
  const [wholeModel,setWholeModel]=useState(true);
  const [draft,setDraft]=useState(null);
  const [result,setResult]=useState(null);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState('');
  const [source,setSource]=useState('SIMULATED');
  const [view,setView]=useState('films');
  const [shown,setShown]=useState(50);
  const { timeRange, month, quarter, year, customStart, customEnd, movieId, roomId, roomType }=filters;

  useEffect(()=>{
    if(!model) return;
    const controller=new AbortController();
    setLoading(true);setResult(null);setError('');
    api.post('/admin/statistics/film-business/preview',{
      model,filters:{wholeModel,timeRange,month,quarter,year,customStart,customEnd,movieId,roomId,roomType},
    },{signal:controller.signal})
      .then(({data})=>{if(!controller.signal.aborted)setResult(data.data);})
      .catch(err=>{if(!controller.signal.aborted)setError(err.response?.data?.message || 'Không tải được mô hình tài chính.');})
      .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return ()=>controller.abort();
  },[model,wholeModel,timeRange,month,quarter,year,customStart,customEnd,movieId,roomId,roomType,revision]);

  function replaceModel(next){
    setModel(next);
    try{localStorage.setItem(localKey,JSON.stringify(next));}catch{/* Browser storage is optional. */}
  }

  async function importModel(event){
    const file=event.target.files?.[0];
    event.target.value='';
    if(!file)return;
    setError('');
    try{
      if(file.size>200000)throw new Error();
      const next=JSON.parse(await file.text());
      if(!next.assumptions || !Array.isArray(next.films) || !Array.isArray(next.roomMonths))throw new Error();
      setDraft(null);replaceModel(next);
    }catch{setError('Chọn tệp JSON mô hình hợp lệ, dung lượng tối đa 200 KB.');}
  }

  const report=result?.summary;
  const diagnostics=result?.diagnostics;
  const roomNames=new Map(result?.rooms.map(r=>[r.id,r.name]));
  const filmNames=new Map(result?.rows.map(r=>[r.movieId,r.title]));
  const groups=new Map();
  const granularity={day:'date',room:'roomId',movie:'movieId',month:'month'};
  if(granularity[view])for(const slot of result?.details||[]){
    const key=slot[granularity[view]],current=groups.get(key)||{slots:0,minutes:0,cost:0,capacity:0,earned:0};
    current.slots++;current.minutes+=slot.minutes;current.cost+=slot.roomCost;current.capacity+=slot.capacity;
    current.earned+=slot.revenue[source].completed;groups.set(key,current);
  }

  return <section className="space-y-4" aria-label="Hiệu quả kinh doanh phim">
    <div className={panel+' flex flex-wrap items-center justify-between gap-3'}>
      <div><h2 className="text-lg font-semibold text-white">Hiệu quả kinh doanh phim</h2>
        {model?.version && <p className="text-sm text-slate-300">{model.version}</p>}</div>
      <label className="text-sm text-slate-200">Nhập mô hình JSON
        <input aria-label="Nhập mô hình JSON" className="ml-2 max-w-full text-xs" type="file" accept=".json,application/json" onChange={importModel}/>
      </label>
      {model && <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={wholeModel} onChange={event=>setWholeModel(event.target.checked)}/> Toàn kỳ mô hình
      </label>}
      {model && <button className={field} type="button" onClick={()=>setDraft(draft?null:Object.fromEntries(parameters.map(([key,,scale])=>[key,model.assumptions[key]*scale])))}>
        {draft?'Đóng tham số':'Tham số dự báo'}
      </button>}
    </div>
    {draft && <form className={panel+' grid gap-3 sm:grid-cols-3'} onSubmit={event=>{
      event.preventDefault();
      replaceModel({...model,assumptions:Object.fromEntries(parameters.map(([key,,scale])=>[key,Number(draft[key])/scale]))});
      setDraft(null);
    }}>
      {parameters.map(([key,label,scale])=><label key={key} className="grid gap-1 text-xs">
        {label}<input required type="number" min="0" step="any" max={scale===100?100:undefined} className={field}
          value={draft[key]}
          onChange={event=>setDraft({...draft,[key]:event.target.value})}/>
      </label>)}
      <button type="submit" className={field}>Áp dụng tham số</button>
    </form>}
    {loading&&<p role="status">Đang tính báo cáo…</p>}
    {error&&<p role="alert" className="text-rose-300">{error}</p>}
    {!model&&<p className="text-sm text-slate-300">Nhập tệp dữ liệu của mô hình tài chính đã duyệt để tính chi phí và hòa vốn.</p>}
    {report && <>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          ['Chi phí đã ghi nhận',report.recordedExpense],
          ['Chi phí cố định mô hình',report.fixed],
          ['Chi phí phòng nhàn rỗi',report.idle],
          ['Dự phòng ngân sách',report.reserve],
          ['Tổng ngân sách mô hình',report.reserve==null?null:report.fixed+report.reserve],
        ].map(([label,value])=><div className={panel} key={label}><p className="text-xs text-slate-300">{label}</p>
          <p className="mt-1 text-lg font-semibold text-white">{currency(value)}</p></div>)}
      </div>
      {report.budgetBreakdown && <details className={panel}>
        <summary className="cursor-pointer text-sm font-semibold">Cơ cấu ngân sách vận hành và khấu hao</summary>
        <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-3">
          {roomCostLabels.map(([key,label])=><div key={key}><dt>{label}</dt><dd>{currency(report.budgetBreakdown[key])}</dd></div>)}
        </dl>
      </details>}
      <div className={panel+' space-y-2 text-sm'}>
        <p>Hòa vốn toàn phạm vi · <strong>{number(report.breakEven)} vé</strong> · Lấp đầy theo lịch hiện có {percent(report.scheduledBreakEvenFill)} · Theo kế hoạch {percent(report.breakEvenFill)}</p>
        <p>Công suất lịch DB {number(report.capacity)} ghế · Kế hoạch bổ sung {number(report.plannedCapacity)} ghế</p>
        {!report.completePlan && <p className="text-amber-200">Chưa đủ dữ liệu công suất kế hoạch để tính tỷ lệ hòa vốn cả kỳ. Các kịch bản dùng số ghế theo lịch và kế hoạch đã nhập.</p>}
        {diagnostics.missingSeats>0 && <p className="text-amber-200">{diagnostics.missingSeats} suất thiếu dữ liệu ghế.</p>}
        {diagnostics.missingRates>0 && <p className="text-amber-200">{diagnostics.missingRates} suất thiếu đơn giá phòng.</p>}
        {diagnostics.overCapacity>0 && <p className="text-amber-200">{diagnostics.overCapacity} phòng-tháng vượt thời lượng chuẩn.</p>}
        {diagnostics.scopeSelected && <p>Chi phí nhàn rỗi và dự phòng toàn rạp được tính khi bỏ lọc phim, phòng và suất.</p>}
        {Math.abs(report.allocationVariance)>1 && <p>Chênh lệch phân bổ phòng so với ngân sách {currency(report.allocationVariance)}</p>}
        {report.unallocatedRecorded>0 && <p>Chi phí đã ghi nhận chưa quy về phim {currency(report.unallocatedRecorded)}</p>}
      </div>
      <div className={panel+' space-y-3'}>
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-sm">Nguồn đã ghi nhận <select className={field} value={source} onChange={event=>setSource(event.target.value)}>
            {sources.map(item=><option key={item}>{item}</option>)}</select></label>
          <label className="text-sm">Chi tiết theo <select className={field} value={view} onChange={event=>{setView(event.target.value);setShown(50);}}>
            {[['films','Hiệu quả từng phim'],['slot','Suất chiếu'],['day','Ngày'],['room','Phòng'],['movie','Phim'],['month','Tháng']].map(([key,label])=><option key={key} value={key}>{label}</option>)}
          </select></label>
        </div>
        {view==='films' ? <Table columns={['Kỳ / phim','Suất / xong / hủy','Ghế lịch / kế hoạch','Vé đã chiếu','Đã chiếu thuần','Bán trước thuần','Đã hoàn','Chi trực tiếp ghi nhận','Bản quyền dự toán','Chi phí phòng dự toán',...roomCostLabels.map(([,label])=>label),'Tổng chi phí cố định','Vé hòa vốn','Hòa vốn theo lịch / kế hoạch','Doanh thu dự báo cuối kỳ','Lời/lỗ dự báo','Biên dự báo']}>
          {result.rows.map(r=><tr key={r.movieId} className="border-t border-slate-800"><Cells values={[
            r.month+' · '+r.title,r.slots+' / '+r.completed+' / '+r.cancelled,number(r.capacity)+' / '+number(r.plannedCapacity),
            number(r.revenue[source].tickets),currency(r.revenue[source].completed),currency(r.revenue[source].advance),
            currency(r.revenue[source].refunded),currency(r.expenses),currency(r.license),currency(r.roomCost+r.plannedRoomCost),
            ...roomCostLabels.map(([key])=>currency(r.roomBreakdown?.[key])),currency(r.fixed),number(r.model.breakEven),percent(r.scheduledBreakEvenFill)+' / '+percent(r.model.breakEvenFill),currency(r.forecast.bySource[source].revenue),currency(r.forecast.bySource[source].profit),percent(r.forecast.bySource[source].margin),
          ]}/></tr>)}
        </Table> : view==='slot' ? <Table columns={['Giờ chiếu','Phim','Phòng','Trạng thái','Phút vận hành','Ghế','Chi phí phòng','Đã chiếu thuần']}>
          {result.details.slice(0,shown).map(slot=><tr key={slot.showtimeId} className="border-t border-slate-800"><Cells values={[
            new Date(slot.startTime).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'}),filmNames.get(slot.movieId),roomNames.get(slot.roomId),
            slot.status,number(slot.minutes),number(slot.capacity),currency(slot.roomCost),currency(slot.revenue[source].completed),
          ]}/></tr>)}
        </Table>:<Table columns={['Nhóm','Suất','Phút vận hành','Ghế','Chi phí phòng','Đã chiếu thuần']}>
          {[...groups].sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=><tr key={k} className="border-t border-slate-800"><Cells values={[
            roomNames.get(k)||filmNames.get(k)||k,number(v.slots),number(v.minutes),number(v.capacity),currency(v.cost),currency(v.earned),
          ]}/></tr>)}
        </Table>}
        {view==='slot'&&shown<result.details.length&&<button type="button" className={field} onClick={()=>setShown(shown+50)}>Xem thêm suất</button>}
      </div>
      <div className={panel+' space-y-3'}>
        <h3 className="font-semibold text-cyan-100">Tổng chi phí theo tháng</h3>
        <Table columns={['Tháng','Bản quyền dự toán','Phòng theo lịch DB','Phòng theo kế hoạch','Phòng nhàn rỗi','Tổng chi phí cố định','Dự phòng','Đã chiếu thuần','Bán trước thuần','Doanh thu dự báo','Lời/lỗ dự báo']}>
          {result.monthly.map(m=><tr key={m.month} className="border-t border-slate-800"><Cells values={[
            m.month,currency(m.license),currency(m.roomCost),currency(m.plannedRoomCost),currency(m.idle),currency(m.fixed),currency(m.reserve),
            currency(m.revenue[source].completed),currency(m.revenue[source].advance),currency(m.forecast[source].revenue),currency(m.forecast[source].profit),
          ]}/></tr>)}
        </Table>
        <h3 className="font-semibold text-cyan-100">Bảy kịch bản công suất</h3>
        <Table columns={['Công suất','Vé kỳ vọng','Doanh thu mô hình','Giá vốn và phí mô hình','Lời/lỗ trước thuế','Biên lợi nhuận','Sau thuế mô hình']}>
          {report.scenarios.map(s=><tr key={s.fill} className="border-t border-slate-800"><Cells values={[
            s.fill+'%',number(s.tickets),currency(s.revenue),currency(s.variable),currency(s.profit),
            percent(s.revenue>0?s.profit/s.revenue:null),currency(s.afterTax),
          ]}/></tr>)}
        </Table>
      </div>
    </>}
  </section>;
}
