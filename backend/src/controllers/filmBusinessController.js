import { getFilmBusinessReport, getFilmBusinessYearReport } from '../services/filmBusinessService.js';
import { getFilmBusinessCatalog, getFilmBusinessRevision, getYearFinanceConfiguration, saveFilmBusinessRevision } from '../services/filmBusinessConfigService.js';
import Movie from '../models/Movie.js';
import Showtime from '../models/Showtime.js';
import MovieLicense from '../models/MovieLicense.js';
import { businessDate } from '../services/bookingPolicy.js';
import ExcelJS from 'exceljs';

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

async function systemFinanceReport(filters){
  const year=Number(filters.year);
  if(!Number.isInteger(year)||year<1||year>9999)throw Object.assign(new Error('Năm báo cáo không hợp lệ.'),{status:400});
  const source=process.env.PAYMENT_MODE?.trim().toLowerCase()==='simulated'?'SIMULATED':'VERIFIED';
  return {...await getFilmBusinessYearReport({year,...await getYearFinanceConfiguration(year),filters,
    respectPeriod:filters.scope==='period'}),source};
}
export const readFilmBusinessYear = respond(req=>systemFinanceReport(req.query));

export async function exportFilmBusiness(req,res){
  try{
    const report=await systemFinanceReport({...req.query,scope:'period'});
    const simulated=report.source==='SIMULATED';
    const metrics=item=>simulated?item?.model?.SIMULATED:item?.actual;
    const book=new ExcelJS.Workbook();
    const summary=book.addWorksheet('Tổng hợp');
    const range=report.period;
    const values=metrics(report.summary);
    summary.addRows([
      ['Nguồn',report.source,simulated?'Chi phí dự toán':'Chi phí thực tế'],
      ['Kỳ báo cáo',range?.start??report.year,range?.end],
      ['Doanh thu đã chiếu lũy kế',values?.revenue],['Chi phí lũy kế',values?.cost],
      ['Chi phí cố định lũy kế đã xác định',values?.fixed],['Chi phí chung chưa phân bổ',values?.common],
      ['Lợi nhuận lũy kế',values?.profit],['Tỷ suất lợi nhuận',values?.margin],
      ['Ngày đối soát (Việt Nam)',report.asOf],['Mục tiêu thu hồi chi phí cố định cả kỳ',values?.target],
    ]);
    summary.getColumn(2).numFmt='#,##0.00;[Red](#,##0.00)';
    summary.getCell('B8').numFmt='0.00%';
    const films=book.addWorksheet('Từng phim');
    films.addRow(['Kỳ','Movie ID','Phim','Vé gộp','Combo gộp','Đã chiếu thuần','Bán trước thuần',
      'Bản quyền lũy kế','Vận hành phân bổ lũy kế','Khấu hao phân bổ lũy kế','Chi phí lũy kế','Lợi nhuận lũy kế','Tỷ suất',
      'Vé hòa vốn dự toán','Mục tiêu thu hồi cả kỳ']);
    for(const row of report.rows){
      const revenue=row.revenue[report.source], result=simulated?row.operatingResult.SIMULATED:row.actual;
      films.addRow([row.month,row.movieId,row.title,revenue.completedMissingSplit?null:revenue.completedTicketRevenue,
        revenue.completedMissingSplit?null:revenue.completedComboRevenue,revenue.completed,revenue.advance,
        simulated?row.license:row.actual.license,simulated?row.operatingCost:null,simulated?row.depreciation:null,
        simulated?result.totalCost:result.cost,result.profit,result.margin,simulated?row.model.breakEven:null,simulated?row.targetFixed:null]);
    }
    films.getColumn(13).numFmt='0.00%';
    const months=book.addWorksheet('Theo tháng trong kỳ');
    months.addRow(['Tháng','Doanh thu lũy kế','Chi phí lũy kế','Lợi nhuận lũy kế','Chi phí chung chưa phân bổ','Mục tiêu thu hồi cả kỳ']);
    for(const month of report.monthly){
      const item=month.hasData&&month.status!=='FUTURE'?metrics(month):null;
      months.addRow([month.month,item?.revenue,item?.cost,item?.profit,item?.common,metrics(month)?.target]);
    }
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
  return [...months].sort().map(month=>({month,amount:edits.get(month)??model.get(month)??null,source:edits.has(month)?'MOVIE':model.has(month)?'MODEL':null}));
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
