import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';
import { useState } from 'react';
import { cinemaDate } from '../../../../utils/cinemaCalendar';

const weekdays=['T2','T3','T4','T5','T6','T7','CN'];
const groupsOfYears=12;
const nav='grid h-9 w-9 place-items-center rounded-lg text-slate-200 hover:bg-slate-700/50 disabled:opacity-30 focus-visible:outline focus-visible:outline-cyan-400';
const cell='min-w-0 rounded-lg border border-slate-700 bg-[var(--bg-surface)] py-2 text-sm text-slate-200 hover:border-cyan-500 focus-visible:outline focus-visible:outline-cyan-400 aria-pressed:border-cyan-400 aria-pressed:bg-cyan-400/15 aria-pressed:text-cyan-300';
const pad=(value,width=2)=>String(value).padStart(width,'0');
const dateKey=(year,month,date)=>[pad(year,4),pad(month),pad(date)].join('-');
const range=(count,first=1)=>Array.from({length:count},(_,index)=>first+index);
const validYear=year=>year>=1&&year<=9999;
const utc=(year,month,date)=>{
  const result=new Date(0);
  result.setUTCFullYear(year,month-1,date);
  return result;
};

export default function StatisticsCalendar({id,mode,filters,onSelect}) {
  const current=cinemaDate();
  const [currentYear,currentMonth,currentDay]=current.split('-').map(Number);
  const [year,setYear]=useState(filters.year);
  const [month,setMonth]=useState(filters.month);
  const yearFirst=Math.floor((year-1)/groupsOfYears)*groupsOfYears+1;
  const annual=mode==='this_year', daily=mode==='day', monthly=mode==='by_month';
  const yearStep=annual?groupsOfYears:1;
  const navigateMonth=direction=>{
    const date=utc(year,month+direction,1);
    if(validYear(date.getUTCFullYear())){setYear(date.getUTCFullYear());setMonth(date.getUTCMonth()+1);}
  };
  const previous=utc(year,month-1,1).getUTCFullYear();
  const next=utc(year,month+1,1).getUTCFullYear();
  const item=(label,selected,today,action,key=label)=>(
    <button key={key} type="button" aria-pressed={selected} aria-current={today?'date':undefined}
      className={cell+(today?' ring-1 ring-inset ring-cyan-500/40':'')} onClick={action}>{label}</button>
  );
  const gotoCurrent=()=>{
    const quarter=Math.ceil(currentMonth/3);
    onSelect(daily?{year:currentYear,month:currentMonth,date:dateKey(currentYear,currentMonth,currentDay)}
      :monthly?{year:currentYear,month:currentMonth}:annual?{year:currentYear}:{year:currentYear,quarter});
  };
  return <div id={id} role="dialog" aria-label="Chọn thời gian báo cáo"
    className="absolute right-0 top-full z-40 mt-2 w-[27rem] max-w-[calc(200%+0.65rem)] space-y-3 rounded-2xl border border-cyan-900 bg-[var(--bg-secondary)] p-3 shadow-[0_12px_36px_rgba(8,145,178,0.18)] sm:p-4 md:left-0 md:right-auto md:max-w-[calc(300%+1.3rem)]">
    <div className="flex items-center justify-between gap-1 border-b border-slate-700 pb-2">
      <button type="button" className={nav} aria-label={annual?'Nhóm năm trước':'Năm trước'}
        disabled={!validYear(year-yearStep)} onClick={()=>setYear(year-yearStep)}>
        <ChevronsLeft size={18} aria-hidden="true"/>
      </button>
      {daily&&<button type="button" className={nav} aria-label="Tháng trước" disabled={!validYear(previous)} onClick={()=>navigateMonth(-1)}>
        <ChevronLeft size={18} aria-hidden="true"/>
      </button>}
      <span aria-live="polite" className="min-w-0 flex-1 text-center text-sm font-bold tabular-nums text-slate-100">
        {annual?`${yearFirst} – ${Math.min(9999,yearFirst+groupsOfYears-1)}`:daily?`Tháng ${month}/${year}`:`Năm ${year}`}
      </span>
      {daily&&<button type="button" className={nav} aria-label="Tháng sau" disabled={!validYear(next)} onClick={()=>navigateMonth(1)}>
        <ChevronRight size={18} aria-hidden="true"/>
      </button>}
      <button type="button" className={nav} aria-label={annual?'Nhóm năm sau':'Năm sau'}
        disabled={annual?yearFirst+groupsOfYears>9999:!validYear(year+yearStep)}
        onClick={()=>setYear(Math.min(9999,year+yearStep))}>
        <ChevronsRight size={18} aria-hidden="true"/>
      </button>
    </div>
    {daily ? <div className="grid grid-cols-7 gap-1" role="group" aria-label="Ngày báo cáo">
      {weekdays.map(label=><span key={label} className="py-1 text-center text-xs text-slate-400">{label}</span>)}
      {range((utc(year,month,1).getUTCDay()+6)%7).map(index=><span key={'blank'+index} aria-hidden="true"/>)}
      {range(utc(year,month+1,0).getUTCDate()).map(date=>{
        const value=dateKey(year,month,date);
        return item(date,filters.customStart===value,current===value,()=>onSelect({year,month,date:value}),value);
      })}
    </div> : monthly ? <div className="grid grid-cols-3 gap-2" role="group" aria-label="Tháng báo cáo">
      {range(12).map(value=>item('Tháng '+value,filters.year===year&&filters.month===value,
        currentYear===year&&currentMonth===value,()=>onSelect({year,month:value})))}
    </div> : annual ? <div className="grid grid-cols-3 gap-2" role="group" aria-label="Năm báo cáo">
      {range(groupsOfYears,yearFirst).filter(validYear).map(value=>item(value,filters.year===value,currentYear===value,()=>onSelect({year:value})))}
    </div> : <div className="grid grid-cols-2 gap-2" role="group" aria-label="Quý báo cáo">
      {range(4).map(quarter=>item('Quý '+quarter,filters.year===year&&filters.quarter===quarter,
        currentYear===year&&Math.ceil(currentMonth/3)===quarter,()=>onSelect({year,quarter})))}
    </div>}
    <button type="button" className="rounded-lg border border-cyan-800 px-3 py-2 text-sm font-semibold text-cyan-200 hover:bg-cyan-500/10"
      onClick={gotoCurrent}>{daily?'Hôm nay':monthly?'Tháng hiện tại':annual?'Năm hiện tại':'Quý hiện tại'}</button>
  </div>;
}
