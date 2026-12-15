import { Fragment, useState } from 'react';
import api from '../../../../services/api';
import FilmBusinessConfigEditor from './FilmBusinessConfigEditor';
import CinemaCash from './CinemaCash';
import FinanceHint from '../components/FinanceHint';
import { currency, percent, field, financeBasis, financeTone, monthState, ProfitReconciliation } from './AnnualFinanceOverview';

const configEndpoint='/admin/statistics/film-business/config';
const panel='rounded-2xl border border-[var(--border-default)] bg-[var(--bg-secondary)] p-4';
const count=value=>value==null?'—':new Intl.NumberFormat('vi-VN').format(value);
const cell='p-3 whitespace-nowrap';

function Result({ title, values }) {
  const fixedOnly = values?.cost == null && values?.fixed != null;
  return <div className={panel}>
    <h3 className="mb-3 font-semibold text-white">{title}</h3>
    <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
      {[
        ['Tổng doanh thu',values?.revenue,'revenue'],
        [fixedOnly?'Chi phí cố định đã xác định':'Tổng chi phí',values?.cost??values?.fixed,fixedOnly?'fixed':'cost'],
        ['Lợi nhuận tạm tính trước khấu hao, trước thuế',values?.profit,'profit'],
      ].map(([label,value,topic],index)=><div key={label}><dt className="text-slate-400">{label}<FinanceHint label={label} topic={topic} /></dt>
        <dd className={index===2?financeTone(value):'text-white'}>{currency(value)}</dd></div>)}
    </dl>
    <ProfitReconciliation values={values} />
  </div>;
}

function Recovery({ estimate, closed }) {
  if(!estimate||estimate.threshold==null)return null;
  const risk=estimate.projectedRevenue!=null&&estimate.remainingRevenue>estimate.projectedRevenue;
  return <div className={panel}>
    <h3 className="mb-3 font-semibold text-white">Tiến độ hòa vốn cả tháng · Dự toán</h3>
    <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
      {[
        ['Doanh thu mục tiêu',currency(estimate.threshold),'threshold'],
        ['Chi phí biến đổi tại hòa vốn',currency(estimate.estimatedVariable),'breakVariable'],
        ['Doanh thu cần thêm',currency(estimate.remainingRevenue),'remainingRevenue'],
        ['Tiến độ thu hồi',percent(estimate.progress),'recovery'],
      ].map(([label,value,topic])=><div key={label}><dt className="text-slate-400">{label}<FinanceHint label={label} topic={topic} /></dt><dd>{value}</dd></div>)}
    </dl>
    {!closed&&estimate.projectedRevenue!=null&&<p className={`mt-3 text-sm ${risk?'text-[#FBBF24]':'text-slate-300'}`}>
      Doanh thu dự kiến từ các suất còn lại: {currency(estimate.projectedRevenue)}.
      <FinanceHint label="Doanh thu dự kiến từ các suất còn lại" topic="forecast" />
      {risk&&' Có nguy cơ chưa thu hồi đủ chi phí cuối kỳ.'}
    </p>}
  </div>;
}

