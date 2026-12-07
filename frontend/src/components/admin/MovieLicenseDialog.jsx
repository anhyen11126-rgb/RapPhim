import { useEffect, useRef, useState } from 'react';
import api from '../../services/api';

export default function MovieLicenseDialog({movie,onClose}) {
  const dialog=useRef(null);
  const endpoint='/admin/movies/'+(movie.id??movie._id)+'/licenses';
  const [records,setRecords]=useState(null);
  const [month,setMonth]=useState('');
  const [amount,setAmount]=useState('');
  const [status,setStatus]=useState('');
  const [busy,setBusy]=useState(false);
  useEffect(()=>{
    dialog.current.showModal();
    const controller=new AbortController();
    api.get(endpoint,{signal:controller.signal}).then(({data})=>{
      if(controller.signal.aborted)return;
      setRecords(data.data);
      const initial=data.data.at(-1);
      setMonth(initial?.month??'');setAmount(initial?.amount??'');
    }).catch(err=>{if(!controller.signal.aborted)setStatus(err.response?.data?.message||'Không tải được thông tin bản quyền.');});
    return ()=>controller.abort();
  },[endpoint]);
  const selected=records?.find(record=>record.month===month);
  return <dialog ref={dialog} onCancel={onClose} aria-label="Bản quyền phim"
    className="m-auto w-[min(28rem,calc(100%-2rem))] rounded-2xl border border-slate-700 bg-slate-900 p-5 text-slate-100 backdrop:bg-black/70">
    <form className="space-y-4" onSubmit={async event=>{
      event.preventDefault();setBusy(true);setStatus('');
      try{
        const {data}=await api.put(endpoint,{month,amount:Number(amount)});
        setRecords(current=>current.map(record=>record.month===month?data.data:record));
        setStatus('Đã lưu bản quyền dự toán.');
      }catch(err){setStatus(err.response?.data?.message||'Không lưu được phí bản quyền.');}
      finally{setBusy(false);}
    }}>
      <h2 className="text-lg font-bold">Bản quyền · {movie.title}</h2>
      {records?.length>0&&<>
        <label className="grid gap-1 text-sm">Kỳ khai thác
          <select className="rounded bg-slate-800 p-2" value={month} onChange={event=>{
            const record=records.find(item=>item.month===event.target.value);
            setMonth(record.month);setAmount(record.amount??'');setStatus('');
          }}>
            {records.map(record=><option key={record.month}>{record.month}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm">Phí bản quyền dự toán (đ)
          <input type="number" required min="0" max="1000000000000" step="1" className="rounded bg-slate-800 p-2"
            value={amount} onChange={event=>setAmount(event.target.value)}/>
        </label>
        {selected?.source==='MODEL'&&<p className="text-xs text-slate-400">Đang dùng phí từ cấu hình tài chính. Khi lưu, báo cáo lấy mức phí mới cho kỳ này.</p>}
        <p className="text-xs text-slate-400">Chứng từ thực tế được quản lý trong Doanh thu &amp; Chi phí.</p>
      </>}
      {records?.length===0&&<p className="text-sm">Phim chưa có kỳ khai thác.</p>}
      {status&&<p role="status" className="text-sm">{status}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={onClose} className="rounded bg-slate-700 px-3 py-2" disabled={busy}>Đóng</button>
        {records?.length>0&&<button type="submit" className="cinema-action rounded px-3 py-2" disabled={busy}>Lưu bản quyền</button>}
      </div>
    </form>
  </dialog>;
}
