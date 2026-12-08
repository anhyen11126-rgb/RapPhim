import { formatNumber } from '../utils/statisticsFormatter';

const segments=[
  ['sold','Đã bán','bg-cyan-400'],
  ['closed','Đóng bán','bg-slate-500'],
  ['unopened','Chưa mở bán','bg-[#FBBF24]'],
  ['bookable','Còn đặt được','bg-[#34D399]'],
];
const phases=[['completed','Đã chiếu'],['ongoing','Đang chiếu / dọn phòng'],['upcoming','Sắp chiếu']];
const occupancyLabels={completed:'Lấp đầy suất hoàn tất',ongoing:'Tỷ lệ lấp đầy hiện tại',upcoming:'Tỷ lệ đặt trước'};

export default function SeatScope({ scope }) {
  if(!scope)return null;
  return <section aria-label="Đối soát công suất ghế" className="grid gap-3 lg:grid-cols-3">
    {phases.map(([phase,label])=>{
      const bucket=scope[phase];
      return <article key={phase} className="space-y-2 rounded-xl border border-[var(--border-default)] bg-[var(--bg-secondary)] p-3">
        <h3 className="font-semibold text-white">{label}</h3>
        <p className="text-xs text-slate-300">{formatNumber(bucket.showtimes)} suất · {formatNumber(bucket.capacity)} ghế theo suất · {formatNumber(bucket.vacant)} ghế trống</p>
        <p className="text-xs text-cyan-200">
          {occupancyLabels[phase]}{' '}
          {bucket.capacity&&!bucket.missingShowtimes?(bucket.sold/bucket.capacity).toLocaleString('vi-VN',{style:'percent',maximumFractionDigits:2}):'—'}
        </p>
        <div aria-hidden="true" className="flex h-2 overflow-hidden rounded bg-slate-800">
          {segments.map(([key,,color])=><span key={key} className={color}
            style={{width:`${bucket.capacity?bucket[key]/bucket.capacity*100:0}%`}}/>)}
        </div>
        <dl className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
          {segments.map(([key,title,color])=><div key={key} className="flex items-center gap-1">
            <i aria-hidden="true" className={color+' size-2 rounded-sm'}/><dt>{title}</dt>
            <dd className="tabular-nums text-white">{formatNumber(bucket[key])}</dd>
          </div>)}
        </dl>
      </article>;
    })}
  </section>;
}
