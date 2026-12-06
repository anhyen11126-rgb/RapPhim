import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import SidebarAdmin from '../../components/admin/SidebarAdmin';
import TopbarAdmin from '../../components/admin/TopbarAdmin';
import api from '../../services/api';
import {
  getRoomPriceRange,
  loadPricingConfig,
  DEFAULT_PRICING_CONFIG,
} from '../../utils/pricing';

const ROOM_TYPES = ['IMAX Laser', 'Dolby Atmos', 'Gold Class'];

const computeFullRoomRangeLabel = (roomType, cfg) => {
  const wd = getRoomPriceRange(roomType, false, cfg);
  const we = getRoomPriceRange(roomType, true, cfg);
  const minVal = Math.min(wd.min, we.min);
  const maxVal = Math.max(wd.maxStandard, we.maxStandard);
  return `${minVal.toLocaleString('vi-VN')}đ - ${maxVal.toLocaleString('vi-VN')}đ`;
};

const RoomManagePage = () => {
  const [maintenance, setMaintenance] = useState(null);
  const [maintenanceError, setMaintenanceError] = useState('');
  const [maintenancePending, setMaintenancePending] = useState(false);
  const [rooms, setRooms] = useState([]);
  const [pricingConfig, setPricingConfig] = useState(DEFAULT_PRICING_CONFIG);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterType, setFilterType] = useState('ALL');
  const [filterStatus, setFilterStatus] = useState('ALL');

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingRoom, setEditingRoom] = useState(null);

  const [formData, setFormData] = useState({
    name: '',
    shortName: '',
    roomType: 'IMAX Laser',
    formatFeature: 'Màn chiếu chuẩn điện ảnh • Âm thanh vòm đa chiều',
    priceRange: computeFullRoomRangeLabel('IMAX Laser', DEFAULT_PRICING_CONFIG),
    defaultSlots: '18:30 • 20:00 • 21:15 • 22:15',
    totalSeats: 88,
    status: 'ACTIVE',
  });

  useEffect(() => {
    fetchRooms();
  }, []);

  const fetchRooms = async () => {
    try {
      setLoading(true);
      const [resResult, cfgResult] = await Promise.allSettled([
        api.get('/admin/rooms'),
        loadPricingConfig(true),
      ]);
      if (cfgResult.status === 'fulfilled' && cfgResult.value) {
        setPricingConfig(cfgResult.value);
      }
      if (resResult.status === 'fulfilled' && Array.isArray(resResult.value.data)) {
        setRooms(resResult.value.data);
      }
    } catch (err) {
      console.error('Lỗi khi tải danh sách phòng chiếu:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleOpenModal = (room = null) => {
    if (room) {
      setEditingRoom(room);
      const rType = room.roomType || 'IMAX Laser';
      setFormData({
        name: room.name || '',
        shortName: room.shortName || '',
        roomType: rType,
        formatFeature: room.formatFeature || '',
        priceRange: computeFullRoomRangeLabel(rType, pricingConfig),
        defaultSlots:
          room.defaultSlots ||
          (rType === 'IMAX Laser'
            ? '17:30 • 19:15 • 20:45 • 22:30'
            : rType === 'RealD 3D'
            ? '18:30 • 20:00 • 21:15 • 22:15'
            : '18:00 • 19:45 • 21:15 • 23:00'),
        totalSeats: room.totalSeats || 88,
        status: room.status || 'ACTIVE',
      });
    } else {
      setEditingRoom(null);
      const nextNum = rooms.length + 1;
      setFormData({
        name: `Phòng ${nextNum < 10 ? '0' + nextNum : nextNum} - IMAX Laser`,
        shortName: `Phòng ${nextNum} (IMAX)`,
        roomType: 'IMAX Laser',
        formatFeature: '',
        priceRange: computeFullRoomRangeLabel('IMAX Laser', pricingConfig),
        defaultSlots: '18:30 • 20:00 • 21:15 • 22:15',
        totalSeats: 88,
        status: 'ACTIVE',
      });
    }
    setIsModalOpen(true);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const { priceRange, ...payload } = formData;
    try {
      if (editingRoom) {
        await api.put(`/admin/rooms/${editingRoom.id || editingRoom._id}`, payload);
        alert('Cập nhật thông tin phòng chiếu thành công!');
      } else {
        await api.post('/admin/rooms', payload);
        alert('Thêm phòng chiếu mới thành công!');
      }
      setIsModalOpen(false);
      fetchRooms();
    } catch (err) {
      alert('Thao tác thất bại: ' + (err.response?.data?.message || err.message));
    }
  };

  const handleDelete = async (id, name) => {
    if (window.confirm(`Bạn có chắc chắn muốn xóa "${name}"?`)) {
      try {
        await api.delete(`/admin/rooms/${id}`);
        alert('Đã xóa phòng chiếu thành công!');
        fetchRooms();
      } catch (err) {
        alert('Lỗi khi xóa: ' + (err.response?.data?.message || err.message));
      }
    }
  };

  const handleToggleStatus = room => {
    const local = value => value ? new Date(+new Date(value) + 7 * 3600000).toISOString().slice(0, 16) : '';
    setMaintenanceError('');
    setMaintenance({ room, reason: room.maintenance?.reason || '',
      start: local(room.maintenance?.startTime || new Date()), end: local(room.maintenance?.endTime) });
  };

  const saveMaintenance = async resume => {
    setMaintenancePending(true);
    setMaintenanceError('');
    try {
      const roomId = maintenance.room.id || maintenance.room._id;
      await api.put('/admin/rooms/' + roomId + '/maintenance', resume ? { resume: true } : {
        reason: maintenance.reason, startTime: maintenance.start + ':00+07:00',
        endTime: maintenance.end ? maintenance.end + ':00+07:00' : null,
      });
      setMaintenance(null);
      await fetchRooms();
    } catch (error) {
      setMaintenanceError(error.response?.data?.message || 'Không cập nhật được bảo trì.');
    } finally {
      setMaintenancePending(false);
    }
  };

  const filteredRooms = rooms.filter((r) => {
    const matchSearch =
      (r.name || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
      (r.shortName || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
      (r.formatFeature || '').toLowerCase().includes(searchTerm.toLowerCase());
    const matchType = filterType === 'ALL' || r.roomType === filterType;
    const matchStatus = filterStatus === 'ALL' || (r.maintenance?.startTime ? 'MAINTENANCE' : r.status) === filterStatus;
    return matchSearch && matchType && matchStatus;
  });

  return (
    <div className="flex bg-slate-950 min-h-screen text-slate-100 font-sans">
      <SidebarAdmin />
      <div className="flex-1 flex flex-col min-w-0">
        <TopbarAdmin />
        <main className="p-6 flex-1 space-y-6 overflow-y-auto">
          {/* Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h1 className="text-2xl font-black text-white tracking-tight flex items-center space-x-2">
                <span>📽️</span>
                <span>Cụm Rạp & Phòng Chiếu Phim</span>
              </h1>
              <p className="text-xs text-slate-400 mt-1">
                Quản lý các phòng chiếu hiện đại tại <strong>D'AVENOR Thanh Khê Plaza (Đà Nẵng)</strong>
              </p>
            </div>
            <button
              onClick={() => handleOpenModal()}
              className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-bold transition-all shadow-lg shadow-blue-600/30 flex items-center space-x-2"
            >
              <span>➕</span>
              <span>Thêm Phòng Chiếu Mới</span>
            </button>
          </div>

          {/* Sub-tabs điều hướng Phòng chiếu & Sơ đồ ghế */}
          <div className="flex items-center space-x-2 border-b border-slate-800 pb-2">
            <button
              className="px-4 py-2 rounded-xl text-xs font-bold bg-blue-600 text-white shadow-md shadow-blue-600/30 flex items-center space-x-2 cursor-default"
            >
              <span>📽️</span>
              <span>9 Phòng Chiếu & Sức Chứa (88 Ghế/Phòng)</span>
            </button>
            <Link
              to="/admin/seats"
              className="px-4 py-2 rounded-xl text-xs font-bold bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-white border border-slate-800 flex items-center space-x-2 transition-all cursor-pointer"
            >
              <span>💺</span>
              <span>Theo Dõi Sơ Đồ 88 Ghế</span>
            </Link>
          </div>

          {/* Thanh lọc & tìm kiếm */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 bg-slate-900/60 p-4 rounded-2xl border border-slate-800">
            <div className="md:col-span-2 relative">
              <input
                type="text"
                placeholder="Tìm theo tên phòng, công nghệ, màn hình..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full bg-slate-800/80 border border-slate-700/80 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <select
                value={filterType}
                onChange={(e) => setFilterType(e.target.value)}
                className="w-full bg-slate-800/80 border border-slate-700/80 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500"
              >
                <option value="ALL">Tất cả công nghệ</option>
                {ROOM_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <select
                value={filterStatus}
                onChange={(e) => setFilterStatus(e.target.value)}
                className="w-full bg-slate-800/80 border border-slate-700/80 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500"
              >
                <option value="ALL">Tất cả trạng thái</option>
                <option value="ACTIVE">Đang hoạt động</option>
                <option value="MAINTENANCE">Đang bảo trì</option>
              </select>
            </div>
          </div>

          {/* Bảng danh sách phòng chiếu */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-xl">
            {loading ? (
              <div className="p-12 text-center text-slate-400 text-xs">
                <div className="inline-block animate-spin rounded-full h-6 w-6 border-2 border-blue-500 border-t-transparent mb-2"></div>
                <p>Đang tải danh sách phòng chiếu...</p>
              </div>
            ) : filteredRooms.length === 0 ? (
              <div className="p-12 text-center text-slate-400 text-xs">
                Không tìm thấy phòng chiếu nào phù hợp.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs text-slate-300">
                  <thead className="bg-slate-800/60 text-slate-400 uppercase text-[10px] font-bold tracking-wider border-b border-slate-800 whitespace-nowrap">
                    <tr>
                      <th className="py-3 px-4">STT</th>
                      <th className="py-3 px-4">Tên phòng chiếu</th>
                      <th className="py-3 px-4">Công nghệ</th>
                      <th className="py-3 px-4">Khung giờ chiếu chuẩn</th>
                      <th className="py-3 px-4">Giá vé chuẩn</th>
                      <th className="py-3 px-4 text-center">Sức chứa</th>
                      <th className="py-3 px-4 text-center">Trạng thái</th>
                      <th className="py-3 px-4 text-center">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60 font-medium">
                    {filteredRooms.map((room, idx) => {
                       const defaultSlots =
                        room.defaultSlots ||
                        (room.roomType === 'IMAX Laser'
                          ? '17:30 • 19:15 • 20:45 • 22:30'
                          : room.roomType === 'Gold Class'
                          ? '17:45 • 19:30 • 21:15 • 22:45'
                          : room.roomType === 'RealD 3D'
                          ? '18:30 • 20:00 • 21:15 • 22:15'
                          : '18:00 • 19:45 • 21:15 • 23:00');
                      const priceRange = room.priceRange || computeFullRoomRangeLabel(room.roomType || '2D Tiêu chuẩn', pricingConfig);

                      return (
                        <tr key={room.id || room._id} className="hover:bg-slate-800/40 transition-colors">
                          <td className="py-3.5 px-4 font-mono text-slate-400">{room.roomNumber || idx + 1}</td>
                          <td className="py-3.5 px-4">
                            <div className="flex items-center gap-2">
                              <span className="font-bold text-white text-sm">{room.name}</span>
                              <span className="bg-blue-500/10 text-blue-300 border border-blue-500/20 px-2 py-0.5 rounded text-[10px] font-semibold">
                                {room.shortName || `Phòng ${room.roomNumber || idx + 1}`}
                              </span>
                            </div>
                            <span className="text-[11px] text-slate-400 block mt-0.5">{room.formatFeature}</span>
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <span
                              className={`px-2.5 py-1 rounded-md text-[10px] font-bold border ${
                                room.roomType === 'IMAX Laser'
                                  ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'
                                  : room.roomType === 'Gold Class'
                                  ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                                  : room.roomType === 'Dolby Atmos'
                                  ? 'bg-purple-500/15 text-purple-300 border-purple-500/30'
                                  : room.roomType === 'RealD 3D'
                                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                                  : 'bg-blue-500/15 text-blue-300 border-blue-500/30'
                              }`}
                            >
                              {room.roomType}
                            </span>
                          </td>
                          <td className="py-3.5 px-4 font-mono text-xs text-slate-200 whitespace-nowrap">
                            {(defaultSlots.match(/\b\d{2}:\d{2}\b/g) || []).filter(time => time >= '08:00' && time <= '22:30').join(' • ') || '08:00–22:30'}
                          </td>
                          <td className="py-3.5 px-4 font-mono font-bold text-emerald-400 whitespace-nowrap">
                            {priceRange}
                          </td>
                          <td className="py-3.5 px-4 text-center font-mono font-bold text-amber-400 whitespace-nowrap">
                            {room.totalSeats || 88} ghế
                          </td>
                          <td className="py-3.5 px-4 text-center whitespace-nowrap">
                            <button
                              onClick={() => handleToggleStatus(room)}
                              className={`px-2.5 py-1 rounded-full text-[10px] font-bold transition-all cursor-pointer ${
                                room.status === 'ACTIVE'
                                  ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 hover:bg-amber-500/20 hover:text-amber-300'
                                  : 'bg-rose-500/20 text-rose-400 border border-rose-500/30 hover:bg-emerald-500/20 hover:text-emerald-300'
                              }`}
                              title="Bấm để chuyển trạng thái"
                            >
                              {room.maintenance?.startTime || room.status === 'MAINTENANCE' ? 'Bảo trì' : 'Khai báo bảo trì'}
                            </button>
                          </td>
                          <td className="py-3.5 px-4 text-center whitespace-nowrap">
                            <div className="flex items-center justify-center space-x-2">
                              <button
                                onClick={() => handleOpenModal(room)}
                                className="p-1.5 rounded-lg bg-blue-600/20 text-blue-400 hover:bg-blue-600 hover:text-white transition-all text-xs cursor-pointer"
                                title="Chỉnh sửa thông tin phòng"
                              >
                                ✏️
                              </button>
                              <button
                                onClick={() => handleDelete(room.id || room._id, room.name)}
                                className="p-1.5 rounded-lg bg-rose-600/20 text-rose-400 hover:bg-rose-600 hover:text-white transition-all text-xs cursor-pointer"
                                title="Xóa phòng chiếu"
                              >
                                🗑️
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Modal Thêm / Chỉnh sửa phòng chiếu */}
          {maintenance && <div className="fixed inset-0 z-[100] grid place-items-center bg-slate-950/80 p-4">
        <form role="dialog" aria-label="Bảo trì phòng chiếu" className="w-full max-w-md space-y-3 rounded-xl border border-cyan-400/40 bg-slate-900 p-5 text-white"
          onSubmit={event => { event.preventDefault(); saveMaintenance(false); }}>
          <h2 className="font-bold text-cyan-200">Bảo trì · {maintenance.room.name}</h2>
          {maintenanceError && <p role="alert">{maintenanceError}</p>}
          <label className="block">Lý do<input className="block w-full bg-slate-800 p-2" required maxLength={300} value={maintenance.reason}
            onChange={event => setMaintenance({ ...maintenance, reason: event.target.value })} /></label>
          <label className="block">Bắt đầu (giờ VN)<input className="block bg-slate-800 p-2" type="datetime-local" required value={maintenance.start}
            onChange={event => setMaintenance({ ...maintenance, start: event.target.value })} /></label>
          <label className="block">Kết thúc dự kiến (tùy chọn)<input className="block bg-slate-800 p-2" type="datetime-local" value={maintenance.end}
            onChange={event => setMaintenance({ ...maintenance, end: event.target.value })} /></label>
          <p className="text-xs text-slate-300">Phòng chỉ mở lại khi Admin xác nhận hoạt động trở lại.</p>
          <div className="flex flex-wrap gap-3 text-sm">
            <button className="text-cyan-200" disabled={maintenancePending}>Lưu bảo trì</button>
            {(maintenance.room.maintenance?.startTime || maintenance.room.status === 'MAINTENANCE') && <>
              <Link className="text-amber-200" to={'/admin/showtimes?maintenanceRoom=' + (maintenance.room.id || maintenance.room._id)}>Xử lý suất bị ảnh hưởng</Link>
              <button type="button" disabled={maintenancePending} onClick={() => {
                if (window.confirm('Xác nhận phòng hoạt động trở lại?')) saveMaintenance(true);
              }}>Xác nhận hoạt động trở lại</button>
            </>}
            <button type="button" disabled={maintenancePending} onClick={() => setMaintenance(null)}>Đóng</button>
          </div>
        </form>
      </div>}
      {isModalOpen && (
            <div className="fixed inset-0 bg-black/75 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
              <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-lg w-full p-6 shadow-2xl text-white">
                <div className="flex items-center justify-between pb-4 border-b border-slate-800 mb-4">
                  <h3 className="text-lg font-bold text-white flex items-center space-x-2">
                    <span>{editingRoom ? '✏️' : '➕'}</span>
                    <span>{editingRoom ? 'Chỉnh Sửa Phòng Chiếu' : 'Thêm Phòng Chiếu Mới'}</span>
                  </h3>
                  <button onClick={() => setIsModalOpen(false)} className="text-slate-400 hover:text-white text-lg font-bold">
                    ✕
                  </button>
                </div>

                <form onSubmit={handleSubmit} className="space-y-4 text-xs">
                  <div>
                    <label className="block text-slate-300 font-semibold mb-1">Tên phòng chiếu đầy đủ *</label>
                    <input
                      type="text"
                      required
                      placeholder="Ví dụ: Phòng IMAX 01 (Grand Hall), Rạp 03 (Tầng 2)..."
                      value={formData.name}
                      onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                      className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-white text-xs focus:outline-none focus:border-blue-500"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-slate-300 font-semibold mb-1">Tên gọi nhanh (Dropdown)</label>
                      <input
                        type="text"
                        placeholder="Ví dụ: Phòng 1, Phòng 2..."
                        value={formData.shortName}
                        onChange={(e) => setFormData({ ...formData, shortName: e.target.value })}
                        className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-white text-xs focus:outline-none focus:border-blue-500"
                      />
                    </div>

                    <div>
                      <label className="block text-slate-300 font-semibold mb-1">Công nghệ phòng chiếu *</label>
                      <select
                        value={formData.roomType}
                        onChange={(e) => {
                          const nextType = e.target.value;
                          setFormData({
                            ...formData,
                            roomType: nextType,
                            priceRange: computeFullRoomRangeLabel(nextType, pricingConfig),
                          });
                        }}
                        className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-white text-xs focus:outline-none focus:border-blue-500"
                      >
                        {ROOM_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-slate-300 font-semibold mb-1">Đặc trưng & Thông số kỹ thuật</label>
                    <input
                      type="text"
                      placeholder="Ví dụ: IMAX Laser 2D • Âm thanh 12 kênh độc quyền..."
                      value={formData.formatFeature}
                      onChange={(e) => setFormData({ ...formData, formatFeature: e.target.value })}
                      className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-white text-xs focus:outline-none focus:border-blue-500"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-slate-300 font-semibold mb-1">Tổng số ghế</label>
                      <input
                        type="number"
                        min="20"
                        max="300"
                        value={formData.totalSeats}
                        onChange={(e) => setFormData({ ...formData, totalSeats: Number(e.target.value) })}
                        className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-white text-xs focus:outline-none focus:border-blue-500 font-mono"
                      />
                    </div>

                    <div>
                      <label className="block text-slate-300 font-semibold mb-1">Trạng thái vận hành</label>
                      <select
                        value={formData.status}
                        onChange={(e) => setFormData({ ...formData, status: e.target.value })}
                        className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-white text-xs focus:outline-none focus:border-blue-500"
                      >
                        <option value="ACTIVE">Đang hoạt động</option>
                        <option value="MAINTENANCE">Đang bảo trì</option>
                      </select>
                    </div>
                  </div>

                  <div className="p-3 bg-blue-500/10 border border-blue-500/20 rounded-xl text-blue-300 text-[11px] leading-relaxed">
                    💡 Phòng chiếu được tạo sẽ tự động xuất hiện trong bộ chọn suất chiếu và trang đặt vé của khách hàng.
                  </div>

                  <div className="flex items-center justify-end space-x-3 pt-3 border-t border-slate-800">
                    <button
                      type="button"
                      onClick={() => setIsModalOpen(false)}
                      className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-bold"
                    >
                      Hủy bỏ
                    </button>
                    <button
                      type="submit"
                      className="px-5 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-bold shadow-lg shadow-blue-600/30"
                    >
                      {editingRoom ? 'Lưu thay đổi' : 'Tạo phòng chiếu'}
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

export default RoomManagePage;

