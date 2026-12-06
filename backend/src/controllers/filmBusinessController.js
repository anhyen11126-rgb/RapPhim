import { getFilmBusinessReport } from '../services/filmBusinessService.js';

export async function previewFilmBusiness(req,res){
  try {
    res.json({data:await getFilmBusinessReport(req.body)});
  } catch(error) {
    if(error.status===400 || error.name==='StatisticsPeriodValidationError')return res.status(400).json({message:error.message});
    console.error('Film business preview:',error.name);
    return res.status(500).json({message:'Không tải được báo cáo hiệu quả kinh doanh phim.'});
  }
}
