import { useId, useLayoutEffect, useRef, useState } from 'react';
import { currency, financeBasis } from './AnnualFinanceOverview';
import './LiveFinanceChart.css';

const series=[['revenue','Doanh thu bán thuần','#22D3EE'],['cost','Chi phí','#A78BFA'],['profit','Lợi nhuận tạm tính','#34D399']];
const loss='#F87171';
const compact=new Intl.NumberFormat('vi-VN',{notation:'compact',maximumFractionDigits:1});
const clock=new Intl.DateTimeFormat('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',hour:'2-digit',minute:'2-digit'});
const calendarDate=new Intl.DateTimeFormat('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',dateStyle:'short'});
function chartPeriod(date,time){
  if(!date)return '';
  if(time!=null)return `Lũy kế đến ${clock.format(time)} · ${calendarDate.format(time)}`;
  if(date.length===7)return `Tháng ${date.split('-').reverse().join('/')}`;
  if(date.length===10)return `Ngày ${date.split('-').reverse().join('/')}`;
  return `${clock.format(new Date(date))} · ${calendarDate.format(new Date(date))}`;
}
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

function curve(points){
  if(!points.length)return '';
  return points.slice(1).reduce((path,[x,y],index)=>{
    const [previousX,previousY]=points[index];
    const third=(x-previousX)/3;
    return `${path} C${previousX+third} ${previousY} ${x-third} ${y} ${x} ${y}`;
  },`M${points[0].join(' ')}`);
}

function LiveLines({ live,points,y,inspect }){
  const id=useId();
  const x=time=>(time-live.start)/(live.end-live.start)*100;
  const last=points.at(-1);
  if(!last)return null;
  const zero=Math.min(100,Math.max(0,y(0)));
  return <>
    <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full">
      <defs>
        {series.map(([key,,color])=><linearGradient key={key} id={id+key+'area'} x2="0" y2="1">
          <stop stopColor={color} stopOpacity=".26"/>
          <stop offset="1" stopColor={key==='profit'?loss:color} stopOpacity=".04"/>
        </linearGradient>)}
        <linearGradient id={id+'profit'} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="0" y2="100">
          <stop offset={zero/100} stopColor="#34D399"/><stop offset={zero/100} stopColor={loss}/>
        </linearGradient>
      </defs>
      {series.flatMap(([key,,color])=>{
        const runs=[[]];
        for(const point of points){
          if(Number.isFinite(point[key]))runs.at(-1).push([x(point.time),y(point[key])]);
          else if(runs.at(-1).length)runs.push([]);
        }
        return runs.filter(run=>run.length>1).map(run=>{
          const path=curve(run);
          const changed=run.filter((point,index)=>index===0||point[1]!==run[index-1][1]).map(point=>point.join(':')).join('/');
          const stroke=key!=='profit'?color:run.every(([,value])=>value===zero)?'#94A3B8':`url(#${id}profit)`;
          return <g key={key+run[0][0]}>
            <path d={`${path} L${run.at(-1)[0]} ${zero} L${run[0][0]} ${zero} Z`} fill={`url(#${id+key}area)`} className="finance-live-area"/>
            <path key={changed} d={path} vectorEffect="non-scaling-stroke" stroke={stroke}
              strokeWidth="1.65" fill="none" pathLength="1" className="finance-live-event"/>
          </g>;
        });
      })}
    </svg>
    {series.map(([key,,color])=>last[key]!=null&&<span key={key} className="finance-live-head" aria-hidden="true"
      style={{left:`${x(last.time)}%`,top:`${y(last[key])}%`,color:tone(key,last[key],color)}}/>)}
    <button type="button" className="absolute inset-0 focus-visible:outline focus-visible:outline-cyan-400"
      aria-label="Số liệu trong ngày hoạt động" onFocus={event=>inspect(last,event)} onClick={event=>inspect(last,event)}
      onPointerMove={event=>{
        if(event.pointerType!=='mouse'||event.buttons!==0)return;
        const rect=event.currentTarget.getBoundingClientRect();
        const time=live.start+(event.clientX-rect.left)/rect.width*(live.end-live.start);
        inspect(points.findLast(point=>point.time<=time)??points[0],event);
      }}/>
  </>;
}

