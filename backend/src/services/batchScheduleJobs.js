import crypto from 'node:crypto';
import mongoose from 'mongoose';

const requestIdPattern = /^[0-9a-f-]{36}$/i;
const jobs = () => mongoose.connection.db.collection('showtime_batch_jobs');

export async function finishBatchJob(job, result, session) {
  if (!job) return;
  const updated = await jobs().updateOne({ _id: job._id, lease: job.lease, state: 'PROCESSING' },
    { $set: { state: 'COMMITTED', result, finishedAt: new Date() } }, { session });
  if (updated.modifiedCount !== 1) throw new Error('Batch job lease was lost');
}

const publicState = job => ({ state: job.state, result: job.result, error: job.error });

export async function getBatchScheduleJob(req, res, next) {
  try {
    if (!requestIdPattern.test(req.params.requestId)) return res.sendStatus(400);
    const job = await jobs().findOne({ _id: req.params.requestId, owner: String(req.admin._id) });
    if (!job) return res.sendStatus(404);
    return res.json(publicState(job));
  } catch (error) { return next(error); }
}

export async function queueBatchSchedule(req, res, execute) {
  const { requestId, ...body } = req.body;
  if (typeof requestId !== 'string' || !requestIdPattern.test(requestId)) return res.sendStatus(400);
  const _id = requestId;
  const owner = String(req.admin._id);
  const fingerprint = crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex');
  const lease = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + 10 * 60_000);
  let accepted = false;
  try {
    await jobs().insertOne({ _id, owner, fingerprint, lease, expiresAt, state: 'PROCESSING' });
    accepted = true;
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
  if (!accepted) {
    const old = await jobs().findOne({ _id });
    if (old.owner !== owner) return res.sendStatus(404);
    if (old.fingerprint !== fingerprint) return res.status(409).json({ message: 'Mã xác nhận đã được dùng với dữ liệu khác.' });
    if (old.state !== 'PROCESSING' || old.expiresAt > new Date()) return res.status(202).json(publicState(old));
    const result = await jobs().updateOne({ _id, state: 'PROCESSING', lease: old.lease },
      { $set: { lease, expiresAt } });
    if (!result.modifiedCount) return res.status(202).json({ state: 'PROCESSING' });
  }
  res.status(202).json({ state: 'PROCESSING' });

  const saveFailure = async (status, error) => {
    await jobs().updateOne({ _id, lease, state: 'PROCESSING' },
      { $set: { state: 'FAILED', error: { status, ...error }, finishedAt: new Date() } });
  };
  const reply = {
    statusCode: 200,
    status(status) { this.statusCode = status; return this; },
    async json(payload) {
      if (this.statusCode >= 400) await saveFailure(this.statusCode, payload);
    },
  };
  void execute({ body, admin: req.admin, batchJob: { _id, lease } }, reply)
    .catch(() => console.warn('Không ghi được trạng thái tạo lịch. Có thể đối soát lại bằng mã xác nhận.'));
}
