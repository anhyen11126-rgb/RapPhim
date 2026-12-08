import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { getFilmBusinessYearReport, validateFilmBusinessModel } from '../src/services/filmBusinessService.js';
import { getYearFinanceConfiguration } from '../src/services/filmBusinessConfigService.js';

const opening='2026-12-01', previous='2026-11', next='2027-05';
const expectedFee=title=>/dune/i.test(title)?450_000_000
  : /^mai(?:\s|$)/i.test(title)?350_000_000:/deadpool/i.test(title)?650_000_000:null;
const amounts=[450_000_000,350_000_000,650_000_000];
const at=new Date(opening+'T00:00:00+07:00');
const actor=new mongoose.Types.ObjectId('000000000000000000000000');
const canonical=value=>mongoose.mongo.BSON.EJSON.stringify(value);
const digest=value=>createHash('sha256').update(value).digest('hex');

export async function previewOpening(db, session){
  const options={session};
  const revision=await db.collection('filmbusinessrevisions').findOne({}, {...options,sort:{_id:-1}});
  assert(revision?.model);
  assert.equal(revision.model.operationStart,'2026-11-25','Opening configuration differs from the approved baseline');
  assert(revision.model.officialStart==null);
  const old=revision.model.films.filter(film=>film.month===previous);
  assert.deepEqual(old.map(film=>film.license).sort(),[...amounts].sort());
  const ids=old.map(film=>new mongoose.Types.ObjectId(film.movieId));
  const movies=await db.collection('movies').find({_id:{$in:ids}},options).sort({_id:1}).toArray();
  assert.equal(movies.length,3);
  assert(movies.every(movie=>old.some(film=>film.movieId===String(movie._id)&&film.license===expectedFee(movie.title))
    &&(movie.releaseMonths??[previous]).every(month=>month===previous)));
  const licenses=await db.collection('movielicenses').find({movieId:{$in:ids},month:{$in:[previous,next]}},options).sort({_id:1}).toArray();
  assert.equal(licenses.length,3);
  for(const fee of licenses)assert(old.some(film=>film.movieId===String(fee.movieId)&&film.license===fee.amount&&fee.month===previous));
  assert(!revision.model.films.some(film=>ids.some(id=>String(id)===film.movieId)&&film.month===next));
  const affectedOfficialSlots=await db.collection('showtimes').countDocuments({movieId:{$in:ids},startTime:{$gte:at}},options);
  assert.equal(affectedOfficialSlots,0,'Existing official showtimes for a moved film require review');
  const account=await db.collection('cinemacashaccounts').findOne({_id:'SIMULATED'},options);
  if(account&&account.start!==opening){
    assert.equal(account.sequence,0,'Cash journal already has entries');
    assert.equal(await db.collection('cinemacashentries').countDocuments({source:'SIMULATED'},options),0);
  }
  return {revision,movies,licenses,account};
}

export async function applyOpening(db,before,session){
  const current=await previewOpening(db,session);
  assert.equal(canonical(current),canonical(before),'Configuration changed after backup');
  const {revision,movies,licenses,account}=current;
  const moved=revision.model.films.filter(film=>film.month===previous);
  const model={...revision.model,operationStart:opening,officialStart:opening,
    films:[...revision.model.films.filter(film=>film.month!==previous),...moved.map(film=>({...film,month:next}))],
    reserves:revision.model.reserves.filter(item=>item.month!==previous),
    roomMonths:revision.model.roomMonths.filter(item=>item.month!==previous),
    plannedSlots:(revision.model.plannedSlots??[]).filter(item=>item.month!==previous)};
  validateFilmBusinessModel(model);
  const now=new Date();
  for(const movie of movies){
    const result=await db.collection('movies').updateOne({_id:movie._id},{
      $set:{releaseDate:new Date(next+'-01T00:00:00+07:00'),releaseEndDate:new Date(next+'-31T23:59:59.999+07:00'),
        releaseMonths:[next],status:'COMING_SOON',updatedAt:now},$inc:{releaseScheduleRevision:1},
    },{session});
    assert.equal(result.modifiedCount,1);
  }
  await db.collection('movielicenses').insertMany(licenses.map(fee=>({
    _id:String(fee.movieId)+'/'+next,movieId:fee.movieId,month:next,amount:fee.amount,
    updatedBy:actor,createdAt:now,updatedAt:now,
  })),{session});
  await db.collection('filmbusinessrevisions').insertOne({_id:revision._id+1,model,updatedBy:actor,createdAt:now},{session});
  if(account&&account.start!==opening){
    const result=await db.collection('cinemacashaccounts').updateOne({_id:'SIMULATED',sequence:0,version:account.version},
      {$set:{start:opening,updatedAt:now},$inc:{version:1}},{session});
    assert.equal(result.modifiedCount,1);
  }
  return revision._id+1;
}

