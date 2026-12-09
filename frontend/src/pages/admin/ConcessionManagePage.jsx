import React, { useState, useEffect } from 'react';
import SidebarAdmin from '../../components/admin/SidebarAdmin';
import TopbarAdmin from '../../components/admin/TopbarAdmin';
import api from '../../services/api';
import {
  resolveConcessionImage,
  resolveConcessionBadge,
} from '../../utils/visualResolver';

const IMAGE_PRESETS = [
  { label: '🍿 Combo Solo (1 Bắp + 1 Nước)', url: '/images/combos/combo-solo.png' },
  { label: '🥤 Combo Đôi (1 Bắp Lớn + 2 Nước)', url: '/images/combos/combo-couple.png' },
  { label: '🎉 Combo Gia Đình VIP (2 Bắp + 3 Nước + Snack)', url: '/images/combos/combo-family.png' },
  { label: '🧀 Bắp Rang Bơ Phô Mai / Caramel', url: '/images/combos/popcorn-bucket.png' },
  { label: '🧊 Nước Ngọt Coca / Fanta / Sprite', url: '/images/combos/soda-drinks.png' },
];

const emptyForm = { name: '', price: 89000, description: '', category: 'COMBO',
  image: '/images/combos/combo-solo.png', stock: '', isActive: true, components: [] };
const emptyComponent = { name: '', kind: 'POPCORN', quantity: 1, flavor: '', size: '', options: [] };

