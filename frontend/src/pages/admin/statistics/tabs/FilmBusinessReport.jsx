import { useEffect, useState } from 'react';
import api from '../../../../services/api';
import FilmBusinessConfigEditor, { roomCostLabels } from './FilmBusinessConfigEditor';

const configEndpoint = '/admin/statistics/film-business/config';
const format = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 });
const currency = value => value == null ? '—' : format.format(value) + ' đ';
const number = value => value == null ? '—' : format.format(value);
const percent = value => value == null ? '—' : new Intl.NumberFormat('vi-VN', { style:'percent', maximumFractionDigits:2 }).format(value);
const panel = 'rounded-2xl border border-[var(--border-default)] bg-[var(--bg-secondary)] p-4';
const field = 'rounded-lg border border-slate-700 bg-[var(--bg-surface)] px-3 py-2 text-sm text-white';

function Table({ columns, children }) {
  return <div className="overflow-x-auto"><table className="w-full text-left text-xs text-slate-200">
    <thead className="bg-slate-900 text-slate-300"><tr>{columns.map(label=><th scope="col" className="p-3 whitespace-nowrap" key={label}>{label}</th>)}</tr></thead>
    <tbody>{children}</tbody>
  </table></div>;
}

function Cells({ values }) {
  return <>{values.map((value,index)=><td key={index} className="p-3 whitespace-nowrap">{value}</td>)}</>;
}

