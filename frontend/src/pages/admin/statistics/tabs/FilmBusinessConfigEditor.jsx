import { useState } from 'react';

const parameters = [
  ['ticketPrice','Giá vé bình quân',1], ['comboPrice','Giá combo bình quân',1],
  ['comboRate','Tỷ lệ mua combo (%)',100], ['comboCostRate','Giá vốn combo (%)',100],
  ['paymentRate','Phí thanh toán (%)',100], ['taxRate','Thuế mô hình (%)',100],
  ['forecastFill','Lấp đầy dự báo (%)',100],
];
export const roomCostLabels = [
  ['utilities','Điện nước và điều hòa'], ['staff','Nhân sự'], ['marketing','Marketing'],
  ['maintenance','Bảo trì'], ['depreciation','Khấu hao'], ['overhead','Chi phí chung'],
];
const emptyBreakdown = () => Object.fromEntries(roomCostLabels.map(([key])=>[key,0]));
const emptyModel = cinemaId => ({
  version:'',cinemaId,films:[],roomMonths:[],reserves:[],plannedSlots:[],
  capacityPlan:{seats:712800,operatingDays:180},
  assumptions:Object.fromEntries(parameters.map(([key])=>[key,0])),
});

export default function FilmBusinessConfigEditor({ config, catalog, onSave, onClose, panel, field }) {
  const [draft,setDraft]=useState(()=>structuredClone(config?.model || emptyModel(catalog.cinemas[0]?._id || '')));
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const months=[...new Set(draft.films.map(film=>film.month).filter(Boolean))].sort();
  const rooms=catalog.rooms.filter(room=>room.cinemaId===draft.cinemaId);
  const change=(key,value)=>setDraft(current=>({...current,[key]:value}));
  const update=(list,index,patch)=>setDraft(current=>({...current,[list]:current[list].map((row,i)=>i===index?{...row,...patch}:row)}));
  const add=(list,row)=>setDraft(current=>({...current,[list]:[...current[list],row]}));
  const remove=(list,index)=>setDraft(current=>({...current,[list]:current[list].filter((_,i)=>i!==index)}));
  const input=(label, value, onChange, props={})=><label className="grid min-w-0 gap-1 text-xs">
    {label}<input required className={field} value={value??''} onChange={event=>onChange(event.target.value)} {...props}/>
  </label>;
  const numeric=(label,value,onChange,props={})=>input(label,value,raw=>onChange(raw===''?'':Number(raw)),{type:'number',min:0,step:'any',...props});
  const select=(label,value,options,onChange)=><label className="grid min-w-0 gap-1 text-xs">
    {label}<select required className={field} value={value} onChange={event=>onChange(event.target.value)}>
      <option value="">Chọn</option>{options.map(([key,text])=><option key={key} value={key}>{text}</option>)}
    </select>
  </label>;
  const movieOptions=catalog.movies.map(movie=>[movie._id,movie.title]);
  const roomOptions=rooms.map(room=>[room._id,room.name]);
  const monthOptions=months.map(month=>[month,month]);
  const removeButton=(list,index)=><button type="button" className={field} onClick={()=>remove(list,index)}>Xóa dòng</button>;
  const append=(label,list,row)=><button type="button" className={field} onClick={()=>add(list,row)}>{label}</button>;
  const rowClass='grid gap-2 border-b border-slate-800 py-2 sm:grid-cols-4 sm:items-end';
  return <form className={panel+' space-y-4'} onSubmit={async event=>{
    event.preventDefault();setBusy(true);setError('');
    try {
      const next={...draft,roomMonths:draft.roomMonths.map(room=>room.breakdown
        ? {...room,budget:Object.values(room.breakdown).reduce((sum,value)=>sum+Number(value),0)} : room)};
      await onSave(next);
    }catch(err){
      setError(err.response?.data?.message || 'Không lưu được cấu hình.');
    }finally{setBusy(false);}
  }}>
    <fieldset disabled={busy} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        {input('Tên phiên bản',draft.version,value=>change('version',value),{maxLength:100})}
        {select('Rạp',draft.cinemaId,catalog.cinemas.map(cinema=>[cinema._id,cinema.name]),cinemaId=>
          setDraft(current=>({...current,cinemaId,operationStart:null,depreciationStart:null,preparationCosts:[],roomMonths:[],plannedSlots:[]})))}
        {input('Ngày bắt đầu vận hành đã xác nhận',draft.operationStart,value=>change('operationStart',value||null),{type:'date',required:false})}
        {input('Ngày bắt đầu khấu hao',draft.depreciationStart,value=>change('depreciationStart',value||null),{type:'date',required:false})}
        {numeric('Ghế kế hoạch toàn kỳ',draft.capacityPlan?.seats,seats=>
          change('capacityPlan',{operatingDays:draft.capacityPlan?.operatingDays??180,seats}),{min:1,step:1})}
        {numeric('Ngày vận hành giả định',draft.capacityPlan?.operatingDays,operatingDays=>
          change('capacityPlan',{seats:draft.capacityPlan?.seats??712800,operatingDays}),{min:1,max:366,step:1})}
      </div>
      <details><summary className="cursor-pointer font-semibold">Chi phí chuẩn bị dự toán</summary>
        <p className="mt-2 text-xs text-slate-400">Ghi theo ngày áp dụng. Nhập tại đây các khoản nằm ngoài ngân sách phòng và bản quyền.</p>
        {(draft.preparationCosts??[]).map((item,i)=><div className={rowClass} key={i}>
          {input('Khoản chi',item.title,title=>update('preparationCosts',i,{title}),{maxLength:150})}
          {input('Ngày áp dụng',item.date,date=>update('preparationCosts',i,{date}),{type:'date'})}
          {numeric('Số tiền (đ)',item.amount,amount=>update('preparationCosts',i,{amount}))}
          {removeButton('preparationCosts',i)}
        </div>)}
        <button type="button" className={field} onClick={()=>change('preparationCosts',
          [...(draft.preparationCosts??[]),{title:'',date:'',amount:0}])}>Thêm khoản chuẩn bị</button>
      </details>
      <details open><summary className="cursor-pointer font-semibold">Tham số dự báo</summary>
        <div className="mt-2 grid gap-3 sm:grid-cols-3">
          {parameters.map(([key,label,scale])=><div key={key}>
            {numeric(label,draft.assumptions[key]===''?'':Number((draft.assumptions[key]*scale).toPrecision(12)),
              value=>change('assumptions',{...draft.assumptions,[key]:value===''?'':value/scale}),{max:scale===100?100:undefined})}
          </div>)}
        </div>
      </details>
      <details><summary className="cursor-pointer font-semibold">Bản quyền phim</summary>
        {draft.films.map((film,i)=><div className={rowClass} key={i}>
          {select('Phim',film.movieId,movieOptions,movieId=>update('films',i,{movieId}))}
          {input('Tháng khai thác',film.month,month=>update('films',i,{month}),{type:'month'})}
          {numeric('Bản quyền (đ)',film.license,license=>update('films',i,{license}))}
          {removeButton('films',i)}
        </div>)}
        {append('Thêm phim','films',{movieId:'',month:'',license:0})}
      </details>
      <details><summary className="cursor-pointer font-semibold">Vận hành và khấu hao theo phòng</summary>
        {draft.roomMonths.map((room,i)=><div className={rowClass} key={i}>
          {select('Tháng',room.month,monthOptions,month=>update('roomMonths',i,{month}))}
          {select('Phòng',room.roomId,roomOptions,roomId=>update('roomMonths',i,{roomId}))}
          {numeric('Phút chuẩn',room.standardMinutes,standardMinutes=>update('roomMonths',i,{standardMinutes}),{min:1,step:1})}
          {room.breakdown?roomCostLabels.map(([key,label])=><div key={key}>
            {numeric(label+' (đ)',room.breakdown[key],value=>update('roomMonths',i,{breakdown:{...room.breakdown,[key]:value}}))}
          </div>):numeric('Ngân sách phòng (đ)',room.budget,budget=>update('roomMonths',i,{budget}))}
          {removeButton('roomMonths',i)}
        </div>)}
        {append('Thêm ngân sách phòng','roomMonths',{month:months[0]||'',roomId:'',standardMinutes:0,breakdown:emptyBreakdown()})}
      </details>
      <details><summary className="cursor-pointer font-semibold">Dự phòng</summary>
        {draft.reserves.map((reserve,i)=><div className={rowClass} key={i}>
          {select('Tháng',reserve.month,monthOptions,month=>update('reserves',i,{month}))}
          {numeric('Dự phòng (đ)',reserve.amount,amount=>update('reserves',i,{amount}))}
          {removeButton('reserves',i)}
        </div>)}
        {append('Thêm dự phòng','reserves',{month:months[0]||'',amount:0})}
      </details>
      <details><summary className="cursor-pointer font-semibold">Suất bổ sung đã phân bổ</summary>
        {draft.plannedSlots.map((slot,i)=><div className={rowClass} key={i}>
          {select('Tháng',slot.month,monthOptions,month=>update('plannedSlots',i,{month,movieId:''}))}
          {select('Phim',slot.movieId,movieOptions.filter(([id])=>draft.films.some(film=>film.movieId===id&&film.month===slot.month)),movieId=>update('plannedSlots',i,{movieId}))}
          {select('Phòng',slot.roomId,roomOptions,roomId=>update('plannedSlots',i,{roomId}))}
          {numeric('Số suất',slot.count,count=>update('plannedSlots',i,{count}),{step:1})}
          {numeric('Phút chiếu và vệ sinh mỗi suất',slot.minutes,minutes=>update('plannedSlots',i,{minutes}),{step:1,min:1})}
          {removeButton('plannedSlots',i)}
        </div>)}
        {append('Thêm suất kế hoạch','plannedSlots',{month:months[0]||'',movieId:'',roomId:'',count:0,minutes:0})}
      </details>
    </fieldset>
    {error&&<p role="alert" className="text-rose-300">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <button type="submit" className={field} disabled={busy}>{busy?'Đang lưu…':'Lưu phiên bản mới'}</button>
      <button type="button" className={field} onClick={onClose} disabled={busy}>Đóng chỉnh sửa</button>
    </div>
  </form>;
}
