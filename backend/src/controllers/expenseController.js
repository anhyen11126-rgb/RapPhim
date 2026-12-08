import mongoose from 'mongoose';
import statisticsService from '../services/statisticsService.js';
import Expense, { DIRECT_MOVIE_EXPENSE_TYPES, EXPENSE_CATEGORY_LABELS } from '../models/Expense.js';
import PlannedExpense from '../models/PlannedExpense.js';
import { getFilmBusinessRevision } from '../services/filmBusinessConfigService.js';
import {
  getVietnamParts,
  parseDateFilter,
  CINEMA_OPERATION_START,
  CINEMA_OPERATION_START_YEAR,
  CINEMA_OPERATION_START_MONTH,
} from '../utils/statisticsUtils.js';

function expenseModel(req) {
  if (req.query.basis == null || req.query.basis === 'ACTUAL') return Expense;
  if (req.query.basis === 'PLANNED') return PlannedExpense;
  return null;
}

function invalidBasis(res) {
  return res.status(400).json({ success: false, message: 'Nguồn chi phí không hợp lệ.' });
}

/**
 * Lấy danh sách khoản chi phí (có lọc theo kỳ thời gian, tháng, năm, phim, phòng, phân loại)
 */
export const getExpenses = async (req, res) => {
  try {
    const model = expenseModel(req);
    if (!model) return invalidBasis(res);
    const {
      timeRange,
      customStart,
      customEnd,
      month,
      year,
      type,
      search = '',
      page = 1,
      limit = 50,
    } = req.query;

    const officialStart=(await getFilmBusinessRevision())?.model?.officialStart;
    const query = officialStart?{date:{$gte:new Date(officialStart+'T00:00:00+07:00')}}:{};
    const period = timeRange || (month && year)
      ? parseDateFilter({ ...req.query, timeRange: timeRange || 'by_month', customStart, customEnd, month, year, officialStart })
      : null;
    if (period) {
      query.date = { $gte: period.start, $lte: period.end };
    } else {
      if (month && Number(month) > 0) query.month = Number(month);
      if (year && Number(year) > 0) query.year = Number(year);
    }

    const { match } = await statisticsService.buildShowtimeFilter(req.query);
    let entries = period ? await statisticsService.findExpensesInPeriod({
      start: period.start, end: period.end, match, model,
    }) : null;
    if (entries) {
      query._id = { $in: entries.map(entry => entry._id) };
    } else {
      const { _id: showtimeId, ...entityMatch } = match;
      Object.assign(query, entityMatch);
      if (showtimeId) {
        entries = statisticsService.scopeExpenses(await statisticsService.loadExpenseAllocation({ model }), match);
        query._id = { $in: entries.map(entry => entry._id) };
      }
    }
    if (type && type !== 'ALL') {
      query.type = type;
    }
    if (search && search.trim().length > 0) {
      const searchCond = [
        { title: { $regex: search.trim(), $options: 'i' } },
        { costCode: { $regex: search.trim(), $options: 'i' } },
        { notes: { $regex: search.trim(), $options: 'i' } },
      ];
      query.$or = searchCond;
    }

    const total = await model.countDocuments(query);
    const skip = (Number(page) - 1) * Number(limit);

    const rawItems = await model.find(query)
      .populate('movieId', 'title poster posterUrl')
      .populate('roomId', 'roomNumber name shortName roomType')
      .populate('cinemaId', 'name')
      .sort({ date: -1, createdAt: -1 })
      .skip(skip)
      .limit(Number(limit))
      .lean();

    const scopedAmounts = new Map((entries ?? []).map(entry => [String(entry._id), entry.amount]));
    const items = rawItems.map((item) => ({
      ...item,
      id: item._id.toString(),
      scopedAmount: scopedAmounts.get(String(item._id)) ?? item.amount,
      categoryLabel: EXPENSE_CATEGORY_LABELS[item.type] || item.type,
      isDirectMovieCost: Boolean(item.movieId) || DIRECT_MOVIE_EXPENSE_TYPES.includes(item.type),
    }));

    const aggregateSummary = await model.aggregate([
      { $match: query },
      {
        $group: {
          _id: null,
          totalAmount: { $sum: '$amount' },
          directAmount: {
            $sum: {
              $cond: [
                {
                  $or: [
                    { $in: ['$type', DIRECT_MOVIE_EXPENSE_TYPES] },
                    { $ne: [{ $ifNull: ['$movieId', null] }, null] },
                  ],
                },
                '$amount',
                0,
              ],
            },
          },
          sharedAmount: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $not: [{ $in: ['$type', DIRECT_MOVIE_EXPENSE_TYPES] }] },
                    { $eq: [{ $ifNull: ['$movieId', null] }, null] },
                  ],
                },
                '$amount',
                0,
              ],
            },
          },
        },
      },
    ]);

    const summary = aggregateSummary[0] || { totalAmount: 0, directAmount: 0, sharedAmount: 0 };
    let allocatedSummary = null;
    if (entries) {
      const selected = entries.filter((entry) =>
        (!query.type || entry.type === query.type) &&
        (!search.trim() || [entry.title, entry.costCode, entry.notes].some(
          (value) => String(value || '').toLowerCase().includes(search.trim().toLowerCase())
        ))
      );
      allocatedSummary = {
        totalAmount: selected.reduce((sum, entry) => sum + entry.amount, 0),
        directMovieAmount: selected.filter((entry) => entry.kind === 'DIRECT_MOVIE')
          .reduce((sum, entry) => sum + entry.amount, 0),
        directRoomAmount: selected.filter((entry) => entry.kind === 'DIRECT_ROOM')
          .reduce((sum, entry) => sum + entry.amount, 0),
        sharedAmount: selected.filter((entry) => entry.kind === 'SHARED')
          .reduce((sum, entry) => sum + entry.amount, 0),
        unallocatedAmount: selected.reduce((sum, entry) => sum + entry.unallocatedAmount, 0),
        hasExpenseData: selected.length > 0,
      };
    }

    res.json({
      success: true,
      data: {
        items,
        total,
        page: Number(page),
        totalPages: Math.ceil(total / Number(limit)) || 1,
        summary,
        allocatedSummary,
      },
    });
  } catch (error) {
    const statusCode =
      error?.statusCode ||
      (error?.name === 'StatisticsPeriodValidationError' ? 400 : 500);
    if (statusCode >= 500) {
      console.error('Lỗi khi lấy danh sách chi phí:', error);
    }
    res.status(statusCode).json({
      success: false,
      code: error?.code || (statusCode === 400 ? 'VALIDATION_ERROR' : 'SERVER_ERROR'),
      message: error?.message || 'Lỗi nạp danh sách chi phí',
      error: error?.message,
    });
  }
};