export default function FilmBusinessReport({ filters, revision, financeMode, searchTerm, onSelectMovie }) {
  const [config,setConfig]=useState(null);
  const [catalog,setCatalog]=useState(null);
  const [configError,setConfigError]=useState('');
  const [configRefresh,setConfigRefresh]=useState(0);
  const [wholeModel,setWholeModel]=useState(false);
  const [editing,setEditing]=useState(false);
  const [result,setResult]=useState(null);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState('');
  const [sourceOverride,setSourceOverride]=useState(null);
  const source=sourceOverride??(financeMode==='VERIFIED'?'VERIFIED':'SIMULATED');
  const { timeRange, month, quarter, year, customStart, customEnd, movieId, roomId, roomType }=filters;
  const configRevision=config?.revision;
  useEffect(()=>{
    const controller=new AbortController();
    setConfigError('');
    api.get(configEndpoint,{signal:controller.signal}).then(({data})=>{
      if(controller.signal.aborted)return;
      setConfig(data.data.config);setCatalog(data.data.catalog);
    }).catch(err=>{
      if(!controller.signal.aborted)setConfigError(err.response?.data?.message || 'Không tải được cấu hình.');
    });
    return ()=>controller.abort();
  },[configRefresh,revision]);

  useEffect(()=>{
    if(!configRevision) return;
    const controller=new AbortController();
    setLoading(true);setResult(null);setError('');
    api.post('/admin/statistics/film-business/preview',{
      revision:configRevision,filters:{wholeModel,timeRange,month,quarter,year,customStart,customEnd,movieId,roomId,roomType},
    },{signal:controller.signal})
      .then(({data})=>{if(!controller.signal.aborted)setResult(data.data);})
      .catch(err=>{if(!controller.signal.aborted)setError(err.response?.data?.message || 'Không tải được mô hình tài chính.');})
      .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return ()=>controller.abort();
  },[configRevision,wholeModel,timeRange,month,quarter,year,customStart,customEnd,movieId,roomId,roomType,revision]);

  async function save(model){
    const {data}=await api.put(configEndpoint,{expectedRevision:configRevision??0,model});
    setConfig(data.data);setEditing(false);
  }

  const report=result?.summary;
  const diagnostics=result?.diagnostics;
  const rows=result?.rows.filter(row=>row.title.toLocaleLowerCase('vi').includes(searchTerm.trim().toLocaleLowerCase('vi')))??[];

  return <section className="space-y-4" aria-label="Kết quả kinh doanh theo mô hình">
    <div className="flex flex-wrap items-center justify-between gap-3">
      {config && <p className="text-sm text-slate-300">{config.model.version} · Phiên bản {config.revision}</p>}
      {config && <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={wholeModel} onChange={event=>setWholeModel(event.target.checked)}/> Toàn kỳ mô hình
      </label>}
      {config && <label className="flex items-center gap-2 text-sm">Nguồn doanh thu
        <select className={field} value={source} onChange={event=>setSourceOverride(event.target.value)}>
          <option value="SIMULATED">Mô phỏng · SIMULATED</option>
          <option value="VERIFIED">Thực tế đã xác minh · VERIFIED</option>
        </select>
      </label>}
      <div className="flex flex-wrap gap-2">
        {catalog&&!editing&&<button className={field} type="button" onClick={()=>setEditing(true)}>{config?'Chỉnh sửa cấu hình':'Tạo cấu hình'}</button>}
        {(catalog||configError)&&<button className={field} type="button" onClick={()=>{setEditing(false);setConfigRefresh(current=>current+1);}}>Tải lại cấu hình</button>}
      </div>
    </div>
    {editing&&catalog&&<FilmBusinessConfigEditor key={configRevision??0} config={config} catalog={catalog}
      onSave={save} onClose={()=>setEditing(false)} panel={panel} field={field}/>}
    {configError&&<p role="alert" className="text-rose-300">{configError}</p>}
    {loading&&<p role="status">Đang tính báo cáo…</p>}
    {error&&<p role="alert" className="text-rose-300">{error}</p>}
    {catalog&&!config&&!editing&&<p className="text-sm text-slate-300">Chưa có cấu hình tài chính được lưu.</p>}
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
      <div className="space-y-1 text-sm text-slate-300">
        <p>Hòa vốn {number(report.breakEven)} vé · theo ghế lịch {percent(report.scheduledBreakEvenFill)} · theo công suất kế hoạch {percent(report.breakEvenFill)}</p>
        <p>Số ghế theo lịch {number(report.capacity)} · công suất giả định {number(report.capacityPlan?.seats)}</p>
        <p>Lợi nhuận mô hình lấy doanh thu thuần của suất đã chiếu trừ bản quyền, vận hành và khấu hao phân bổ, giá vốn combo và phí thanh toán ước tính. Sổ chi phí và dự phòng được theo dõi riêng.</p>
        {roomId!=='ALL'||roomType!=='ALL' ? <p>Khi lọc theo phòng, chi phí chỉ gồm các khoản phân bổ được tới phòng.</p> : null}
        {diagnostics.missingRates>0 && <p className="text-amber-200">{diagnostics.missingRates} suất thiếu đơn giá phòng.</p>}
      </div>
      <Table columns={['Kỳ / phim','Vé đã chiếu','Doanh thu vé gộp','Doanh thu combo gộp','Đã chiếu thuần','Bán trước thuần',
        'Bản quyền dự toán','Vận hành và khấu hao phân bổ','Giá vốn và phí ước tính','Tổng chi phí mô hình',
        'Lợi nhuận mô hình','Tỷ suất','Vé hòa vốn','Lấp đầy hòa vốn theo lịch']}>
        {rows.map(row=>{
          const recorded=row.revenue[source], operating=row.operatingResult[source];
          return <tr key={row.movieId} className="border-t border-slate-800">
            <td className="min-w-56 p-3"><button type="button" className="text-left font-semibold text-white hover:text-cyan-300"
              onClick={()=>onSelectMovie?.(row.movieId)}>{row.title}</button><div className="text-slate-400">{row.month}</div></td>
            <Cells values={[
              number(recorded.tickets),currency(recorded.completedMissingSplit?null:recorded.completedTicketRevenue),
              currency(recorded.completedMissingSplit?null:recorded.completedComboRevenue),currency(recorded.completed),currency(recorded.advance),
              currency(row.license),currency(row.missingRates?null:row.roomCost+row.plannedRoomCost),
              currency(operating.variable),currency(operating.totalCost),currency(operating.profit),percent(operating.margin),
              number(row.model.breakEven),percent(row.scheduledBreakEvenFill),
            ]}/>
          </tr>;
        })}
        {!rows.length&&<tr><td colSpan={14} className="p-6 text-center text-slate-400">Không có phim thuộc mô hình trong phạm vi đã chọn.</td></tr>}
      </Table>
      {rows.some(row=>row.revenue[source].completedMissingSplit>0) && <p className="text-xs text-amber-200">
        Một số đơn của suất đã chiếu thiếu chi tiết vé và combo. Doanh thu thuần vẫn hiển thị theo đơn.
      </p>}
    </>}
  </section>;
}
