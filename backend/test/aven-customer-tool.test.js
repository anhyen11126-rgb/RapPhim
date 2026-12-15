import assert from 'node:assert/strict';
import test from 'node:test';
import { customerProviderConfigs, requestCustomerTool } from '../src/services/ai/llmProvider.js';
import { understandTurn } from '../src/services/ai/semanticTurn.js';

const configs = customerProviderConfigs({ GEMINI_API_KEY: 'test-credential', GROQ_API_KEY: 'test-credential' });
const tool = { name: 'route_public_cinema_request', description: 'Select a verified query', parameters: { type: 'object' } };
const validate = value => value?.intent === 'ROOM_INFO' ? value : null;

test('missing Groq config and disabled AI do not produce a provider', () => {
  assert.deepEqual(customerProviderConfigs({}), []);
  assert.deepEqual(customerProviderConfigs({ AVEN_LLM_PROVIDER: 'offline', GROQ_API_KEY: 'test-credential' }), []);
  assert.deepEqual(configs.map(config => config.provider), ['gemini', 'groq']);
});

test('malformed tool calls fail over, and both providers must pass validation', async () => {
  const result = await requestCustomerTool('Read-only', 'Public question', tool, validate, {
    configs, transport: async url => url.includes('googleapis')
      ? Response.json({ candidates: [{ content: { parts: [{ functionCall: { name: 'write_ticket', args: {} } }] } }] })
      : Response.json({ choices: [{ message: { tool_calls: [{ function: { name: tool.name, arguments: '{"intent":"ROOM_INFO"}' } }] } }] }),
  });
  assert.deepEqual(result.plan, { intent: 'ROOM_INFO' });
  assert.equal(result.provider, 'groq');
  assert.equal(result.attempts.length, 2);
});

test('Gemini quota failure switches to Groq and opens a cooldown without retry', async () => {
  const seen = [];
  const transport = async (url, options) => {
    const gemini = url.includes('googleapis');
    seen.push(gemini ? 'gemini' : 'groq');
    const body = JSON.parse(options.body);
    if (gemini) {
      assert.equal(body.toolConfig.functionCallingConfig.mode, 'ANY');
      return new Response(null, { status: 429, headers: { 'Retry-After': '60' } });
    }
    assert.equal(body.tool_choice, 'required');
    assert.equal(body.tools[0].function.name, tool.name);
    return new Response(null, { status: 503 });
  };
  for (let turn = 0; turn < 2; turn++) {
    const result = await requestCustomerTool('Read-only', 'Public question', tool, validate, { configs, transport });
    assert.equal(result.plan, null);
  }
  assert.deepEqual(seen, ['gemini', 'groq', 'groq']);
});

test('AVEN keeps labeled identity, passwords and OTP out of native tool requests', async t => {
  const old = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-credential';
  t.after(() => {
    if (old === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = old;
  });
  const fetchSpy = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('Private turns must stay local');
  });
  for (const question of ['Mật khẩu của mình là abcdef.', 'OTP 913421, mở vé giúp mình.', 'Email mock@example.test tra vé được không?', 'Số căn cước của mình đây.']) {
    const result = await understandTurn(question, [], {}, {}, null, [], { aiFirst: true });
    assert.equal(result.attempted, false);
  }
  assert.equal(fetchSpy.mock.callCount(), 0);
});

test('Groq JSON proposals still require the exact public tool name and verified arguments', async t => {
  const limit = process.env.AVEN_AI_REQUESTS_PER_MINUTE;
  process.env.AVEN_AI_REQUESTS_PER_MINUTE = '8';
  t.after(() => {
    if (limit === undefined) delete process.env.AVEN_AI_REQUESTS_PER_MINUTE;
    else process.env.AVEN_AI_REQUESTS_PER_MINUTE = limit;
  });
  const groqTool = { ...tool, groqJson:true };
  const groq = configs.filter(config => config.provider === 'groq');
  const ask = value => requestCustomerTool('Read-only', 'Public question', groqTool, validate, {
    configs:groq, transport:async (_url, options) => {
      const request = JSON.parse(options.body);
      assert.deepEqual(request.response_format, {type:'json_object'});
      assert.equal(request.tools,undefined);
      return Response.json({choices:[{message:{content:JSON.stringify(value)}}]});
    },
  });
  const forbidden = await ask({tool:'write_ticket',arguments:{intent:'ROOM_INFO'}});
  assert.equal(forbidden.attempts[0].error,'missing_tool_call');
  const unsafe = await ask({tool:tool.name,arguments:{intent:'BOOKING_LOOKUP'}});
  assert.equal(unsafe.attempts[0].error,'rejected_plan');
  const result = await ask({tool:tool.name,arguments:{intent:'ROOM_INFO'}});
  assert.equal(result.provider,'groq');
  assert.deepEqual(result.plan,{intent:'ROOM_INFO'});
});