export default function FilmBusinessReport({filters,report,onRefresh}) {
  const [opened,setOpened]=useState(null);
  const [config,setConfig]=useState(null);
  const [editing,setEditing]=useState(false);
  const [configError,setConfigError]=useState('');
  const {data,loading,error}=report;
  const source=data?.source;
  const simulated=source==='SIMULATED';
  const yearly=filters.timeRange==='this_year';
  const daily=filters.timeRange==='custom';
  const summary=financeBasis(data?.summary,source);
  const selectedMonth=data?.monthly?.find(item=>item.hasData);
  const rows=data?.rows??[];
  const monthResults=new Map((data?.monthly??[]).map(item=>[item.month,item]));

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

  const filmTable=rows=><div className="overflow-x-auto"><table className="w-full text-left text-xs text-slate-200">
      <thead className="bg-[var(--bg-surface)] text-slate-300"><tr>
        {[
          ['Kỳ / phim'],['Bán thuần theo ngày mua','sales'],['Khai thác theo ngày chiếu','screened'],
          ['Chi phí lũy kế','accruedCost'],['Lãi / lỗ tạm tính','filmProfit'],['Tỷ suất','margin'],['Vé hòa vốn cả kỳ','ticketsToBreakEven'],
        ].map(([label,topic])=><th key={label} scope="col" className={cell}>{label}{topic&&<FinanceHint label={label} topic={topic} />}</th>)}
      </tr></thead>
      <tbody>
        {rows.map(row=>{
          const id=row.movieId+'/'+row.month, active=opened===id;
          const revenue=row.revenue[source], result=simulated?row.operatingResult.SIMULATED:row.actual;
          const sales=row.sales[source];
          const status=monthResults.get(row.month);
          const values=[
            ['Doanh thu vé gộp',currency(sales.missingSplit?null:sales.ticketGross)],
            ['Doanh thu combo gộp',currency(sales.missingSplit?null:sales.comboGross)],
            ['Doanh thu bán thuần',currency(sales.net)],['Vé bán theo ngày mua',count(sales.tickets)],
            ['Bán trước theo ngày chiếu',currency(revenue.advance)],
            ['Chi phí biến đổi tạm tính',currency(result.variable)],
            ...(simulated?[
              ['Bản quyền lũy kế',currency(row.license)],['Bản quyền dự toán trong kỳ',currency(row.targetLicense)],
              ['Vận hành phân bổ lũy kế',currency(row.operatingCost)],
              ['Khấu hao tham chiếu (ngoài chi phí khai thác)',currency(row.depreciation)],['Doanh thu hòa vốn cuối kỳ',currency(row.recovery?.threshold)],
            ]:[['Bản quyền đã ghi nhận',currency(row.actual.license)]]),
            ['Chi phí biến đổi tại hòa vốn',currency(simulated?row.recovery?.estimatedVariable:null)],
            ['Chi phí',currency(result.cost??result.totalCost)],
            ['Lợi nhuận tạm tính trước khấu hao',currency(result.profit)],['Tỷ suất lợi nhuận',percent(result.margin)],
            ...(simulated?[['Hòa vốn dự toán',count(row.model?.breakEven)],['Hòa vốn theo số ghế lịch',percent(row.scheduledBreakEvenFill)]]:[]),
          ];
          return <Fragment key={id}>
            <tr className="border-t border-slate-800">
              <th scope="row" className="min-w-52 p-3"><button type="button" aria-expanded={active} className="text-left font-semibold text-white hover:text-cyan-300"
                onClick={()=>setOpened(active?null:id)}>{row.title}</button><div className="text-slate-400">{row.month} · {monthState(status??{})}</div></th>
              {[currency(sales.net),currency(revenue.completed),currency(result.cost??result.totalCost),currency(result.profit),
                percent(result.margin),count(simulated?row.model?.breakEven:null)].map((value,i)=><td key={i} className={cell+(i===3?" "+financeTone(result.profit):"")}>{value}</td>)}
            </tr>
            {active&&<tr><td colSpan={7} className="bg-[var(--bg-surface)] p-4"><dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {values.map(([label,value])=><div key={label}><dt className="text-slate-400">{label}</dt><dd>{value}</dd></div>)}
            </dl></td></tr>}
          </Fragment>;
        })}
        {!rows.length&&<tr><td colSpan={7} className="p-6 text-center text-slate-400">Chưa có phim trong phạm vi đã chọn.</td></tr>}
      </tbody>
    </table></div>;

  return <section className="space-y-4" aria-label="Kết quả kinh doanh">
    {source&&<p className="text-xs text-slate-400">{simulated?'Doanh thu mô phỏng · Chi phí dự toán':'Doanh thu đã xác minh · Chi phí thực tế'} · Đối soát đến {data.asOf}</p>}
    {(error||configError)&&<p role="alert" className="text-[#F87171]">{error||configError}</p>}
    {loading&&<p role="status">Đang tính báo cáo…</p>}
    {data&&<>
      {data.officialStart&&data.period?.end<data.officialStart&&<p role="status" className="text-sm text-[#FBBF24]">
        Kỳ kiểm thử trước khai trương. Báo cáo chính thức bắt đầu từ {data.officialStart.split('-').reverse().join('/')}.
      </p>}
      {simulated&&!data.operationStart&&<p role="status" className="text-sm text-[#FBBF24]">
        Admin cần xác nhận ngày bắt đầu vận hành trong Quản lý chi phí để báo cáo tính đủ chi phí và lợi nhuận.
      </p>}
      {simulated&&data.operationStart&&!!data.incompleteCostMonths?.length&&<p role="status" className="text-sm text-[#FBBF24]">
        Một số tháng thiếu chi tiết để tách chi phí vận hành khỏi khấu hao.
      </p>}
      <Result title={daily?'Kết quả kinh doanh ngày':yearly?'Kết quả kinh doanh năm':'Kết quả kinh doanh tháng'} values={summary}/>
      {daily&&<Result title="Lũy kế tháng đến ngày đã chọn" values={financeBasis(data.monthToDate,source)}/>}
      <CinemaCash cash={data.cash} section="operating" onRefresh={onRefresh} panel={panel}/>
      <section className="space-y-3" aria-label="Hiệu quả từng phim">
      <h3 className="font-semibold text-white">Hiệu quả từng phim</h3>
      {!yearly&&simulated&&<Recovery estimate={data.recovery} closed={selectedMonth?.status==='CLOSED'}/>}
      {yearly?data.monthly.map(month=><details key={month.month} className={panel}>
        <summary className="cursor-pointer font-semibold text-white">
          Tháng {Number(month.month.slice(5))} · {monthState(month)}
          {month.hasData&&month.status!=='FUTURE'&&<span className={'ml-3 '+financeTone(financeBasis(month,source)?.profit)}>
            {currency(financeBasis(month,source)?.profit)}
          </span>}
        </summary>
        <div className="mt-3 space-y-3">
          <Result title={month.status==='CURRENT'?'Kết quả lũy kế':'Kết quả tháng'} values={month.status==='FUTURE'?null:financeBasis(month,source)}/>
          {filmTable(rows.filter(row=>row.month===month.month))}
        </div>
      </details>):filmTable(rows)}
      </section>
      <CinemaCash cash={data.cash} section="fund" onRefresh={onRefresh} panel={panel}/>
      <details className={panel}>
        <summary className="cursor-pointer font-semibold text-white">Quản lý chi phí · Dự toán</summary>
        <dl className="my-3 grid gap-2 text-sm sm:grid-cols-3">
          {[
            ['Bản quyền lũy kế',summary?.license,'license'],['Vận hành phân bổ',summary?.allocated,'allocated'],
            ['Giá vốn và phí lũy kế',summary?.variable,'variable'],['Dự phòng theo dõi riêng',selectedMonth?.reserve,'reserveAllocation'],
            ['Chi phí chung chưa phân bổ',summary?.common,'common'],
            ['Chi phí chuẩn bị',summary?.preparation,'preparation'],
          ].map(([label,value,topic])=><div key={label}><dt className="text-slate-400">{label}<FinanceHint label={label} topic={topic} /></dt><dd>{currency(value)}</dd></div>)}
        </dl>
        {!editing&&<button type="button" className={field} onClick={openEditor}>Chỉnh sửa cấu hình dự toán</button>}
        {editing&&<FilmBusinessConfigEditor config={config.config} catalog={config.catalog} onSave={save}
          onClose={()=>setEditing(false)} panel={panel} field={field}/>}
      </details>
    </>}
  </section>;
}
