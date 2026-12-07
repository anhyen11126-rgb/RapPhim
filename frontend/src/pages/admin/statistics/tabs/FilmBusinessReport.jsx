import { Fragment, useState } from 'react';
import api from '../../../../services/api';
import FilmBusinessConfigEditor from './FilmBusinessConfigEditor';
import { currency, percent, field, financeBasis, monthState } from './AnnualFinanceOverview';

const configEndpoint='/admin/statistics/film-business/config';
const panel='rounded-2xl border border-[var(--border-default)] bg-[var(--bg-secondary)] p-4';
const count=value=>value==null?'—':new Intl.NumberFormat('vi-VN').format(value);
const cell='p-3 whitespace-nowrap';

export default function FilmBusinessReport({filters,report,searchTerm,onMonth,onRefresh}) {
  const [opened,setOpened]=useState(null);
  const [config,setConfig]=useState(null);
  const [editing,setEditing]=useState(false);
  const [configError,setConfigError]=useState('');
  const {data,loading,error}=report;
  const source=data?.source;
  const simulated=source==='SIMULATED';
  const month=filters.timeRange==='this_year'?'ALL':String(filters.year).padStart(4,'0')+'-'+String(filters.month).padStart(2,'0');
  const rows=(data?.rows??[]).filter(row=>row.title.toLocaleLowerCase('vi').includes(searchTerm.trim().toLocaleLowerCase('vi')));
  const selectedMonth=(data?.monthly??[]).find(item=>item.month===month);
  const summary=financeBasis(data?.summary,source);

  async function openEditor(){
    setConfigError('');
    try {
      const response=await api.get(configEndpoint);
      setConfig(response.data.data);
      setEditing(true);
    }catch(err){setConfigError(err.response?.data?.message||'Không tải được cấu hình.');}
  }
  async function save(model){
    await api.put(configEndpoint,{expectedRevision:config.config?.revision??0,model});
    setEditing(false);
    onRefresh();
  }

  return <section className="space-y-4" aria-label="Kết quả kinh doanh theo mô hình">
    <div className="flex flex-wrap items-end gap-3">
      <p className="self-center text-sm font-semibold text-slate-200">Năm kinh doanh {filters.year}</p>
      <label className="grid gap-1 text-xs">Tháng khai thác
        <select value={month} className={field} onChange={event=>{onMonth(event.target.value);setOpened(null);}}>
          <option value="ALL">Tất cả</option>
          {Array.from({length:12},(_,i)=>String(filters.year).padStart(4,'0')+'-'+String(i+1).padStart(2,'0')).map((value,i)=>
            <option key={value} value={value}>Tháng {i+1}</option>)}
        </select>
      </label>
      {!editing&&<button type="button" className={field+' ml-auto'} onClick={openEditor}>Chỉnh sửa cấu hình dự toán</button>}
    </div>
    {editing&&<FilmBusinessConfigEditor config={config.config} catalog={config.catalog} onSave={save}
      onClose={()=>setEditing(false)} panel={panel} field={field}/>}
    {(error||configError)&&<p role="alert" className="text-rose-300">{error||configError}</p>}
    {loading&&<p role="status">Đang tính báo cáo…</p>}
    {summary&&<dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
      {[
        ['Doanh thu đã chiếu lũy kế',summary.revenue],
        [summary.cost==null&&summary.fixed!=null?'Chi phí cố định lũy kế đã xác định':'Chi phí lũy kế',summary.cost??summary.fixed],
        ['Chi phí chung chưa phân bổ',summary.common],['Lãi / lỗ lũy kế',summary.profit],
      ].map(([label,value])=><div key={label}><dt className="text-slate-400">{label}</dt><dd>{currency(value)}</dd></div>)}
    </dl>}
    {summary?.target!=null&&<p className="text-sm">Mục tiêu thu hồi chi phí cố định cả kỳ: <strong>{currency(summary.target)}</strong></p>}
    {selectedMonth&&<p className="text-xs text-slate-400">{monthState(selectedMonth)} · Dự phòng {currency(selectedMonth.reserve)} · Sổ dự toán {currency(selectedMonth.plannedLedger)}</p>}
    {source==='VERIFIED'
      ? <p className="text-xs text-slate-400">Chi phí dựa trên chứng từ đã ghi nhận. Kết quả từng phim gồm chi phí gắn trực tiếp, còn chi phí chung nằm trong tổng tháng và năm.</p>
      : <p className="text-xs text-slate-400">Bản quyền và ngân sách phòng được phân bổ theo ngày lịch Việt Nam. Giá vốn và phí ước tính tính trên suất đã chiếu. Dự phòng theo dõi riêng.</p>}
    {data&&<div className="overflow-x-auto"><table className="w-full text-left text-xs text-slate-200">
      <thead className="bg-[var(--bg-surface)] text-slate-300"><tr>
        {['Kỳ / phim','Đã chiếu thuần','Bán trước thuần','Chi phí lũy kế','Lãi / lỗ lũy kế','Tỷ suất','Vé hòa vốn cả kỳ'].map(label=><th key={label} scope="col" className={cell}>{label}</th>)}
      </tr></thead>
      <tbody>
        {rows.map(row=>{
          const id=row.movieId+'/'+row.month, active=opened===id;
          const revenue=row.revenue[source], result=simulated?row.operatingResult.SIMULATED:row.actual;
          const status=data.monthly.find(item=>item.month===row.month);
          const values=[
            ['Doanh thu vé gộp',currency(revenue.completedMissingSplit?null:revenue.completedTicketRevenue)],
            ['Doanh thu combo gộp',currency(revenue.completedMissingSplit?null:revenue.completedComboRevenue)],
            ['Doanh thu thuần',currency(revenue.completed)],
            ...(simulated?[
              ['Bản quyền lũy kế',currency(row.license)],['Vận hành phân bổ lũy kế',currency(row.operatingCost)],
              ['Khấu hao phân bổ lũy kế',currency(row.depreciation)],['Mục tiêu thu hồi cả kỳ',currency(row.targetFixed)],
            ]:[['Bản quyền đã ghi nhận',currency(row.actual.license)]]),
            ['Chi phí',currency(result.cost??result.totalCost)],
            ['Lợi nhuận',currency(result.profit)],['Tỷ suất lợi nhuận',percent(result.margin)],
            ...(simulated?[['Hòa vốn dự toán',count(row.model.breakEven)],['Hòa vốn theo số ghế lịch',percent(row.scheduledBreakEvenFill)]]:[]),
          ];
          return <Fragment key={id}>
            <tr className="border-t border-slate-800">
              <th scope="row" className="min-w-52 p-3"><button type="button" aria-expanded={active} className="text-left font-semibold text-white hover:text-cyan-300"
                onClick={()=>setOpened(active?null:id)}>{row.title}</button><div className="text-slate-400">{row.month} · {monthState(status)}</div></th>
              {[currency(revenue.completed),currency(revenue.advance),currency(result.cost??result.totalCost),currency(result.profit),
                percent(result.margin),count(simulated?row.model.breakEven:null)].map((value,i)=><td key={i} className={cell}>{value}</td>)}
            </tr>
            {active&&<tr><td colSpan={7} className="bg-[var(--bg-surface)] p-4"><dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {values.map(([label,value])=><div key={label}><dt className="text-slate-400">{label}</dt><dd>{value}</dd></div>)}
            </dl></td></tr>}
          </Fragment>;
        })}
        {!rows.length&&<tr><td colSpan={7} className="p-6 text-center text-slate-400">Chưa có phim trong phạm vi đã chọn.</td></tr>}
      </tbody>
    </table></div>}
  </section>;
}
