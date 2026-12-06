import { getFilmBusinessReport } from '../services/filmBusinessService.js';
import { getFilmBusinessCatalog, getFilmBusinessRevision, saveFilmBusinessRevision } from '../services/filmBusinessConfigService.js';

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

export const previewFilmBusiness = respond(async req => {
  const revision = req.body?.revision;
  if (!Number.isSafeInteger(revision) || revision < 1) {
    throw Object.assign(new Error('Chọn phiên bản cấu hình hợp lệ.'), { status: 400 });
  }
  const saved = await getFilmBusinessRevision(revision);
  if (!saved) throw Object.assign(new Error('Không tìm thấy phiên bản cấu hình.'), { status: 404 });
  return getFilmBusinessReport({ model: saved.model, filters: req.body.filters });
});
