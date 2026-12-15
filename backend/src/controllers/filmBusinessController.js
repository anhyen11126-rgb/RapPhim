import { getFinanceReportPeriod, getFilmBusinessReport, getFilmBusinessYearReport } from '../services/filmBusinessService.js';
import { getFilmBusinessCatalog, getFilmBusinessRevision, getYearFinanceConfiguration, saveFilmBusinessRevision } from '../services/filmBusinessConfigService.js';
import Movie from '../models/Movie.js';
import Showtime from '../models/Showtime.js';
import MovieLicense from '../models/MovieLicense.js';
import { businessDate } from '../services/bookingPolicy.js';
import ExcelJS from 'exceljs';
import { cashSource, configureCash, postCash, readCash } from '../services/cinemaCashService.js';

const publicRevision = revision => revision && { revision: revision._id, model: revision.model, createdAt: revision.createdAt };
const respond = action => async (req, res) => {
  try {
    res.json({ data: await action(req) });
  } catch(error) {
    if ([400, 404, 409].includes(error.status)) return res.status(error.status).json({ message: error.message });
    if (error.name === 'StatisticsPeriodValidationError') return res.status(400).json({ message: error.message });
    console.error('Film business preview:',error.name);
    return res.status(500).json({message:'Không tải được báo cáo hiệu quả kinh doanh phim.'});
  }
};

export const readFilmBusinessConfig = respond(async () => {
  const [revision, catalog] = await Promise.all([getFilmBusinessRevision(), getFilmBusinessCatalog()]);
  return { config: publicRevision(revision), catalog };
});

export const writeFilmBusinessConfig = respond(async req =>
  publicRevision(await saveFilmBusinessRevision(req.body ?? {}, req.admin.id)));

const cashWrite = action => respond(req=>{
  const source=cashSource();
  if(req.body?.source!==source)throw Object.assign(new Error('Nguồn tiền đã thay đổi. Hãy tải lại báo cáo.'),{status:409});
  return action(req.body,req.admin.id,source);
});
export const writeCinemaCashConfig = cashWrite(configureCash);
export const writeCinemaCashEntry = cashWrite(postCash);

async function systemFinanceReport(filters){
  const year=Number(filters.year);
  if(!Number.isInteger(year)||year<1||year>9999)throw Object.assign(new Error('Năm báo cáo không hợp lệ.'),{status:400});
  filters={...filters,revenueBasis:'sales'};
  const source=cashSource();
  const configured=await getYearFinanceConfiguration(year);
  const timeline=filters.timeline==='true';
  const shareMonth=(!timeline||filters.includeCash==='true')&&filters.scope==='period'&&filters.timeRange==='custom'
    &&filters.customStart===filters.customEnd;
  const requestReads={catalogues:new Map(),financeFacts:new Map(),shareMonth,now:new Date()};
  const includeCash=filters.includeCash==='true';
  const readPeriodCash=includeCash&&configured.model
    ? readCash(getFinanceReportPeriod(year,filters,configured.model.officialStart),source,businessDate(requestReads.now),configured.model.officialStart)
    : null;
  const [report,periodCash]=await Promise.all([
    getFilmBusinessYearReport({year,...configured,requestReads,filters:{...filters,timeline},respectPeriod:filters.scope==='period'}),
    readPeriodCash,
  ]);
  const isDay=shareMonth&&report.period?.start;
  const month=report.period?.start?.slice(0,7);
  const [monthToDate,monthTarget,cash]=await Promise.all([
    isDay?getFilmBusinessYearReport({year,...configured,requestReads,filters:{...filters,timeRange:'custom',
      customStart:month+'-01',customEnd:report.period.start,timeline:false},respectPeriod:true}):null,
    isDay&&source==='SIMULATED'?getFilmBusinessYearReport({year,...configured,requestReads,filters:{...filters,
      timeRange:'by_month',month:Number(month.slice(5)),timeline:false},respectPeriod:true}):null,
    includeCash?(periodCash??readCash(report.period,source,report.asOf,report.officialStart)):undefined,
  ]);
  const target=monthTarget?.monthly.find(item=>item.month===month)?.recovery;
  const elapsed=monthToDate?.summary.model.SIMULATED;
  const contribution=elapsed?.variable==null?null:elapsed.revenue-elapsed.variable;
  const fixed=target?target.threshold-target.estimatedVariable:null;
  const recovery=isDay&&target?{...target,
    remainingRevenue:contribution==null?null:Math.max(0,fixed-contribution)/target.contributionRate,
    progress:contribution==null||fixed<=0?null:Math.max(0,contribution/fixed),
    projectedRevenue:report.period.start===report.asOf?target.projectedRevenue:null,
  }:filters.timeRange==='by_month'?report.monthly.find(item=>item.hasData)?.recovery:null;
  return {...report,source,monthToDate:monthToDate?.summary??null,recovery,cash};
}
export const readFilmBusinessYear = respond(req=>systemFinanceReport(req.query));