export const createExpense = async (req, res) => {
  try {
    const model = expenseModel(req);
    if (!model) return invalidBasis(res);
    const {
      title,
      type,
      amount,
      movieId,
      roomId,
      cinemaId,
      date,
      month: reqMonth,
      year: reqYear,
      notes,
    } = req.body;

    if (!title || !title.trim()) {
      return res.status(400).json({ success: false, message: 'Tên khoản chi không được để trống' });
    }
    if (!type) {
      return res.status(400).json({ success: false, message: 'Vui lòng chọn loại chi phí' });
    }
    if (amount == null || Number.isNaN(Number(amount)) || Number(amount) < 0) {
      return res.status(400).json({ success: false, message: 'Số tiền chi phí không hợp lệ' });
    }

    const expenseDate = date ? new Date(date) : new Date();
    const vnParts = getVietnamParts(expenseDate);
    const month = model === PlannedExpense || !reqMonth ? vnParts.month : Number(reqMonth);
    const year = model === PlannedExpense || !reqYear ? vnParts.year : Number(reqYear);

    if (
      year < CINEMA_OPERATION_START_YEAR ||
      (year === CINEMA_OPERATION_START_YEAR && month < CINEMA_OPERATION_START_MONTH) ||
      expenseDate.getTime() < CINEMA_OPERATION_START.getTime()
    ) {
      return res.status(400).json({
        success: false,
        code: 'PERIOD_BEFORE_OPERATION_START',
        message:
          "Rạp D'AVENOR CINEMA bắt đầu hoạt động từ ngày 01/11/2026. Không thể ghi nhận chi phí trước thời điểm vận hành.",
      });
    }

    // Tạo mã chi phí tự động không trùng lặp: CP-YYYYMM-XXXX
    const count = await model.countDocuments({ month, year });
    const randSuffix = String(Date.now()).slice(-3);
    const prefix = model === PlannedExpense ? 'DK' : 'CP';
    const costCode = `${prefix}-${year}${String(month).padStart(2, '0')}-${String(count + 1).padStart(3, '0')}${randSuffix}`;

    const newExpense = new model({
      costCode,
      title: title.trim(),
      type,
      amount: Number(amount),
      movieId:
        movieId && movieId !== 'ALL' && mongoose.Types.ObjectId.isValid(movieId)
          ? new mongoose.Types.ObjectId(movieId)
          : null,
      roomId:
        roomId && roomId !== 'ALL' && mongoose.Types.ObjectId.isValid(roomId)
          ? new mongoose.Types.ObjectId(roomId)
          : null,
      cinemaId:
        cinemaId && cinemaId !== 'ALL' && mongoose.Types.ObjectId.isValid(cinemaId)
          ? new mongoose.Types.ObjectId(cinemaId)
          : null,
      date: expenseDate,
      month,
      year,
      notes: notes ? notes.trim() : '',
    });

    await newExpense.save();
    const populated = await model.findById(newExpense._id)
      .populate('movieId', 'title poster posterUrl')
      .populate('roomId', 'roomNumber name shortName roomType')
      .lean();

    res.status(201).json({
      success: true,
      message: 'Tạo khoản chi phí thành công',
      data: {
        ...populated,
        id: populated._id.toString(),
        categoryLabel: EXPENSE_CATEGORY_LABELS[populated.type] || populated.type,
      },
    });
  } catch (error) {
    console.error('Lỗi khi tạo chi phí:', error);
    res.status(500).json({ success: false, message: 'Lỗi tạo chi phí', error: error.message });
  }
};

