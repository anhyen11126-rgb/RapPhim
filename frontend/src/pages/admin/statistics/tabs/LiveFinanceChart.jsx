import { useLayoutEffect, useRef, useState } from 'react';
import { currency, financeBasis } from './AnnualFinanceOverview';
import './LiveFinanceChart.css';

const series=[['revenue','Doanh thu','#22D3EE'],['cost','Chi phí','#A78BFA'],['profit','Lợi nhuận','#34D399']];
const loss='#F87171';
const compact=new Intl.NumberFormat('vi-VN',{notation:'compact',maximumFractionDigits:1});
const clock=new Intl.DateTimeFormat('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',hour:'2-digit',minute:'2-digit'});
const tone=(key,value,color)=>key==='profit'?(value<0?loss:value===0?'#94A3B8':color):color;

function axis(groups,points){
  const values=[...groups.map(group=>group.values),...points].flatMap(item=>series.map(([key])=>item?.[key])).filter(Number.isFinite);
  const max=Math.max(1,...values),min=Math.min(0,...values);
  const range=(max-min)/5;
  const magnitude=10**Math.floor(Math.log10(range));
  const step=Math.max(1,[1,2,2.5,5,10].find(candidate=>candidate*magnitude>=range)*magnitude);
  const upper=Math.ceil(max/step),lower=Math.floor(min/step);
  return {y:value=>(upper-value/step)/(upper-lower)*100,
    ticks:Array.from({length:upper-lower+1},(_,index)=>(upper-index)*step)};
}

function LiveLines({ live,points,y,inspect }){
  const x=time=>(time-live.start)/(live.end-live.start)*100;
  const last=points.at(-1);
  if(!last)return null;
  return <>
    <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full overflow-visible">
      {series.flatMap(([key,,color])=>points.slice(1).map((point,index)=>{
        const previous=points[index];
        if(point[key]==null||previous[key]==null)return null;
        const startX=x(previous.time),endX=x(point.time),startY=y(previous[key]),endY=y(point[key]);
        return <g key={key+':'+point.time+':'+index}>
          <path d={`M${startX} ${startY} H${endX}`} vectorEffect="non-scaling-stroke"
            stroke={tone(key,previous[key],color)} strokeWidth="2" fill="none"/>
          {startY!==endY&&<path d={`M${endX} ${startY} V${endY}`} vectorEffect="non-scaling-stroke"
            stroke={tone(key,point[key],color)} strokeWidth="2" fill="none" pathLength="1" className="finance-live-event"/>}
        </g>;
      }))}
    </svg>
    {series.map(([key,,color])=>last[key]!=null&&<span key={key} className="finance-live-head" aria-hidden="true"
      style={{left:`${x(last.time)}%`,top:`${y(last[key])}%`,color:tone(key,last[key],color)}}/>)}
    <button type="button" className="absolute inset-0 focus-visible:outline focus-visible:outline-cyan-400"
      aria-label="Số liệu trong ngày hoạt động" onFocus={()=>inspect(last)} onClick={()=>inspect(last)}
      onPointerMove={event=>{
        if(event.pointerType!=='mouse'||event.buttons!==0)return;
        const rect=event.currentTarget.getBoundingClientRect();
        const time=live.start+(event.clientX-rect.left)/rect.width*(live.end-live.start);
        inspect(points.findLast(point=>point.time<=time)??points[0]);
      }}/>
  </>;
}