export async function exportFilmBusiness(req,res){
  try{
    const report=await systemFinanceReport({...req.query,scope:'period',includeCash:'true',timeline:'true'});
    const simulated=report.source==='SIMULATED';
    const metrics=item=>simulated?item?.model?.SIMULATED:item?.actual;
    const book=new ExcelJS.Workbook();
    const summary=book.addWorksheet('Tổng hợp');
    const range=report.period;
    const values=metrics(report.summary);
    summary.addRows([
      ['Nguồn',report.source,simulated?'Chi phí dự toán':'Chi phí thực tế'],
      ['Kỳ báo cáo',range?.start??report.year,range?.end],
      ['Doanh thu bán thuần theo ngày mua',values?.revenue],['Chi phí lũy kế',values?.cost],
      ['Chi phí cố định lũy kế đã xác định',values?.fixed],['Chi phí chung chưa phân bổ',values?.common],
      ['Lợi nhuận tạm tính trước khấu hao',values?.profit],['Tỷ suất lợi nhuận',values?.margin],
      ['Ngày đối soát (Việt Nam)',report.asOf],['Mục tiêu thu hồi chi phí cố định cả kỳ',values?.target],
      ['Doanh thu hòa vốn cuối kỳ',simulated?report.recovery?.threshold:null],
      ['Chi phí biến đổi dự kiến tại hòa vốn',simulated?report.recovery?.estimatedVariable:null],
      ['Doanh thu cần thêm để hòa vốn',simulated?report.recovery?.remainingRevenue:null],
      ['Doanh thu dự kiến các suất còn lại',simulated?report.recovery?.projectedRevenue:null],
      ['Tiến độ thu hồi chi phí',simulated?report.recovery?.progress:null],
    ]);
    if(report.monthToDate){
      const elapsed=metrics(report.monthToDate);
      summary.addRows([['Doanh thu lũy kế tháng',elapsed.revenue],['Chi phí lũy kế tháng',elapsed.cost],
        ['Lợi nhuận khai thác trước khấu hao tháng',elapsed.profit]]);
    }
    summary.getColumn(2).numFmt='#,##0.00;[Red](#,##0.00)';
    summary.getCell('B8').numFmt='0.00%';
    summary.getCell('B15').numFmt='0.00%';
    summary.addRows([
      ['Ngày bắt đầu vận hành',report.operationStart??'Chưa xác nhận'],
      ['Ngày bắt đầu báo cáo và sổ tiền chính thức',report.officialStart??'Chưa cấu hình'],
      ['Ngày bắt đầu khấu hao',report.depreciationStart??'Chưa cấu hình'],
      ['Chi phí chuẩn bị',values?.preparation],
      ['Doanh thu khai thác theo ngày chiếu',report.completedRevenue?.[report.source]],
      ['Vé bán theo ngày mua',report.soldTickets?.[report.source]],
      ['Chi phí biến đổi tạm tính',values?.variable],
      ['Tổng chi phí quy về phim',values?.filmCost],
      ['Tổng lợi nhuận quy về phim',values?.filmProfit],
    ]);
    const ranking=book.addWorksheet('Đóng góp doanh thu');
    ranking.addRow(['Movie ID','Phim','Doanh thu bán thuần theo ngày mua','Đóng góp doanh thu (%)','Lợi nhuận tạm tính trước khấu hao']);
    for(const movie of report.revenueRanking?.[report.source]??[]){
      ranking.addRow([movie.id,movie.title,movie.revenue,movie.share,movie.profit]);
    }
    ranking.getColumn(4).numFmt='0.00%';
    const films=book.addWorksheet('Từng phim');
    films.addRow(['Kỳ','Movie ID','Phim','Vé gộp','Combo gộp','Đã chiếu thuần','Bán trước thuần',
      'Bản quyền lũy kế','Vận hành phân bổ lũy kế','Khấu hao tham chiếu (ngoài chi phí khai thác)','Chi phí lũy kế','Lợi nhuận khai thác trước khấu hao','Tỷ suất',
      'Vé hòa vốn dự toán','Mục tiêu thu hồi chi phí cố định','Doanh thu hòa vốn','Chi phí biến đổi tại hòa vốn','Bản quyền dự toán trong kỳ',
      'Doanh thu bán thuần theo ngày mua','Vé bán theo ngày mua','Chi phí biến đổi tạm tính']);
    for(const row of report.rows){
      const revenue=row.revenue[report.source], result=simulated?row.operatingResult.SIMULATED:row.actual;
      const sales=row.sales[report.source];
      films.addRow([row.month,row.movieId,row.title,sales.missingSplit?null:sales.ticketGross,
        sales.missingSplit?null:sales.comboGross,revenue.completed,revenue.advance,
        simulated?row.license:row.actual.license,simulated?row.operatingCost:null,simulated?row.depreciation:null,
        simulated?result.totalCost:result.cost,result.profit,result.margin,simulated?row.model?.breakEven:null,simulated?row.targetFixed:null,
        simulated?row.recovery?.threshold:null,simulated?row.recovery?.estimatedVariable:null,simulated?row.targetLicense:null,
        sales.net,sales.tickets,simulated?result.variable:null]);
    }
    films.getColumn(13).numFmt='0.00%';
    const months=book.addWorksheet('Theo tháng trong kỳ');
    months.addRow(['Tháng','Doanh thu bán thuần','Chi phí lũy kế','Lợi nhuận tạm tính trước khấu hao','Chi phí chung chưa phân bổ',
      'Mục tiêu thu hồi chi phí cố định','Doanh thu hòa vốn','Chi phí biến đổi tại hòa vốn','Doanh thu khai thác theo ngày chiếu',
      'Tổng chi phí quy về phim','Tổng lợi nhuận quy về phim']);
    for(const month of report.monthly){
      if(range&&(month.month<range.start.slice(0,7)||month.month>range.end.slice(0,7)))continue;
      const item=month.hasData&&month.status!=='FUTURE'?metrics(month):null;
      months.addRow([month.month,item?.revenue,item?.cost,item?.profit,item?.common,metrics(month)?.target,
        simulated?month.recovery?.threshold:null,simulated?month.recovery?.estimatedVariable:null,month.completedRevenue?.[report.source],
        item?.filmCost,item?.filmProfit]);
    }
    if(report.daily?.length){
      const daily=book.addWorksheet('Theo ngày');
      daily.addRow(['Ngày','Doanh thu bán thuần','Chi phí','Lợi nhuận tạm tính trước khấu hao','Bán trước theo ngày chiếu','Trạng thái','Doanh thu khai thác']);
      for(const day of report.daily){
        const item=day.hasData&&day.status!=='FUTURE'?metrics(day):null;
        daily.addRow([day.date,item?.revenue,item?.cost,item?.profit,day.advance?.[report.source],
          day.date===report.live?.date?'Đang hoạt động':day.date>report.timelineThrough?'Chưa vào chu kỳ':'Đã qua ngày',
          day.completedRevenue?.[report.source]]);
      }
    }
    const trace=report.yearLive??report.live;
    if(trace){
      const live=book.addWorksheet(report.yearLive?'Trong tháng hiện tại':'Trong ngày hoạt động');
      const time=new Intl.DateTimeFormat('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',dateStyle:'short',timeStyle:'short'});
      live.addRow(['Giờ Việt Nam','Doanh thu bán thuần','Chi phí','Lợi nhuận tạm tính trước khấu hao']);
      live.addRows(trace.points[report.source].map(point=>[time.format(point.time),point.revenue,point.cost,point.profit]));
    }
    if(report.hourly&&!report.live){
      const hours=book.addWorksheet('Theo giờ');
      hours.addRow(['Giờ Việt Nam','Doanh thu bán thuần','Chi phí','Lợi nhuận tạm tính trước khấu hao']);
      hours.addRows(report.hourly.map(row=>{
        const values=row.hasData?metrics(row):null;
        return [row.dateLabel,values?.revenue,values?.cost,values?.profit];
      }));
    }
    const cash=book.addWorksheet('Nguồn tiền toàn rạp');
    const totals=report.cash.totals;
    cash.addRows([
      ['Nguồn tiền toàn rạp',simulated?'Mô phỏng':'Thực tế'],
      ['Kỳ báo cáo',range?.start,range?.end],
      ['Phạm vi','Toàn rạp, theo sổ tiền đã xác nhận'],
      ['Số dư đầu kỳ',totals?.opening],['Tiền thu',totals?.received??report.cash.ticketActivity?.received],
      ['Tiền hoàn',totals?.refunds??report.cash.ticketActivity?.refunds],
      ['Tổng phải chi',totals?.due],['Đã chi',totals?.paid],['Còn phải chi',totals?.remaining],
      ['Tiền hiện có',totals?.operating],['Thiếu cần bù',totals?.shortfall],
      ['Quỹ đầu kỳ',totals?.reserveOpening],['Bổ sung quỹ',totals?.added],['Sử dụng quỹ',totals?.used],
      ['Quỹ còn lại',totals?.reserve],['Ngân sách dự phòng tháng',report.cash.account?.monthlyBudget],
      [],['Kỳ','Đầu kỳ','Tiền thu','Tiền hoàn','Đã chi','Cuối kỳ','Quỹ còn lại'],
    ]);
    cash.addRows(report.cash.series.map(row=>[row.key,row.opening,row.received,row.refunds,row.paid,row.closing,row.reserve]));
    const journal=book.addWorksheet('Sổ tiền toàn rạp');
    journal.addRow(['Ngày','Loại','Số tiền','Mã giao dịch','Khoản phải chi liên quan','Diễn giải','Nguồn']);
    const entryLabels={RECEIPT:'Thu tiền',REFUND:'Hoàn tiền',PAYABLE:'Ghi nhận phải chi',PAYMENT:'Thanh toán',
      RESERVE_IN:'Bổ sung quỹ',RESERVE_OUT:'Sử dụng quỹ'};
    journal.addRows(report.cash.entries.map(row=>[row.date,entryLabels[row.kind],row.amount,row.requestId,row.reference,row.note,
      row.origin==='TICKET'?'Thanh toán / hoàn vé':'Sổ tiền Admin']));
    if(report.cash.legacyTicketEntries)journal.addRow(['Sổ cũ có phiếu thu/hoàn chưa đối chiếu. Thu/hoàn vé tự động chưa cộng vào số dư.',
      null,report.cash.ticketActivity.received,null,null,'Hoàn vé: '+report.cash.ticketActivity.refunds]);
    for(const sheet of book.worksheets){
      sheet.getRow(1).font={bold:true};
      sheet.columns.forEach(column=>{column.width=24;});
    }
    res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.attachment('Bao_Cao_Tai_Chinh.xlsx');
    res.send(Buffer.from(await book.xlsx.writeBuffer()));
  }catch(error){
    const code=error.status===400||error.name==='StatisticsPeriodValidationError'?400:500;
    res.status(code).json({message:code===400?error.message:'Không xuất được báo cáo tài chính.'});
  }
}

