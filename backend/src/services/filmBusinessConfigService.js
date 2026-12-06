import FilmBusinessRevision from '../models/FilmBusinessRevision.js';
import Cinema from '../models/Cinema.js';
import Movie from '../models/Movie.js';
import Room from '../models/Room.js';
import { validateFilmBusinessModel } from './filmBusinessService.js';

export function getFilmBusinessRevision(revision) {
  return revision == null
    ? FilmBusinessRevision.findOne().sort({ _id: -1 }).lean()
    : FilmBusinessRevision.findById(revision).lean();
}

export async function getFilmBusinessCatalog() {
  const [cinemas, movies, rooms] = await Promise.all([
    Cinema.find().select('name').sort('name').lean(),
    Movie.find().select('title duration').sort('title').lean(),
    Room.find().select('name cinemaId').sort('name').lean(),
  ]);
  return { cinemas, movies, rooms };
}

const conflict = () => Object.assign(new Error('Đã có phiên bản mới. Tải lại cấu hình trước khi lưu.'), { status: 409 });

export async function saveFilmBusinessRevision({ expectedRevision, model }, adminId) {
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
    throw Object.assign(new Error('Phiên bản cấu hình không hợp lệ.'), { status: 400 });
  }
  const validated = validateFilmBusinessModel(model);
  const roomIds = [...new Set(validated.roomMonths.map(room => room.roomId))];
  const [latest, movieCount, roomCount] = await Promise.all([
    getFilmBusinessRevision(),
    Movie.countDocuments({ _id: { $in: validated.films.map(film => film.movieId) } }),
    Room.countDocuments({ _id: { $in: roomIds }, cinemaId: validated.cinemaId }),
  ]);
  if ((latest?._id ?? 0) !== expectedRevision) throw conflict();
  if (movieCount !== validated.films.length || roomCount !== roomIds.length) {
    throw Object.assign(new Error('Có phim hoặc phòng không còn tồn tại trong rạp đã chọn.'), { status: 400 });
  }
  try {
    // The numeric _id makes concurrent writes to the same next version mutually exclusive.
    return (await FilmBusinessRevision.create({
      _id: expectedRevision + 1, model: validated, updatedBy: adminId, createdAt: new Date(),
    })).toObject();
  } catch (error) {
    if (error.code === 11000) throw conflict();
    throw error;
  }
}
