// Server-side only. Requests contain bounded public vocabulary or backend-defined choices.
export function providerConfig(env = process.env) {
  const provider = env.AVEN_LLM_PROVIDER || 'gemini';
  const key = env.GEMINI_API_KEY?.trim();
  const model = env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite';
  if (provider !== 'gemini' || !key || key.startsWith('your_') ||
      !/^[a-zA-Z0-9._-]{1,100}$/.test(model)) return null;
  return { provider, key, model };
}

const customerWindows = new Map();
function reserveCustomerRequest(provider = 'gemini', now = new Date()) {
  const window = customerWindows.get(provider) || {};
  customerWindows.set(provider, window);
  if (window.retryAt > now.getTime()) return false;
  const minute = Math.floor(now.getTime() / 60_000);
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(now);
  if (window.minute?.id !== minute) window.minute = { id: minute, count: 0 };
  if (window.day?.id !== day) window.day = { id: day, count: 0 };
  const limit = (name, fallback) => {
    const parsed = Number(process.env[name]);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
  };
  if (window.minute.count >= limit('AVEN_AI_REQUESTS_PER_MINUTE', 5) ||
      window.day.count >= limit('AVEN_AI_REQUESTS_PER_DAY', 150)) return false;
  window.minute.count += 1;
  window.day.count += 1;
  return true;
}

export function customerProviderConfigs(env = process.env) {
  if ((env.AVEN_LLM_PROVIDER || 'gemini') !== 'gemini') return [];
  const primary = providerConfig(env);
  const key = env.GROQ_API_KEY?.trim();
  const model = env.GROQ_MODEL?.trim() || 'openai/gpt-oss-20b';
  const fallback = key && !key.startsWith('your_') && /^[a-zA-Z0-9._/-]{1,100}$/.test(model)
    ? { provider: 'groq', key, model } : null;
  return [primary, fallback].filter(Boolean);
}

