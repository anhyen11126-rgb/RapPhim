import test from 'node:test';
import assert from 'node:assert/strict';
import { providerConfig, requestChoice, requestStructured } from '../src/services/ai/llmProvider.js';

test('Retrying an unavailable provider is bounded and quota errors are not retried', async () => {
  const config = { provider: 'gemini', model: 'fixture', key: 'fixture' };
  const data = { candidates: [{ content: { parts: [{ text: '{"option":"confirmed"}' }] } }] };
  for (const status of [503, 429]) {
    let calls = 0;
    const result = await requestStructured('Read the option', 'cinema', {}, {
      config, retryUnavailable: true, timeoutMs: 2500,
      transport: async () => ++calls === 1 ? new Response(null, { status }) : Response.json(data),
    });
    assert.equal(calls, status === 503 ? 2 : 1);
    assert.equal(result?.value.option, status === 503 ? 'confirmed' : undefined);
  }
});

test('optional providers accept only allowed structured decisions and abort a stalled request', async () => {
  assert.equal(providerConfig({}), null);
  assert.equal(providerConfig({AVEN_LLM_PROVIDER:'openai',OPENAI_API_KEY:'fixture',OPENAI_MODEL:'fixture'}),null);
  for (const provider of ['openai', 'gemini']) {
    const config = { provider, model: 'fixture', key: 'fixture' };
    const raw = JSON.stringify({choice:'MOVIE'});
    const data = provider === 'openai' ? { output:[{content:[{type:'output_text',text:raw}]}],usage:{total_tokens:9} } :
      {candidates:[{content:{parts:[{text:raw}]}}],usageMetadata:{totalTokenCount:9}};
    const run = (transport,choices=['MOVIE']) => requestChoice('Select intent','cinema',choices,{ config,transport,timeoutMs:25 });
    assert.equal((await run(async()=>Response.json(data))).tokens,9);
    assert.equal(await run(async()=>Response.json(data),['OTHER']),null);
    for (const status of [429,503]) {
      let calls=0;
      assert.equal(await run(async()=>{calls++;return new Response(null,{status})}),null);
      assert.equal(calls,1);
    }
    const keepAlive=setTimeout(()=>{},100);
    try {
      assert.equal(await run((url,{signal})=>new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason)))),null);
    } finally { clearTimeout(keepAlive); }
  }
});

test('AVEN routes a model decision through the catalogue and keeps private input local', async t => {
  const {generateChatResponse} = await import('../src/services/aiService.js');
  const old = Object.fromEntries(['AVEN_LLM_PROVIDER','GEMINI_MODEL','GEMINI_API_KEY'].map(key => [key, process.env[key]]));
  Object.assign(process.env, {AVEN_LLM_PROVIDER:'gemini', GEMINI_MODEL:'fixture',GEMINI_API_KEY:'fixture'});
  t.after(() => {
    for (const [key,value] of Object.entries(old)) {
      if (value === undefined) delete process.env[key]; else process.env[key]=value;
    }
  });
  let calls=0;
  let failure;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls++;
    assert.equal(url,'https://generativelanguage.googleapis.com/v1beta/models/fixture:generateContent');
    const body = JSON.parse(options.body);
    assert.doesNotMatch(JSON.stringify(body), /private@example|123456|personal-history/);
    assert.deepEqual(JSON.parse(body.contents[0].parts[0].text), {clientTranscript:[],question:'ghế'});
    if (failure === 'timeout') {
      await new Promise((resolve, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason), {once:true}));
    }
    const respond = value => Response.json({candidates:[{content:{parts:[{text:JSON.stringify(value)}]}}]});
    if (failure === 'bad-facts') return respond({choice:['SEAT_AVAILABILITY'],price:1,freeSeats:9999});
    if (failure) return new Response(null, {status:failure});
    return respond({choice:['SEAT_AVAILABILITY']});
  });
  const result=await generateChatResponse('ghế abc private@example.com 123456',
    [{sender:'bot',text:'personal-history'}], {}, {
      skipLog:true, mockContext:{movies:[],cinemas:[]}, mockAuthUser:null, mockConfig:{isEnabled:true}
    });
  assert.equal(calls,1);
  assert.equal(result.intent,'SEAT_AVAILABILITY');
  for (failure of [429, 503, 'bad-facts', 'timeout']) {
    const previous = calls;
    const fallback = await generateChatResponse('ghế abc', [], {}, {
      skipLog:true, mockContext:{movies:[],cinemas:[]}, mockAuthUser:null, mockConfig:{isEnabled:true}
    });
    assert.equal(calls, previous + 1);
    assert.equal(fallback.intent, 'UNKNOWN');
    assert.equal(fallback.source, 'DATABASE_FALLBACK');
    assert.doesNotMatch(fallback.reply,/Mình là/);
    assert.doesNotMatch(fallback.reply,/9999|1đ/);
    if(process.env.AVEN_CAPTURE==='1' && ['bad-facts','timeout'].includes(failure))
      console.log(JSON.stringify({group:failure==='timeout'?'J':'I',message:'ghế abc',reply:fallback.reply,source:fallback.source}));
  }
});