const ConcessionManagePage = () => {
  const [concessions, setConcessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);

  const [formData, setFormData] = useState(emptyForm);
  const [editing, setEditing] = useState(null);

  useEffect(() => {
    fetchConcessions();
  }, []);

  const fetchConcessions = async () => {
    try {
      setLoading(true);
      const res = await api.get('/admin/concessions');
      setConcessions(res.data || []);
    } catch (err) {
      console.error('Lỗi khi tải bắp nước:', err);
    } finally {
      setLoading(false);
    }
  };

  const openForm = (item = null) => {
    setEditing(item);
    setFormData(item ? { ...item, stock: item.stock ?? '', components: item.components ?? [] } : emptyForm);
    setIsModalOpen(true);
  };

  const changeComponent = (index, key, value) => {
    setFormData(form => ({ ...form, components: form.components.map((row, i) =>
      i === index ? { ...row, [key]: value } : row) }));
  };

  const handleSave = async (e) => {
    e.preventDefault();
    try {
      const payload = {
        ...formData,
        stock: formData.stock === '' ? null : Number(formData.stock),
        components: formData.components.map(row => ({
          ...row, quantity: Number(row.quantity), options: typeof row.options === 'string'
            ? row.options.split(',').map(option => option.trim()).filter(Boolean) : row.options,
        })),
      };
      if (editing) {
        await api.put(`/admin/concessions/${editing.id}`, { ...payload, expectedStock: editing.stock });
      } else {
        await api.post('/admin/concessions', payload);
      }
      alert(editing ? 'Đã cập nhật món bắp nước.' : 'Thêm gói bắp nước mới thành công!');
      setIsModalOpen(false);
      fetchConcessions();
    } catch (err) {
      alert(err.response?.data?.message || 'Không thể lưu món bắp nước.');
      if (err.response?.status === 409) {
        setIsModalOpen(false);
        fetchConcessions();
      }
    }
  };

  const handleDelete = async (id, name) => {
    if (window.confirm(`Bạn có chắc muốn xóa món "${name}" không?`)) {
      try {
        await api.delete(`/admin/concessions/${id}`);
        fetchConcessions();
        alert('Đã xóa món thành công!');
      } catch (err) {
        alert('Lỗi xóa món: ' + (err.response?.data?.message || err.message));
      }
    }
  };

  return (
    <div className="flex bg-slate-950 min-h-screen">
      <SidebarAdmin />
      <div className="flex-1 flex flex-col min-w-0">
        <TopbarAdmin />
        <main className="p-6 flex-1 space-y-6 overflow-y-auto">
          {/* Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h1 className="text-2xl font-black text-white tracking-tight flex items-center space-x-2">
                <span>🍿</span>
                <span>Quản Lý Bắp Nước & Combo</span>
              </h1>
              <p className="text-xs text-slate-400 mt-1">
                Quản lý thực đơn F&B, combo bắp rang bơ, nước ngọt tại quầy D'AVENOR Express.
              </p>
            </div>
            <button
              onClick={() => openForm()}
              className="bg-red-600 hover:bg-red-700 text-white font-bold px-4 py-2.5 rounded-xl text-xs sm:text-sm flex items-center space-x-2 transition-all shadow-lg shadow-red-600/20 cursor-pointer"
            >
              <span>➕</span>
              <span>Thêm Combo Bắp Nước</span>
            </button>
          </div>

          {/* Grid danh sách bắp nước */}
          {loading ? (
            <div className="p-12 text-center text-slate-400 text-xs">Đang tải thực đơn bắp nước...</div>
          ) : concessions.length === 0 ? (
            <div className="p-12 text-center text-slate-400 text-xs">Chưa có combo bắp nước nào</div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
              {concessions.map((c) => {
                const imgSrc = c.image || resolveConcessionImage(c);
                const badgeText = resolveConcessionBadge(c);
                return (
                  <div
                    key={c.id || c._id}
                    className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-xl hover:border-slate-700 transition-all flex flex-col justify-between group"
                  >
                    <div className="h-48 overflow-hidden relative bg-slate-950">
                      <img
                        src={imgSrc}
                        alt={c.name}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-slate-950/70 via-transparent to-transparent" />
                      <div className="absolute top-3 left-3 bg-amber-500/20 backdrop-blur-md px-2.5 py-0.5 rounded-md border border-amber-400/40 text-amber-300 font-black text-[10px] uppercase tracking-wider">
                        {badgeText}
                      </div>
                      <div className="absolute top-3 right-3 bg-slate-950/85 backdrop-blur-md px-2.5 py-1 rounded-lg border border-slate-700 text-amber-400 font-mono font-bold text-xs shadow-lg">
                        {Number(c.price || 0).toLocaleString('vi-VN')} đ
                      </div>
                    </div>

                    <div className="p-4 flex-1 flex flex-col justify-between space-y-3">
                      <div>
                        <h3 className="font-bold text-white text-sm group-hover:text-amber-400 transition-colors">
                          {c.name}
                        </h3>
                        <p className="text-xs text-slate-400 mt-1 line-clamp-2 leading-relaxed">
                          {c.description || 'Combo bắp nước chuẩn vị rạp chiếu phim.'}
                        </p>
                        <p className="text-xs text-slate-400 mt-1">
                          {c.isActive ? (c.stock === 0 ? 'Hết hàng' : 'Đang bán') : 'Ngừng bán'}
                          {c.stock != null ? ` · Tồn kho ${c.stock}` : ' · Không theo dõi tồn kho'}
                        </p>
                      </div>

                      <div className="pt-3 border-t border-slate-800/80 flex items-center justify-end gap-2">
                        <button type="button" onClick={() => openForm(c)}
                          className="text-xs text-slate-300 px-3 py-1.5 rounded-lg border border-slate-700 cursor-pointer">
                          Chỉnh sửa
                        </button>
                        <button
                          onClick={() => handleDelete(c.id || c._id, c.name)}
                          className="text-xs text-red-400 hover:text-red-300 px-3 py-1.5 rounded-lg hover:bg-red-950/40 border border-red-500/20 transition-all font-semibold cursor-pointer"
                        >
                          🗑️ Xóa món
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Modal Thêm Bắp Nước */}
          {isModalOpen && (
            <div className="fixed inset-0 bg-black/75 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
              <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-md w-full max-h-[90dvh] overflow-y-auto p-6 shadow-2xl text-white">
                <div className="flex items-center justify-between pb-4 border-b border-slate-800 mb-4">
                  <h3 className="text-lg font-bold text-white">{editing ? 'Chỉnh sửa Combo Bắp Nước' : 'Thêm Combo Bắp Nước Mới'}</h3>
                  <button
                    onClick={() => setIsModalOpen(false)}
                    className="text-slate-400 hover:text-white text-lg font-bold cursor-pointer"
                  >
                    ✕
                  </button>
                </div>

                <form onSubmit={handleSave} className="space-y-4 text-xs">
                  <div className="grid grid-cols-2 gap-3">
                    <label className="block text-slate-300 font-semibold">
                      Loại món
                      <select value={formData.category} onChange={(e) => setFormData({ ...formData, category: e.target.value })}
                        className="mt-1 w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2">
                        <option value="COMBO">Combo</option>
                        <option value="POPCORN">Bắp rang</option>
                        <option value="DRINK">Nước uống</option>
                      </select>
                    </label>
                    <label className="block text-slate-300 font-semibold">
                      Tồn kho
                      <input type="number" min="0" step="1" placeholder="Không theo dõi" value={formData.stock}
                        onChange={(e) => setFormData({ ...formData, stock: e.target.value })}
                        className="mt-1 w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2" />
                    </label>
                    <label className="flex items-center gap-2 text-slate-300 font-semibold">
                      <input type="checkbox" checked={formData.isActive}
                        onChange={(e) => setFormData({ ...formData, isActive: e.target.checked })} />
                      Đang bán
                    </label>
                  </div>

                  <div>
                    <label className="block text-slate-300 font-semibold mb-1">Tên món / Combo *</label>
                    <input
                      type="text"
                      required
                      value={formData.name}
                      onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                      placeholder="VD: Combo Sweet Couple (1 Bắp ngọt + 2 Coca)"
                      className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-white text-xs focus:outline-none focus:border-red-500"
                    />
                  </div>

                  <div>
                    <label className="block text-slate-300 font-semibold mb-1">Giá bán (VNĐ) *</label>
                    <input
                      type="number"
                      step="1"
                      min="10000"
                      required
                      value={formData.price}
                      onChange={(e) => setFormData({ ...formData, price: e.target.value })}
                      className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-white text-xs focus:outline-none focus:border-red-500 font-mono"
                    />
                  </div>

                  <div>
                    <label className="block text-slate-300 font-semibold mb-1">Mô tả chi tiết</label>
                    <textarea
                      rows="2"
                      value={formData.description}
                      onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                      placeholder="VD: 01 Bắp Caramel thơm giòn cỡ lớn + 02 Nước ngọt Coca-Cola 32oz"
                      className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-white text-xs focus:outline-none focus:border-red-500"
                    ></textarea>
                  </div>

                  {formData.category === 'COMBO' && <details className="space-y-2">
                    <summary className="cursor-pointer font-semibold text-slate-300">Thành phần combo</summary>
                    {formData.components.map((row, index) => (
                      <fieldset key={index} className="grid gap-2 rounded-xl border border-slate-700 p-2 sm:grid-cols-2">
                        <legend className="text-slate-300">Thành phần {index + 1}</legend>
                        <label>Loại
                          <select className="block w-full rounded bg-slate-800 p-2" value={row.kind}
                            onChange={event => changeComponent(index, 'kind', event.target.value)}>
                            <option value="POPCORN">Bắp</option><option value="DRINK">Nước</option><option value="OTHER">Khác</option>
                          </select>
                        </label>
                        {[['name', 'Tên món'], ['quantity', 'Số lượng'], ['flavor', 'Hương vị'],
                          ['size', 'Kích thước'], ['options', 'Tùy chọn (cách nhau bằng dấu phẩy)']].map(([key, label]) => (
                          <label key={key}>{label}
                            <input className="block w-full rounded bg-slate-800 p-2"
                              type={key === 'quantity' ? 'number' : 'text'}
                              min={key === 'quantity' ? 1 : undefined} max={key === 'quantity' ? 99 : undefined}
                              required={key === 'quantity' || key === 'name'}
                              value={Array.isArray(row[key]) ? row[key].join(', ') : row[key]}
                              onChange={event => changeComponent(index, key, event.target.value)} />
                          </label>
                        ))}
                        <button type="button" className="text-left text-red-400"
                          onClick={() => setFormData(form => ({ ...form, components: form.components.filter((_, i) => i !== index) }))}>
                          Bỏ thành phần
                        </button>
                      </fieldset>
                    ))}
                    <button type="button" className="text-cyan-300" disabled={formData.components.length >= 20}
                      onClick={() => setFormData(form => ({ ...form, components: [...form.components, emptyComponent] }))}>
                      Thêm thành phần
                    </button>
                  </details>}

                  <div>
                    <label className="block text-slate-300 font-semibold mb-1">
                      Chọn nhanh mẫu ảnh Combo chuẩn rạp
                    </label>
                    <select
                      value={formData.image}
                      onChange={(e) => setFormData({ ...formData, image: e.target.value })}
                      className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-white text-xs focus:outline-none focus:border-red-500 mb-2"
                    >
                      {IMAGE_PRESETS.map((preset) => (
                        <option key={preset.url} value={preset.url}>
                          {preset.label}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={formData.image}
                      onChange={(e) => setFormData({ ...formData, image: e.target.value })}
                      placeholder="Hoặc dán đường dẫn hình ảnh (URL)..."
                      className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-white text-xs focus:outline-none focus:border-red-500"
                    />
                  </div>

                  <div className="flex items-center justify-end space-x-3 pt-3 border-t border-slate-800">
                    <button
                      type="button"
                      onClick={() => setIsModalOpen(false)}
                      className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-bold cursor-pointer"
                    >
                      Hủy
                    </button>
                    <button
                      type="submit"
                      className="px-5 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold shadow-lg shadow-red-600/30 cursor-pointer"
                    >
                      {editing ? 'Lưu thay đổi' : 'Thêm vào thực đơn'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
};

export default ConcessionManagePage;