export default function LiveFinanceChart({days,live,source,monthlyLine}){
  const viewport=useRef(null);
  const follow=useRef(true);
  const drag=useRef(null);
  const [scroll,setScroll]=useState({offset:0,max:0});
  const [inspected,setInspected]=useState(null);
  const livePoints=live?.points[source]??[];
  const groups=days.map(day=>({day,values:day.hasData?financeBasis(day,source):null}));
  const {y,ticks}=axis(groups,livePoints);
  const lastDate=days.at(-1)?.date;
  const setPosition=(element,stick)=>{
    const max=Math.max(0,element.scrollWidth-element.clientWidth);
    if(stick)element.scrollLeft=max;
    setScroll({offset:element.scrollLeft,max});
  };
  useLayoutEffect(()=>{
    const element=viewport.current;
    setPosition(element,follow.current);
    const observer=new ResizeObserver(()=>setPosition(element,follow.current));
    observer.observe(element);
    return ()=>observer.disconnect();
  },[lastDate,live?.date,days.length]);

  const selected=groups.find(group=>group.day.date===inspected?.date);
  const selectedPoint=inspected?.time!=null&&inspected.date===live?.date
    ?livePoints.findLast(point=>point.time<=inspected.time):null;
  const values=selected?(selectedPoint??selected.values):(livePoints.at(-1)??groups.at(-1)?.values);
  const shownDay=selected?.day??days.at(-1);
  const goTo=offset=>{
    const element=viewport.current;
    follow.current=offset>=element.scrollWidth-element.clientWidth-2;
    element.scrollLeft=offset;
    setPosition(element,false);
  };
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
      <div className="flex flex-wrap gap-3">
        {[...series.slice(0,2),['gain','Lãi','#34D399'],['loss','Lỗ',loss]].map(([key,label,color])=>
          <span key={key} className="inline-flex items-center gap-1"><i className="size-2 rounded-sm" style={{background:color}}/>{label}</span>)}
      </div>
      <button type="button" onClick={()=>{follow.current=true;setInspected(null);setPosition(viewport.current,true);}}
        className="rounded-lg border border-cyan-800 px-3 py-1.5 text-cyan-200">Về hiện tại</button>
    </div>
    <div className="grid min-w-0 grid-cols-[max-content_minmax(0,1fr)] pt-3">
      <div className="grid h-44 pr-2 text-[11px] text-slate-400" aria-label="Trục tiền VNĐ">
        {ticks.map(value=><span key={value} className="relative self-start justify-self-end -translate-y-1/2 whitespace-nowrap"
          style={{gridArea:'1 / 1',top:`${y(value)}%`}}>{compact.format(value)} đ</span>)}
      </div>
      <div ref={viewport} className="finance-timeline min-w-0 overflow-x-auto cursor-grab active:cursor-grabbing"
        aria-label="Trục thời gian kết quả kinh doanh" tabIndex={0}
        onScroll={event=>{
          const element=event.currentTarget;
          follow.current=element.scrollLeft>=element.scrollWidth-element.clientWidth-2;
          setPosition(element,false);
        }}
        onPointerDown={event=>{
          if(event.pointerType==='mouse'&&event.button===0)drag.current={x:event.clientX,left:event.currentTarget.scrollLeft,moved:false};
        }}
        onPointerMove={event=>{
          if(event.pointerType!=='mouse'||!drag.current||!(event.buttons&1))return;
          const delta=event.clientX-drag.current.x;
          if(!drag.current.moved&&Math.abs(delta)<5)return;
          drag.current.moved=true;
          event.currentTarget.setPointerCapture(event.pointerId);
          goTo(drag.current.left-delta);
        }}
        onPointerCancel={()=>{drag.current=null;}}
        onClickCapture={event=>{if(drag.current?.moved){event.stopPropagation();drag.current=null;}}}>
        <div className="relative flex w-max min-w-full select-none">
          <div className="pointer-events-none absolute inset-x-0 top-0 h-44">
            {ticks.map(value=><div key={value} className={`absolute inset-x-0 border-t ${value===0?'border-slate-400':'border-slate-700'}`}
              style={{top:`${y(value)}%`}}/>)}
          </div>
          {groups.map(({day,values})=>day.date===live?.date?<div key={day.date} className="finance-live-day shrink-0">
            <div className="relative h-44">
              <LiveLines key={day.date} live={live} points={livePoints} y={y}
                inspect={point=>setInspected({date:day.date,time:point.time})}/>
            </div>
            <div className="flex justify-between gap-1 pt-2 text-[10px] text-slate-300">
              {monthlyLine?<><span>{day.dateLabel} · Ngày 01</span><span>Ngày 10</span><span>Ngày 20</span><span>Cuối tháng</span></>
                :<><span>{day.dateLabel} · 08:00</span><span>14:00</span><span>20:00</span><span>02:00</span></>}
            </div>
          </div>:<button type="button" key={day.date} aria-label={day.date} data-history-day={day.date}
            className="relative flex min-w-14 flex-1 flex-col justify-start focus-visible:outline focus-visible:outline-cyan-400"
            onClick={()=>setInspected({date:day.date})} onFocus={()=>setInspected({date:day.date})}
            onMouseEnter={()=>{if(!drag.current?.moved)setInspected({date:day.date});}}>
            <span className="relative mx-auto block h-44 w-full max-w-20">
              {series.map(([key,,color],index)=>values?.[key]!=null&&<i key={key} className="absolute w-[17%] -translate-x-1/2 rounded-sm"
                style={{left:`${27+index*23}%`,background:`linear-gradient(0deg,${tone(key,values[key],color)}55,${tone(key,values[key],color)})`,top:`${Math.min(y(0),y(values[key]))}%`,
                  height:`${Math.abs(y(0)-y(values[key]))}%`}}/>)}
            </span>
            <span className="w-full pt-2 text-center text-xs tabular-nums">{day.dateLabel}</span>
          </button>)}
        </div>
      </div>
    </div>
    {scroll.max>0&&<div className="relative h-5">
      <svg className="pointer-events-none absolute inset-0 h-full w-full opacity-50" viewBox={`0 0 ${groups.length} 20`} preserveAspectRatio="none" aria-hidden="true">
        {groups.map(({day,values},index)=>{
          const height=Math.max(1,Math.abs(y(values?.revenue??0)-y(0))/5);
          return <rect key={day.date} x={index} y={20-height} width=".8" height={height} fill="#22D3EE"/>;
        })}
      </svg>
      <input type="range" aria-label="Minimap thời gian" min={0} max={scroll.max} value={scroll.offset} step="any"
        onChange={event=>goTo(Number(event.target.value))} className="finance-minimap relative h-full w-full cursor-ew-resize appearance-none bg-transparent"/>
    </div>}
    <p className="min-h-5 text-xs text-slate-300">
      {shownDay?.dateLabel}{selectedPoint&&` · ${clock.format(selectedPoint.time)}`}
      {values?` · ${series.map(([key,label])=>label+' '+currency(values[key])).join(' · ')}`:null}
      {shownDay?.advance&&` · Bán trước ${currency(shownDay.advance[source])}`}
      {values?.profit==null&&<span className="text-[#FBBF24]"> · Chưa đủ dữ liệu lợi nhuận</span>}
    </p>
  </div>;
}