async function run(){
  const [mode,file,expected]=process.argv.slice(2);
  assert(['preview','apply'].includes(mode)&&file);
  const env=dotenv.parse(readFileSync(new URL('../.env',import.meta.url)));
  const uri=env.MONGODB_LIVE_URI||env.MONGODB_URI;
  assert.equal(new URL(uri).pathname,'/movietix_db');
  const {configureOptionalDnsServers}=await import('../src/config/db.js');
  configureOptionalDnsServers(env.DNS_SERVERS);
  await mongoose.connect(uri,{autoCreate:false,autoIndex:false,serverSelectionTimeoutMS:8000});
  const db=mongoose.connection.db;
  assert.equal(db.databaseName,'movietix_db');
  try{
    if(mode==='preview'){
      const before=await previewOpening(db);
      const data=canonical(before);
      writeFileSync(file,data,{flag:'wx'});
      assert.equal(canonical(mongoose.mongo.BSON.EJSON.parse(readFileSync(file,'utf8'))),data);
      console.log(JSON.stringify({hash:digest(data),revision:before.revision._id,movies:before.movies.map(movie=>movie.title),
        oldLicenses:before.licenses.map(fee=>fee.amount),hasCashAccount:!!before.account,
        novemberShowtimes:await db.collection('showtimes').countDocuments({startTime:{$gte:new Date(previous+'-01T00:00:00+07:00'),$lt:at}})}));
    }else{
      const bytes=readFileSync(file,'utf8');
      assert.equal(digest(bytes),expected);
      const before=mongoose.mongo.BSON.EJSON.parse(bytes);
      let revision;
      await mongoose.connection.transaction(async session=>{revision=await applyOpening(db,before,session);},
        {readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
      const result=await db.collection('filmbusinessrevisions').findOne({_id:revision});
      assert.equal(result.model.officialStart,opening);
      const ids=before.movies.map(movie=>movie._id);
      const movies=await db.collection('movies').find({_id:{$in:ids}}).sort({_id:1}).toArray();
      for(const [index,movie] of movies.entries()){
        assert.deepEqual(movie.releaseMonths,[next]);
        assert.equal(movie.poster,before.movies[index].poster);
        assert.equal(movie.posterUrl,before.movies[index].posterUrl);
      }
      assert.equal(await db.collection('showtimes').countDocuments({movieId:{$in:ids},startTime:{$gte:at}}),0);
      const account=await db.collection('cinemacashaccounts').findOne({_id:'SIMULATED'});
      if(before.account){
        assert.equal(account.start,opening);
        for(const key of ['operating','reserve','monthlyBudget','sequence'])assert.equal(account[key],before.account[key]);
      }
      const config=await getYearFinanceConfiguration(2026);
      const comparison=await Promise.all([11,12].map(async month=>{
        const report=await getFilmBusinessYearReport({year:2026,...config,respectPeriod:true,filters:{year:2026,month,timeRange:'by_month'}});
        const {revenue,cost,profit}=report.summary.model.SIMULATED;
        return {month,revenue,cost,profit};
      }));
      assert.equal(comparison[0].revenue,0);
      assert.equal(comparison[0].cost,null);
      console.log(JSON.stringify({revision,opening,mayRights:result.model.films.filter(film=>film.month===next)
        .reduce((sum,film)=>sum+film.license,0),officialSlotsForMovedFilms:0,cashStart:account?.start,comparison}));
    }
  }finally{await mongoose.disconnect();}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await run();