const validId=id=>typeof id==='string'&&/^[a-f\d]{24}$/i.test(id);
const validMonth=month=>typeof month==='string'&&/^\d{4}-(0[1-9]|1[0-2])$/.test(month);
async function licenseMovie(id){
  if(!validId(id))throw Object.assign(new Error('Mã phim không hợp lệ.'),{status:400});
  const movie=await Movie.findById(id).select('releaseMonths releaseDate').lean();
  if(!movie)throw Object.assign(new Error('Không tìm thấy phim.'),{status:404});
  return movie;
}

export const readMovieLicenses = respond(async req=>{
  const movie=await licenseMovie(req.params.id);
  const [fees,slots,latest]=await Promise.all([
    MovieLicense.find({movieId:movie._id}).select('month amount').lean(),
    Showtime.distinct('startTime',{movieId:movie._id}),
    getFilmBusinessRevision(),
  ]);
  const model=new Map((latest?.model?.films??[]).filter(film=>film.movieId===req.params.id).map(film=>[film.month,film.license]));
  const edits=new Map(fees.map(fee=>[fee.month,fee.amount]));
  const months=new Set([...(movie.releaseMonths??(movie.releaseDate?[businessDate(movie.releaseDate).slice(0,7)]:[])),
    ...slots.map(at=>businessDate(at).slice(0,7)),...model.keys(),...edits.keys()]);
  return [...months].filter(month=>!latest?.model.officialStart||month>=latest.model.officialStart.slice(0,7)).sort()
    .map(month=>({month,amount:edits.get(month)??model.get(month)??null,source:edits.has(month)?'MOVIE':model.has(month)?'MODEL':null}));
});

