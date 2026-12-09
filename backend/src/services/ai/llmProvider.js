// Server-side only. Requests contain bounded public vocabulary or backend-defined choices.
export function providerConfig(env = process.env) {
  const provider = env.AVEN_LLM_PROVIDER || 'gemini';
  const key = env.GEMINI_API_KEY?.trim();
  const model = env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite';
  if (provider !== 'gemini' || !key || key.startsWith('your_') ||
      !/^[a-zA-Z0-9._-]{1,100}$/.test(model)) return null;
  return { provider, key, model };
}

let minuteWindow;
let dayWindow;
function reserveCustomerRequest(now = new Date()) {
  const minute = Math.floor(now.getTime() / 60_000);
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(now);
  if (minuteWindow?.id !== minute) minuteWindow = { id: minute, count: 0 };
  if (dayWindow?.id !== day) dayWindow = { id: day, count: 0 };
  const limit = (name, fallback) => {
    const parsed = Number(process.env[name]);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
  };
  if (minuteWindow.count >= limit('AVEN_AI_REQUESTS_PER_MINUTE', 8) ||
      dayWindow.count >= limit('AVEN_AI_REQUESTS_PER_DAY', 150)) return false;
  minuteWindow.count += 1;
  dayWindow.count += 1;
  return true;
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
      if (customerBudget && !reserveCustomerRequest()) {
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