export async function requestCustomerTool(instructions, input, tool, validate, {
  configs = customerProviderConfigs(), transport = fetch, timeoutMs = 4_500, validationDetails = false,
} = {}) {
  const attempts = [];
  for (const { provider, model, key } of configs) {
    if (!reserveCustomerRequest(provider)) continue;
    const gemini = provider === 'gemini';
    const url = gemini ? `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent` :
      'https://api.groq.com/openai/v1/chat/completions';
    const { name, description, parameters } = tool;
    const groqJson = !gemini && tool.groqJson === true;
    const formatInstructions = gemini || !tool.groqInstructions ? '' : '\n' + tool.groqInstructions;
    const toolInstructions = `Call the ${name} function exactly once. Put the complete decision in its arguments. Do not write a standalone answer or call any other function.\n${instructions}${formatInstructions}`;
    const groqParameters = gemini || groqJson ? null : JSON.parse(JSON.stringify({
      ...parameters, properties: tool.groqSchema ? tool.groqSchema(parameters.properties) : parameters.properties,
    }, (field, value) => {
      if (field === 'required' || field === 'additionalProperties') return undefined;
      if (!Array.isArray(value?.enum)) return value;
      const { enum: allowed, ...schema } = value;
      return { ...schema, description: [schema.description, 'Allowed: ' + allowed.join(', ')].filter(Boolean).join(' ') };
    }));
    const headers = gemini ? { 'x-goog-api-key': key } : { Authorization: 'Bearer ' + key };
    const body = gemini ? {
      systemInstruction: { parts: [{ text: toolInstructions }] },
      contents: [{ role: 'user', parts: [{ text: input }] }],
      tools: [{ functionDeclarations: [{ name, description, parametersJsonSchema: parameters }] }],
      toolConfig: { functionCallingConfig: { mode: 'ANY', allowedFunctionNames: [name] } },
      generationConfig: { maxOutputTokens: 700, ...(/^gemini-3\.[156]-flash(?:-lite)?$/.test(model) && { thinkingConfig: { thinkingLevel: 'minimal' } }) },
    } : {
      model, messages: [{ role: 'system', content: groqJson
        ? `Return exactly one JSON object with keys "tool" and "arguments". Set "tool" to "${name}". Put the decision in "arguments" using this schema: ${JSON.stringify(parameters)}.\n${instructions}`
        : toolInstructions }, { role: 'user', content: input }],
      ...(groqJson ? { response_format:{ type:'json_object' }, temperature:0 } : {
        tools: [{ type: 'function', function: { name, description, parameters: { ...groqParameters, required: ['intents'] } } }],
        tool_choice: 'required', parallel_tool_calls: false,
      }),
      max_completion_tokens: 650,
      ...(/^openai\/gpt-oss-/.test(model) && { reasoning_effort: 'low' }),
    };
    const start = performance.now();
    const attempt = { provider, model };
    attempts.push(attempt);
    try {
      const response = await transport(url, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
      attempt.status = response.status;
      if (response.status === 429) {
        const seconds = Number(response.headers.get('retry-after'));
        customerWindows.get(provider).retryAt = Date.now() + (seconds > 0 ? seconds : 60) * 1000;
      }
      if (!response.ok) {
        if (!gemini && response.status === 400) {
          const problem = await response.json().catch(() => null);
          if (problem?.error?.code === 'tool_use_failed') attempt.error = 'tool_use_failed';
        }
        continue;
      }
      const data = await response.json();
      const tokens = data.usageMetadata?.totalTokenCount ?? data.usage?.total_tokens;
      if (Number.isSafeInteger(tokens)) attempt.tokens = tokens;
      const message = data.choices?.[0]?.message;
      const calls = gemini ? data.candidates?.[0]?.content?.parts?.flatMap(part => part.functionCall ? [part.functionCall] : []) :
        message?.tool_calls?.map(call => call.function);
      const envelope = groqJson && typeof message?.content === 'string' ? JSON.parse(message.content) : null;
      const call = groqJson
        ? envelope?.tool === name && Object.keys(envelope).length === 2 && !calls?.length &&
          { name, args:envelope.arguments }
        : calls?.length === 1 && calls[0];
      if (call?.name !== name) {
        attempt.error = 'missing_tool_call';
        continue;
      }
      const args = gemini || groqJson ? call.args : JSON.parse(call.arguments);
      const verified = validate(args);
      const plan = validationDetails ? verified?.plan : verified;
      if (!plan) {
        attempt.error = 'rejected_plan';
        if (validationDetails && verified?.rejection) attempt.rejection = verified.rejection;
        continue;
      }
      attempt.latencyMs ??= Math.round(performance.now() - start);
      return { plan, provider, model, tool: name, attempts, latencyMs: attempt.latencyMs };
    } catch (error) {
      attempt.error = ['TimeoutError', 'AbortError'].includes(error.name) ? 'timeout' :
        error.name === 'SyntaxError' ? 'invalid_output' : 'transport';
    } finally {
      attempt.latencyMs = Math.round(performance.now() - start);
    }
  }
  return { plan: null, attempts };
}

export async function requestChoice(instructions, input, choices, {
  config = providerConfig(), transport = fetch, timeoutMs = 10_500, maxChoices = 1,
} = {}) {
  if (!config || !choices.length) return null;
  const labelSchema = { type: 'string', enum: choices };
  const choiceSchema = maxChoices === 1 ? labelSchema : { type: 'array', items: labelSchema, maxItems: maxChoices };
  const schema = { type: 'object', properties: { choice: choiceSchema },
    required: ['choice'], additionalProperties: false };
  const result = await requestStructured(instructions, input, schema, { config, transport, timeoutMs });
  if (!result) return null;
  const parsed = result.value;
  const validChoice = maxChoices === 1 ? choices.includes(parsed?.choice) :
    Array.isArray(parsed?.choice) && parsed.choice.length <= maxChoices && parsed.choice.every(label => choices.includes(label));
  return validChoice && Object.keys(parsed).length === 1 ? { ...result, choice: parsed.choice } : null;
}

export async function requestStructured(instructions, input, schema, {
  config = providerConfig(), transport = fetch, timeoutMs = 10_500, maxTokens = 128, customerBudget = false,
  retryUnavailable = false,
} = {}) {
  if (!config) return null;
  const { provider, model, key } = config;
  const openai = provider === 'openai';
  const url = openai ? 'https://api.openai.com/v1/responses' :
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const headers = openai ? { Authorization: 'Bearer ' + key } : { 'x-goog-api-key': key };
  const body = openai ? { model, instructions, input, store: false, max_output_tokens: 128,
    text: { format: { type: 'json_schema', name: 'selection', strict: true, schema } } } :
    { systemInstruction: { parts: [{ text: instructions }] }, contents: [{ role: 'user', parts: [{ text: input }] }],
      generationConfig: { maxOutputTokens: maxTokens, responseMimeType: 'application/json', responseJsonSchema: schema } };
  const start = performance.now();
  try {
    let response;
    let attempts = 0;
    do {
      if (customerBudget && !reserveCustomerRequest(provider)) {
        console.info('[AVEN AI fallback]', { reason: 'local_request_budget' });
        return null;
      }
      attempts += 1;
      const remaining = Math.max(1, Math.floor(timeoutMs - (performance.now() - start)));
      response = await transport(url, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify(body), signal: AbortSignal.timeout(remaining) });
    } while (retryUnavailable && attempts === 1 && response.status === 503 && performance.now() - start < timeoutMs - 1000);
    if (!response.ok) {
      if (customerBudget) console.info('[AVEN AI fallback]', { reason: 'provider_http', status: response.status });
      return null;
    }
    const data = await response.json();
    const raw = openai ? data.output?.flatMap(item => item.content || []).find(p => p.type === 'output_text')?.text :
      data.candidates?.[0]?.content?.parts?.find(p => p.text && !p.thought)?.text;
    const parsed = JSON.parse(raw);
    const tokens = data.usage?.total_tokens ?? data.usageMetadata?.totalTokenCount;
    const latencyMs = Math.round(performance.now() - start);
    console.info('[AVEN AI]', { provider, model, latencyMs, tokens: Number.isSafeInteger(tokens) ? tokens : null });
    return { value: parsed, provider, model, latencyMs, attempts,
      tokens: Number.isSafeInteger(tokens) ? tokens : null };
  } catch (error) {
    if (customerBudget) console.info('[AVEN AI fallback]', {
      reason: error.name === 'TimeoutError' || error.name === 'AbortError' ? 'timeout' :
        error.name === 'SyntaxError' ? 'invalid_output' : 'transport',
    });
    return null;
  }
}
