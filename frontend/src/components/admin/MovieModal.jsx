import React, { useState, useEffect } from 'react';
import { cinemaDate } from '../../utils/cinemaCalendar';
import api from '../../services/api';

const TECH_FORMAT_PRESETS = [
  { label: 'IMAX Laser', formats: '2D, 3D, IMAX Laser' },
  { label: 'Dolby Atmos', formats: '2D, Dolby Atmos' },
  { label: 'Gold Class', formats: '2D, Gold Class' },
  { label: '2D Tiêu chuẩn', formats: '2D Phụ đề, 2D Lồng tiếng' },
];

const MovieModal = ({ isOpen, onClose, onSave, onChangeRelease, initialData }) => {
  const [nextMonth, setNextMonth] = useState('');
  const [postponeFrom, setPostponeFrom] = useState('');
  const [changingRelease, setChangingRelease] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [sourceQuery, setSourceQuery] = useState('');
  const [sourceMatches, setSourceMatches] = useState([]);
  const [sourceMessage, setSourceMessage] = useState('');
  const [sourceBusy, setSourceBusy] = useState(false);
  const [formData, setFormData] = useState({
    title: '',
    alternateTitles: '',
    genre: '',
    duration: 120,
    ageRating: 'T16',
    techFormat: 'IMAX Laser',
    formats: '2D, 3D, IMAX Laser',
    rating: '',
    status: 'COMING_SOON',
    releaseDate: '',
    poster: '',
    description: '',
  });

  useEffect(() => {
    setNextMonth('');
    setPostponeFrom('');
    setSourceQuery('');
    setFieldErrors({});
    setSourceMatches([]);
    setSourceMessage('');
    if (initialData) {
      const formattedReleaseDate = cinemaDate(initialData.releaseDate ?? null);
      const formattedFormats = Array.isArray(initialData.formats)
        ? initialData.formats.join(', ')
        : initialData.formats || '2D, 3D, IMAX Laser';

      setFormData({
        title: initialData.title || '',
        alternateTitles: (initialData.alternateTitles || []).join('\n'),
        genre: initialData.genre || '',
        duration: initialData.duration || 120,
        ageRating: initialData.ageRating || 'T16',
        techFormat: initialData.techFormat || 'IMAX Laser',
        formats: formattedFormats,
        rating: initialData.rating ? String(initialData.rating) : '',
        status: initialData.status || 'NOW_SHOWING',
        releaseDate: formattedReleaseDate.slice(0, 7),
        poster: initialData.posterUrl || initialData.poster || '',
        description: initialData.description || '',
        bannerUrl: initialData.bannerUrl || '',
        trailerUrl: initialData.trailerUrl || '',
        director: initialData.director || '',
        cast: initialData.cast || [],
      });
    } else {
      setFormData({
        title: '',
        alternateTitles: '',
        genre: 'Hành Động, Khoa Học Viễn Tưởng',
        duration: 120,
        ageRating: 'T16',
        techFormat: 'IMAX Laser',
        formats: '2D, 3D, IMAX Laser',
        rating: '',
        status: 'COMING_SOON',
        releaseDate: '',
        poster: '',
        description: '',
      });
    }
  }, [initialData, isOpen]);

  if (!isOpen) return null;

  const handleTechPresetSelect = (preset) => {
    setFormData((prev) => ({
      ...prev,
      techFormat: preset.label,
      formats: preset.formats,
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const parsedFormats = String(formData.formats || '')
      .split(/[,•|]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    const alternateTitles = [...new Set(formData.alternateTitles.split(/\r?\n/).map(title => title.trim()).filter(Boolean))];
    if (alternateTitles.length > 12 || alternateTitles.some(title => title.length > 100)) {
      setFieldErrors({ alternateTitles: 'Tối đa 12 tên, mỗi tên không quá 100 ký tự.' });
      return;
    }
    const errors = await onSave({
      ...formData,
      alternateTitles,
      formats: parsedFormats.length > 0 ? parsedFormats : ['2D', '3D', formData.techFormat || 'IMAX'],
    });
    setFieldErrors(errors || {});
  };

  const fieldError = key => fieldErrors[key] && <p role="alert" className="text-xs text-red-400">{fieldErrors[key]}</p>;

  const applyRelease = async () => {
    setChangingRelease(true);
    try {
      await onChangeRelease(initialData, nextMonth, postponeFrom);
    } finally {
      setChangingRelease(false);
    }
  };

  const loadSource = async (id) => {
    setSourceBusy(true);
    setSourceMessage('');
    try {
      const { data } = await api.get(id ? '/admin/movie-metadata/' + id : '/admin/movie-metadata', {
        params: id ? undefined : { q: sourceQuery.trim() },
      });
      if (id) {
        setFormData(previous => ({ ...previous, ...data, ageRating: '', rightsConfirmed: false }));
        setSourceMatches([]);
      } else {
        setSourceMatches(data);
        if (!data.length) setSourceMessage('Không tìm thấy phim phù hợp.');
      }
    } catch (error) {
      setSourceMessage(error.response?.data?.message || 'Không tải được TMDB. Có thể nhập thủ công.');
    } finally {
      setSourceBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/75 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-xl w-full p-6 text-white max-h-[92vh] overflow-y-auto shadow-2xl">
        <div className="flex items-center justify-between mb-4 pb-3 border-b border-slate-800">
          <h3 className="text-xl font-black">
            {initialData ? '✏️ Chỉnh sửa thông tin & định dạng phim' : '🎬 Thêm phim mới vào hệ thống'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-white text-sm px-2 py-1 rounded-lg bg-slate-800"
          >
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {!initialData && (
            <section className="space-y-2 rounded-xl border border-slate-800 p-3 text-sm">
              <div className="flex gap-2">
                <input aria-label="Tìm phim trên TMDB" value={sourceQuery} onChange={event => setSourceQuery(event.target.value)}
                  className="min-w-0 flex-1 rounded-lg bg-slate-800 px-2" placeholder="Tên phim trên TMDB" />
                <button type="button" disabled={sourceBusy || sourceQuery.trim().length < 2}
                  onClick={() => loadSource()} className="rounded-lg bg-cyan-600 px-3 py-1 disabled:opacity-50">Tìm phim</button>
              </div>
              {fieldError('rightsConfirmed')}
              {fieldError('tmdbId')}
              {sourceMessage && <p role="status">{sourceMessage}</p>}
              {sourceMatches.map(item => (
                <button key={item.id} type="button" disabled={sourceBusy} onClick={() => loadSource(item.id)}
                  className="block w-full rounded-lg bg-slate-800 px-2 py-1 text-left">{item.title} {item.year}</button>
              ))}
              {formData.tmdbId && (
                <label className="flex gap-2"><input type="checkbox" required checked={Boolean(formData.rightsConfirmed)}
                  onChange={event => setFormData({ ...formData, rightsConfirmed: event.target.checked })} />
                  Tôi xác nhận quyền chiếu và đã kiểm tra phân loại độ tuổi.</label>
              )}
            </section>
          )}
          {['bannerUrl', 'trailerUrl', 'director'].map((field, index) => (
            <label key={field} className="block text-xs text-slate-300">
              {['Ảnh nền', 'Trailer', 'Đạo diễn'][index]}
              <input value={formData[field] ?? ''} onChange={event => setFormData({ ...formData, [field]: event.target.value })}
                className="block w-full rounded-lg bg-slate-800 px-3 py-2" />
            </label>
          ))}
          <label className="block text-xs text-slate-300">Diễn viên và vai diễn
            <textarea value={(formData.cast || []).map(item => [item.name, item.role].filter(Boolean).join(' | ')).join('\n')}
              onChange={event => setFormData({ ...formData, cast: event.target.value.split('\n').map((line, index) => {
                const [name, role] = line.split('|');
                return { name, role, avatar: formData.cast?.[index]?.name === name ? formData.cast[index].avatar : '' };
              }) })} className="block w-full rounded-lg bg-slate-800 px-3 py-2" />
          </label>
          <div>
            <label htmlFor="movie-alternate-titles" className="block text-xs font-bold uppercase text-slate-400 mb-1">Tên phim khác</label>
            <textarea id="movie-alternate-titles" rows={2}
              className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-red-500"
              placeholder="Tên tiếng Việt, tiếng Anh hoặc tên rút gọn, mỗi dòng một tên"
              value={formData.alternateTitles}
              onChange={event => setFormData({ ...formData, alternateTitles: event.target.value })} />
            {fieldError('alternateTitles')}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-bold uppercase text-slate-400 mb-1">Tên phim</label>
              <input
                type="text"
                required
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-red-500"
                value={formData.title}
                onChange={(e) => setFormData({ ...formData, title: e.target.value })}
              />
            </div>
            <div>
              <label className="block text-xs font-bold uppercase text-slate-400 mb-1">Trạng thái chiếu</label>
              <select
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-red-500"
                value={formData.status}
                onChange={(e) => setFormData({ ...formData, status: e.target.value })}
              >
                <option value="NOW_SHOWING">Đang chiếu</option>
                <option value="COMING_SOON">Sắp chiếu</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-bold uppercase text-slate-400 mb-1">Giới hạn tuổi</label>
              <select
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-red-500"
                value={formData.ageRating}
                onChange={(e) => setFormData({ ...formData, ageRating: e.target.value })}
              >
                <option value="" disabled>Chọn phân loại độ tuổi</option>
                <option value="T11">T11 (11+)</option>
                <option value="P">P (Mọi lứa tuổi)</option>
                <option value="T13">T13 (13+)</option>
                <option value="T16">T16 (16+)</option>
                <option value="T18">T18 (18+)</option>
              </select>
              {fieldError('ageRating')}
            </div>
            <div>
              <label className="block text-xs font-bold uppercase text-slate-400 mb-1">Thời lượng (phút)</label>
              <input
                type="number"
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-red-500"
                value={formData.duration}
                onChange={(e) => setFormData({ ...formData, duration: e.target.value })}
              />
              {fieldError('duration')}
            </div>
            <div>
              <label className="block text-xs font-bold uppercase text-slate-400 mb-1">Điểm đánh giá (★)</label>
              <input
                type="number"
                step="0.1"
                min="1"
                max="5"
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-red-500"
                value={formData.rating}
                readOnly
              />
            </div>
          </div>

          {/* Cấu hình Nhãn công nghệ (Top-left Poster) & Chuỗi định dạng (Dưới Poster) */}
          <div className="p-3.5 bg-slate-950/80 border border-slate-800 rounded-xl space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-amber-400 uppercase tracking-wider">
                🎛️ Nhãn công nghệ & Định dạng hiển thị ngoài thẻ phim
              </span>
              <div className="flex flex-wrap gap-1">
                {TECH_FORMAT_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => handleTechPresetSelect(preset)}
                    className={`text-[10px] font-bold px-2 py-0.5 rounded border transition-all ${
                      formData.techFormat === preset.label
                        ? 'bg-blue-600 text-white border-blue-400'
                        : 'bg-slate-800 text-slate-300 border-slate-700 hover:border-slate-500'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Nhãn góc trái Poster (VD: IMAX, Dolby 7.1, 4DX)
                </label>
                <input
                  type="text"
                  placeholder="IMAX, Dolby 7.1, 4DX..."
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-blue-500"
                  value={formData.techFormat}
                  onChange={(e) => setFormData({ ...formData, techFormat: e.target.value })}
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Định dạng dưới Poster (ngăn cách dấu phẩy)
                </label>
                <input
                  type="text"
                  placeholder="2D, 3D, IMAX"
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-blue-500"
                  value={formData.formats}
                  onChange={(e) => setFormData({ ...formData, formats: e.target.value })}
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold uppercase text-slate-400 mb-1">Thể loại</label>
              <input
                type="text"
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-red-500"
                value={formData.genre}
                onChange={(e) => setFormData({ ...formData, genre: e.target.value })}
              />
              {fieldError('genre')}
            </div>
            <div>
              <label className="block text-xs font-bold uppercase text-slate-400 mb-1">Tháng phát hành</label>
              <input
                type="month"
                required={!initialData}
                readOnly={Boolean(initialData)}
                min={initialData ? undefined : cinemaDate().slice(0, 7)}
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-red-500"
                value={formData.releaseDate}
                onChange={(e) => setFormData({ ...formData, releaseDate: e.target.value })}
              />
            </div>
          </div>

          {initialData && (
            <div className="space-y-2 rounded-xl border border-slate-700 p-3 text-xs text-slate-300">
              <p>Đợt chiếu: {(initialData.releaseMonths ?? [formData.releaseDate]).filter(Boolean).join(', ') || 'Chưa có'}</p>
              <div className="flex flex-wrap gap-2">
                <select aria-label="Đợt cần hoãn" value={postponeFrom} onChange={e => setPostponeFrom(e.target.value)}
                  className="rounded-lg bg-slate-800 px-2 py-1">
                  <option value="">Thêm đợt hoặc gia hạn</option>
                  {(initialData.releaseMonths ?? [formData.releaseDate]).filter(month => month > cinemaDate().slice(0, 7))
                    .map(month => <option key={month} value={month}>Hoãn đợt {month}</option>)}
                </select>
                <input type="month" aria-label="Tháng mới" value={nextMonth} min={cinemaDate().slice(0, 7)}
                  onChange={e => setNextMonth(e.target.value)} className="rounded-lg bg-slate-800 px-2 py-1" />
                <button type="button" onClick={applyRelease} disabled={!nextMonth || changingRelease}
                  className="rounded-lg bg-cyan-600 px-3 py-1 font-bold text-white disabled:opacity-50">Lưu đợt chiếu</button>
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-bold uppercase text-slate-400 mb-1">Link Poster Image</label>
            <input
              type="text"
              className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-red-500"
              value={formData.poster}
              onChange={(e) => setFormData({ ...formData, poster: e.target.value })}
            />
              {fieldError('poster')}
          </div>

          <div>
            <label className="block text-xs font-bold uppercase text-slate-400 mb-1">Mô tả tóm tắt</label>
            <textarea
              rows="3"
              className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-red-500"
              value={formData.description}
              onChange={(e) => setFormData({ ...formData, description: e.target.value })}
            />
          </div>

          <div className="flex justify-end space-x-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-sm transition-colors"
            >
              Hủy
            </button>
            <button
              type="submit"
              className="px-5 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl text-sm transition-colors font-bold shadow-lg shadow-red-600/20"
            >
              {initialData ? 'Cập nhật phim' : 'Lưu phim mới'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default MovieModal;