export const writeMovieLicense = respond(async req=>{
  const movie=await licenseMovie(req.params.id);
  const {month,amount}=req.body??{};
  if(!validMonth(month)||!Number.isSafeInteger(amount)||amount<0||amount>1e12){
    throw Object.assign(new Error('Kỳ khai thác hoặc phí bản quyền không hợp lệ.'),{status:400});
  }
  const start=new Date(month+'-01T00:00:00+07:00'), end=new Date(+start+7*3600000);
  end.setUTCMonth(end.getUTCMonth()+1);
  const [scheduled,latest]=await Promise.all([
    Showtime.exists({movieId:movie._id,startTime:{$gte:start,$lt:new Date(+end-7*3600000)}}),getFilmBusinessRevision(),
  ]);
  if(!movie.releaseMonths?.includes(month)&&(!movie.releaseDate||businessDate(movie.releaseDate).slice(0,7)!==month)
    &&!scheduled&&!latest?.model?.films.some(film=>film.movieId===req.params.id&&film.month===month)){
    throw Object.assign(new Error('Phim chưa có đợt khai thác trong tháng này.'),{status:400});
  }
  const fee=await MovieLicense.findOneAndUpdate({_id:req.params.id.toLowerCase()+'/'+month},
    {$set:{movieId:movie._id,month,amount,updatedBy:req.admin.id}},{upsert:true,returnDocument:'after',runValidators:true}).lean();
  return {month:fee.month,amount:fee.amount,source:'MOVIE'};
});

export const previewFilmBusiness = respond(async req => {
  const revision = req.body?.revision;
  if (!Number.isSafeInteger(revision) || revision < 1) {
    throw Object.assign(new Error('Chọn phiên bản cấu hình hợp lệ.'), { status: 400 });
  }
  const saved = await getFilmBusinessRevision(revision);
  if (!saved) throw Object.assign(new Error('Không tìm thấy phiên bản cấu hình.'), { status: 404 });
  return getFilmBusinessReport({ model: saved.model, filters: req.body.filters });
});