function Minimap({groups,live,scroll,onSeek}){
  const relative=useRef(null);
  const width=scroll.max+scroll.width;
  const selection=scroll.width/width*100;
  const left=scroll.offset/width*100;
  const peak=Math.max(1,...groups.map(group=>Math.abs(group.values?.revenue??0)),
    ...(live?.points??[]).map(point=>Math.abs(point.revenue)));
  const historical=live?groups.slice(0,-1):groups;
  const unit=(width-(live?scroll.width:0))/Math.max(1,historical.length)/width*100;
  const seek=(event,delta=0)=>{
    const rect=event.currentTarget.getBoundingClientRect();
    onSeek(Math.max(0,Math.min(scroll.max,(event.clientX-rect.left)/rect.width*width-delta)));
  };
  return <div role="slider" tabIndex={0} aria-label="Minimap thời gian" aria-valuemin={0}
    aria-valuemax={Math.round(scroll.max)} aria-valuenow={Math.round(scroll.offset)} className="finance-minimap"
    onPointerDown={event=>{
      event.currentTarget.setPointerCapture(event.pointerId);
      const rect=event.currentTarget.getBoundingClientRect();
      const at=(event.clientX-rect.left)/rect.width*width;
      relative.current=at>=scroll.offset&&at<=scroll.offset+scroll.width?at-scroll.offset:scroll.width/2;
      seek(event,relative.current);
    }}
    onPointerMove={event=>{if(relative.current!=null)seek(event,relative.current);}}
    onLostPointerCapture={()=>{relative.current=null;}}
    onKeyDown={event=>{
      const next={Home:0,End:scroll.max,ArrowLeft:scroll.offset-56,ArrowRight:scroll.offset+56}[event.key];
      if(next!=null){event.preventDefault();onSeek(Math.max(0,Math.min(scroll.max,next)));}
    }}>
    <svg viewBox="0 0 100 32" preserveAspectRatio="none" aria-hidden="true">
      {historical.map(({day,values},i)=>{
        if(values?.revenue==null)return null;
        const height=Math.max(1,Math.abs(values.revenue)/peak*24);
        return <rect key={day.date} x={i*unit} y={29-height} width={unit*.72} height={height} rx=".3" fill="#22d3ee" opacity=".48"/>;
      })}
      {live&&<path d={curve(live.points.map(point=>[
        100-selection+(point.time-live.start)/(live.end-live.start)*selection,
        29-Math.abs(point.revenue)/peak*24,
      ]))} fill="none" stroke="#67e8f9" vectorEffect="non-scaling-stroke"/>}
    </svg>
    <span className="finance-minimap-window" style={{left:`${left}%`,width:`${selection}%`}} aria-hidden="true"/>
  </div>;
}

export default function LiveFinanceChart({days,live,source,monthlyLine}){
  const chart=useRef(null);
  const viewport=useRef(null);
  const follow=useRef(true);
  const drag=useRef(null);
  const [scroll,setScroll]=useState({offset:0,max:0,width:0});
  const [inspected,setInspected]=useState(null);
  const livePoints=live?.points[source]??[];
  const groups=days.map(day=>({day,values:day.hasData?financeBasis(day,source):null}));
  const {y,ticks}=axis(groups,livePoints);
  const lastDate=days.at(-1)?.date;
  const setPosition=(element,stick)=>{
    const max=Math.max(0,element.scrollWidth-element.clientWidth);
    if(stick)element.scrollLeft=max;
    const offset=element.scrollLeft,width=element.clientWidth;
    setScroll(previous=>previous.offset===offset&&previous.max===max&&previous.width===width?previous:{offset,max,width});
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
  const inspectedPeriod=chartPeriod(shownDay?.date,selectedPoint?.time??(!selected?livePoints.at(-1)?.time:null));
  const inspect=(date,time,event)=>{
    const bounds=chart.current.getBoundingClientRect();
    const target=event.currentTarget.getBoundingClientRect();
    const clientX=event.clientX||target.left+target.width/2;
    setInspected({date,time,x:clientX-bounds.left});
  };
  const goTo=offset=>{
    const element=viewport.current;
    follow.current=offset>=element.scrollWidth-element.clientWidth-2;
    element.scrollLeft=offset;
    setPosition(element,false);
  };
  return <div ref={chart} className="finance-chart relative min-w-0 space-y-3">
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
        onPointerLeave={event=>{if(event.pointerType==='mouse')setInspected(null);}}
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
                inspect={(point,event)=>inspect(day.date,point.time,event)}/>
            </div>
            <div className="flex justify-between gap-1 pt-2 text-[10px] text-slate-300">
              {monthlyLine?<><span>{day.dateLabel} · Ngày 01</span><span>Ngày 10</span><span>Ngày 20</span><span>Cuối tháng</span></>
                :<><span>{day.dateLabel} · 08:00</span><span>14:00</span><span>20:00</span><span>02:00</span></>}
            </div>
          </div>:<button type="button" key={day.date} aria-label={day.date} data-history-day={day.date}
            className="relative flex min-w-14 flex-1 flex-col justify-start focus-visible:outline focus-visible:outline-cyan-400"
            onClick={event=>inspect(day.date,null,event)} onFocus={event=>inspect(day.date,null,event)}
            onMouseEnter={event=>{if(!drag.current?.moved)inspect(day.date,null,event);}}>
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
    {scroll.max>0&&<Minimap groups={groups} live={live&&{...live,points:livePoints}} scroll={scroll}
      onSeek={value=>{setInspected(null);goTo(value);}}/>}
    {selected&&<div role="tooltip" className="finance-chart-tooltip" style={{'--tooltip-anchor':`${inspected.x}px`}}>
      <p className="font-semibold text-cyan-100">{inspectedPeriod}</p>
      <dl>{series.map(([key,label,color])=><div key={key}>
        <dt><i style={{background:tone(key,values?.[key],color)}}/>{label}</dt><dd>{currency(values?.[key])}</dd>
      </div>)}</dl>
      {shownDay.completedRevenue&&<p className="text-slate-400">Khai thác theo ngày chiếu {currency(shownDay.completedRevenue[source])}</p>}
    </div>}
    <p className="min-h-5 text-xs text-slate-300">
      Đang xem trên biểu đồ · {inspectedPeriod}
      {values?` · ${series.map(([key,label])=>label+' '+currency(values[key])).join(' · ')}`:null}
      {shownDay?.completedRevenue&&` · Khai thác ${currency(shownDay.completedRevenue[source])}`}
      {values?.profit==null&&<span className="text-[#FBBF24]"> · Chưa đủ dữ liệu lợi nhuận</span>}
    </p>
  </div>;
}
