import assert from 'node:assert/strict';
import test from 'node:test';
import { appendPublicConversation, buildDurableContinuation, restoreConversation } from '../src/services/ai/conversationState.js';
import { understandTurn } from '../src/services/ai/semanticTurn.js';
import { validateAndSanitizeInput } from '../src/services/ai/intentService.js';

test('a durable AVEN continuation preserves independent visit drafts and both sides of recent dialogue',()=>{
  const state={lastDisplayedMovieIds:['film-a','film-b'],concessionDraft:[{id:'item',quantity:2}],
    visitExploration:{party:4},visitInquiry:{showtimeId:'slot'},privateReference:'THIRD_PARTY',
    visit:{movieId:'film-b',conditions:{party:2},conversation:{viewerTaste:{moods:['tired']}}},untrusted:'discard'};
  let history=[];
  for(let i=0;i<8;i++) history=appendPublicConversation(history,'Question '+i,{reply:'Answer '+i,intent:'SHOWTIME_SEARCH',
    source:'DATABASE_RAG',movieCards:[{movieId:'film-b',showtimes:[{showtimeId:'slot'}]}]},{});
  const saved=buildDurableContinuation(state,history);
  const restored=restoreConversation(saved);
  assert.equal(saved.history.length,12);
  assert.equal(saved.history[0].text,'Question 2');
  assert.deepEqual(saved.history.at(-1).references,[{movieId:'film-b',showtimeIds:['slot']}]);
  assert.deepEqual(restored.lastDisplayedMovieIds,state.lastDisplayedMovieIds);
  assert.deepEqual(restored.concessionDraft,state.concessionDraft);
  assert.deepEqual(restored.visitExploration,state.visitExploration);
  assert.deepEqual(restored.visitInquiry,state.visitInquiry);
  assert.equal(restored.privateReference,'THIRD_PARTY');
  assert.equal(restored.untrusted,undefined);
});

test('private lookups and credentials never enter the public dialogue window',()=>{
  const history=[{sender:'bot',text:'A public answer'}];
  assert.deepEqual(appendPublicConversation(history,'My ticket details',{
    reply:'Private data',intent:'BOOKING_LOOKUP',source:'BOOKING_AUTH_LOOKUP',
  },{}),history);
  assert.deepEqual(appendPublicConversation(history,'Password: example123456',{
    reply:'Got it',intent:'GENERAL_CHAT',source:'DATABASE_RAG',
  },{}),history);
});

test('Gemini and Groq receive bounded public transcript and verified screening references through the same interpreter',async t=>{
  const id='a'.repeat(24), slot='b'.repeat(24);
  const env={AVEN_LLM_PROVIDER:'gemini',GEMINI_API_KEY:'fixture-gemini',GROQ_API_KEY:'fixture-groq'};
  const before=Object.fromEntries(Object.keys(env).map(key=>[key,process.env[key]]));
  Object.assign(process.env,env);
  t.after(()=>{for(const [key,value] of Object.entries(before)) value===undefined ? delete process.env[key] : process.env[key]=value;});
  const captured=[];
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    const body=JSON.parse(options.body);
    captured.push({host:new URL(url).hostname,input:JSON.parse(body.contents?.[0].parts[0].text || body.messages.at(-1).content)});
    return new Response('{}',{status:503});
  });
  const history=Array.from({length:12},(_,i)=>({sender:i%2?'bot':'user',text:(i%2?'Assistant ':'Customer ')+i}));
  history[11].references=[{movieId:id,showtimeIds:[slot]}];
  const {safeHistory}=validateAndSanitizeInput('Of those films, which would suit me?',history,{});
  await understandTurn('Of those films, which would suit me?',safeHistory,{}, {lastDisplayedMovieIds:[id],visit:{conditions:{party:3}},
    movieConversation:{viewerTaste:{moods:['tired']}}},null,[{_id:id,title:'Film from the catalogue',status:'NOW_SHOWING',
      description:'Verified public summary',showtimes:[{showtimeId:slot,bookingLink:'/booking/'+slot,dateKey:'2026-12-15',time:'16:00',roomType:'Dolby Atmos'}],
  }],{aiFirst:true,language:'en',retrievalLimit:0});
  assert.deepEqual(captured.map(row=>row.host),['generativelanguage.googleapis.com','api.groq.com']);
  for(const {input} of captured) {
    assert.deepEqual(input.previous.map(turn=>turn.text),['Customer 8','Assistant 9','Customer 10','Assistant 11']);
    assert.equal(input.context.party,3);
    assert.deepEqual(input.context.mood,['tired']);
    assert.equal(input.references[0].showtimes[0].time,'16:00');
    assert.equal(input.catalogue[0].synopsis,'Verified public summary');
    assert.doesNotMatch(JSON.stringify(input),new RegExp(`${id}|${slot}`));
  }
});