export const updateExpense = async (req, res) => {
  try {
    const model = expenseModel(req);
    if (!model) return invalidBasis(res);
    const { id } = req.params;
    const {
      title,
      type,
      amount,
      movieId,
      roomId,
      cinemaId,
      date,
      month: reqMonth,
      year: reqYear,
      notes,
    } = req.body;

    const expense = await model.findById(id);
    if (!expense) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy khoản chi phí' });
    }

    if (title != null) expense.title = title.trim();
    if (type != null) expense.type = type;
    if (amount != null) expense.amount = Number(amount);
    if (notes != null) expense.notes = notes.trim();

    if (movieId !== undefined) {
      expense.movieId =
        movieId && movieId !== 'ALL' && mongoose.Types.ObjectId.isValid(movieId)
          ? new mongoose.Types.ObjectId(movieId)
          : null;
    }
    if (roomId !== undefined) {
      expense.roomId =
        roomId && roomId !== 'ALL' && mongoose.Types.ObjectId.isValid(roomId)
          ? new mongoose.Types.ObjectId(roomId)
          : null;
    }
    if (cinemaId !== undefined) {
      expense.cinemaId =
        cinemaId && cinemaId !== 'ALL' && mongoose.Types.ObjectId.isValid(cinemaId)
          ? new mongoose.Types.ObjectId(cinemaId)
          : null;
    }

    if (date) {
      expense.date = new Date(date);
    }
    if (date || model === PlannedExpense) {
      const vnParts = getVietnamParts(expense.date);
      expense.month = model === PlannedExpense || !reqMonth ? vnParts.month : Number(reqMonth);
      expense.year = model === PlannedExpense || !reqYear ? vnParts.year : Number(reqYear);
    } else {
      if (reqMonth) expense.month = Number(reqMonth);
      if (reqYear) expense.year = Number(reqYear);
    }

    if (
      expense.year < CINEMA_OPERATION_START_YEAR ||
      (expense.year === CINEMA_OPERATION_START_YEAR &&
        expense.month < CINEMA_OPERATION_START_MONTH) ||
      expense.date.getTime() < CINEMA_OPERATION_START.getTime()
    ) {
      return res.status(400).json({
        success: false,
        code: 'PERIOD_BEFORE_OPERATION_START',
        message:
          "Rạp D'AVENOR CINEMA bắt đầu hoạt động từ ngày 01/11/2026. Không thể cập nhật chi phí về trước thời điểm vận hành.",
      });
    }

    await expense.save();
    const populated = await model.findById(expense._id)
      .populate('movieId', 'title poster posterUrl')
      .populate('roomId', 'roomNumber name shortName roomType')
      .lean();

    res.json({
      success: true,
      message: 'Cập nhật khoản chi phí thành công',
      data: {
        ...populated,
        id: populated._id.toString(),
        categoryLabel: EXPENSE_CATEGORY_LABELS[populated.type] || populated.type,
      },
    });
  } catch (error) {
    console.error('Lỗi cập nhật chi phí:', error);
    res.status(500).json({ success: false, message: 'Lỗi cập nhật chi phí', error: error.message });
  }
};

export const deleteExpense = async (req, res) => {
  try {
    const model = expenseModel(req);
    if (!model) return invalidBasis(res);
    const { id } = req.params;
    const deleted = await model.findByIdAndDelete(id);
    if (!deleted) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy khoản chi phí cần xóa' });
    }

    res.json({
      success: true,
      message: 'Đã xóa khoản chi phí thành công',
    });
  } catch (error) {
    console.error('Lỗi xóa chi phí:', error);
    res.status(500).json({ success: false, message: 'Lỗi xóa chi phí', error: error.message });
  }
};
