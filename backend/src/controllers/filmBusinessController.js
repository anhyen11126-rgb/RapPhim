import { getFilmBusinessReport, getFilmBusinessYearReport } from '../services/filmBusinessService.js';
import { getFilmBusinessCatalog, getFilmBusinessRevision, getYearFinanceConfiguration, saveFilmBusinessRevision } from '../services/filmBusinessConfigService.js';
import Movie from '../models/Movie.js';
import Showtime from '../models/Showtime.js';
import MovieLicense from '../models/MovieLicense.js';
import { businessDate } from '../services/bookingPolicy.js';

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

export const readFilmBusinessYear = respond(async req=>{
  const year=Number(req.query.year);
  if(!Number.isInteger(year)||year<1||year>9999)throw Object.assign(new Error('Năm báo cáo không hợp lệ.'),{status:400});
  return getFilmBusinessYearReport({year,...await getYearFinanceConfiguration(year),filters:req.query});
});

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
