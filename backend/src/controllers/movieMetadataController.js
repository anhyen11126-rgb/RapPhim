const root = 'https://api.themoviedb.org/3/';
const image = (path, size) => /^\/[\w.-]+$/.test(path || '') ? `https://image.tmdb.org/t/p/${size}${path}` : '';

async function request(path, params) {
  const token = process.env.TMDB_READ_TOKEN?.trim();
  if (!token) throw Object.assign(new Error(), { status: 503 });
  const url = new URL(path, root);
  url.search = new URLSearchParams(params);
  const result = await fetch(url, { headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(6000) });
  if (!result.ok) throw Object.assign(new Error(), { status: [404, 429].includes(result.status) ? result.status : 502 });
  return result.json();
}

function failure(res, error) {
  const messages = {
    503: 'Backend chưa cấu hình TMDB_READ_TOKEN. Bạn có thể nhập phim thủ công.',
    404: 'Không tìm thấy phim trên TMDB.',
    429: 'TMDB đang giới hạn truy cập. Hãy thử lại sau hoặc nhập thủ công.',
  };
  return res.status(error.status || 502).json({ message: messages[error.status] || 'Không tải được dữ liệu TMDB. Có thể nhập thủ công.' });
}

export async function searchMovieMetadata(req, res) {
  const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (query.length < 2 || query.length > 100) return res.sendStatus(400);
  try {
    const payload = await request('search/movie', { query, language: 'vi-VN', include_adult: 'false' });
    return res.json((payload.results || []).slice(0, 12).map(movie => ({
      id: movie.id, title: movie.title || movie.original_title, year: movie.release_date?.slice(0, 4),
    })));
  } catch (error) {
    return failure(res, error);
  }
}

export async function getMovieMetadata(req, res) {
  const id = req.params.sourceId;
  if (!/^\d{1,12}$/.test(id)) return res.sendStatus(400);
  try {
    const params = { append_to_response: 'videos,credits' };
    const local = await request('movie/' + id, { ...params, language: 'vi-VN' });
    const trailer = data => data.videos?.results?.find(video =>
      video.site === 'YouTube' && video.type === 'Trailer' && /^[\w-]{11}$/.test(video.key));
    const fallback = !local.overview || !trailer(local)
      ? await request('movie/' + id, { ...params, language: 'en-US' }).catch(() => ({})) : {};
    const video = trailer(local) || trailer(fallback);
    const credits = local.credits || fallback.credits || {};
    return res.json({
      tmdbId: Number(id), title: local.title || local.original_title,
      description: local.overview || fallback.overview || '',
      genre: (local.genres || []).map(genre => genre.name).join(', '),
      duration: local.runtime || fallback.runtime || '',
      poster: image(local.poster_path || fallback.poster_path, 'w780'),
      bannerUrl: image(local.backdrop_path || fallback.backdrop_path, 'original'),
      trailerUrl: video ? 'https://www.youtube.com/watch?v=' + video.key : '',
      director: (credits.crew || []).filter(person => person.job === 'Director').map(person => person.name).join(', '),
      cast: (credits.cast || []).slice(0, 12).map(person => ({
        name: person.name, role: person.character, avatar: image(person.profile_path, 'w185'),
      })),
    });
  } catch (error) {
    return failure(res, error);
  }
}
