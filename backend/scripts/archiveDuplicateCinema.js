import 'dotenv/config';
import { MongoClient, ObjectId } from 'mongodb';
import { configureOptionalDnsServers } from '../src/config/db.js';

const canonicalId = new ObjectId('6aecb03919dd0ede75638b6e');
const aliasId = new ObjectId('6b06680eb145ba9b1f1ccfbc');
const modes = process.argv.slice(2).filter(arg => arg !== '--external-integrations-verified');
const mode = modes[0] || '--check';
if (modes.length > 1 || !['--check', '--apply', '--rollback'].includes(mode)) {
  throw new Error('Use --check, --apply or --rollback.');
}
if (mode === '--apply' && !process.argv.includes('--external-integrations-verified')) {
  throw new Error('External integrations must be verified before applying the archive.');
}

configureOptionalDnsServers();
const client = new MongoClient(process.env.MONGODB_LIVE_URI, { serverSelectionTimeoutMS: 8000 });
try {
  await client.connect();
  const db = client.db('movietix_db');
  const cinemas = db.collection('cinemas');
  const [primary, alias] = await Promise.all([
    cinemas.findOne({ _id: canonicalId }), cinemas.findOne({ _id: aliasId }),
  ]);
  if (!primary?.isFlagship || primary.archivedAt || !alias || alias.isFlagship
    || alias.name !== primary.name || alias.city !== primary.city) {
    throw new Error('The expected primary and duplicate cinema no longer match.');
  }

  const aliasKey = String(aliasId);
  function referencesAlias(value) {
    if (typeof value === 'string') return value.includes(aliasKey) || Boolean(alias.slug && value.includes(alias.slug));
    if (value?._bsontype === 'ObjectId') return String(value) === aliasKey;
    if (!value || typeof value !== 'object' || value instanceof Date || ArrayBuffer.isView(value)) return false;
    return Object.values(value).some(referencesAlias);
  }
  const references = [];
  const backupName = 'cinema_archive_backups';
  for (const { name } of await db.listCollections({}, { nameOnly: true }).toArray()) {
    if (name === backupName || name.startsWith('system.')) continue;
    for await (const doc of db.collection(name).find().batchSize(2000)) {
      if (name === 'cinemas' && doc._id.equals(aliasId)) continue;
      if (referencesAlias(doc)) {
        references.push(name);
        break;
      }
    }
  }
  const rooms = await db.collection('rooms').countDocuments({ cinemaId: canonicalId });
  const showtimes = await db.collection('showtimes').countDocuments({ cinemaId: canonicalId });
  console.log(JSON.stringify({ primary: String(canonicalId), alias: aliasKey, archived: Boolean(alias.archivedAt), rooms, showtimes, references }));
  if (mode === '--apply' && (references.length || rooms !== 9)) throw new Error('Cinema preflight failed.');

  if (mode !== '--check') {
    const backups = db.collection(backupName);
    await client.withSession(session => session.withTransaction(async () => {
      const current = await cinemas.findOne({ _id: aliasId, isFlagship: false }, { session });
      if (!current) throw new Error('Duplicate cinema changed since preflight.');
      if (mode === '--apply') {
        if (current.archivedAt) throw new Error('Duplicate cinema is already archived.');
        if (current.updatedAt?.getTime() !== alias.updatedAt?.getTime()) throw new Error('Duplicate cinema changed since preflight.');
        const archivedAt = new Date();
        const { insertedId } = await backups.insertOne({ cinemaId: aliasId, original: current, archivedAt }, { session });
        await cinemas.updateOne({ _id: aliasId }, {
          $set: { archivedAt, canonicalCinemaId: canonicalId, archiveBackupId: insertedId },
        }, { session });
      } else {
        if (!current.archivedAt || !current.archiveBackupId) throw new Error('No archive to roll back.');
        const backup = await backups.findOne({ _id: current.archiveBackupId, cinemaId: aliasId }, { session });
        if (!backup) throw new Error('Archive backup is missing.');
        const fields = ['archivedAt', 'canonicalCinemaId', 'archiveBackupId'];
        const set = {};
        const unset = {};
        for (const field of fields) {
          if (Object.hasOwn(backup.original, field)) set[field] = backup.original[field];
          else unset[field] = '';
        }
        await cinemas.updateOne({ _id: aliasId }, {
          ...(Object.keys(set).length ? { $set: set } : {}),
          ...(Object.keys(unset).length ? { $unset: unset } : {}),
        }, { session });
      }
    }));
    console.log(mode === '--apply' ? 'Cinema archived and backed up.' : 'Cinema archive rolled back.');
  }
} finally {
  await client.close();
}
