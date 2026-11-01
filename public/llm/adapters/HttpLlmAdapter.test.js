const assert = require('node:assert/strict');
const test = require('node:test');
const HttpLlmAdapter = require('./HttpLlmAdapter');

function responseJson(payload, { status = 200, statusText = 'OK', stream = null } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText,
    json: async () => payload,
    text: async () => JSON.stringify(payload),
    body: stream,
  };
}

function streamBody(chunks) {
  let index = 0;
  return {
    getReader() {
      return { read: async () => index < chunks.length ? { done: false, value: new TextEncoder().encode(chunks[index++]) } : { done: true, value: undefined } };
    },
  };
}

test('OpenAI-compatible adapter preserves custom IDs, auth, and token policy', async () => {
  const originalFetch = global.fetch;
  let call;
  global.fetch = async (url, options) => {
    call = { url, options };
    return responseJson({ choices: [{ message: { content: 'done' } }], usage: { prompt_tokens: 2, completion_tokens: 3, total_tokens: 5 } });
  };
  try {
    const result = await new HttpLlmAdapter('openai').complete({
      apiKey: 'secret-key', model: 'custom-gpt-5-compatible', messages: [{ role: 'user', content: 'hi' }], maxTokens: 123,
    });
    const body = JSON.parse(call.options.body);
    assert.equal(call.url, 'https://api.openai.com/v1/chat/completions');
    assert.equal(call.options.headers.Authorization, 'Bearer secret-key');
    assert.equal(body.model, 'custom-gpt-5-compatible');
    assert.equal(body.max_completion_tokens, undefined);
    assert.equal(body.max_tokens, 123);
    assert.equal(result.text, 'done');
    assert.equal(result.usage.totalTokens, 5);
  } finally {
    global.fetch = originalFetch;
  }
});

test('OpenAI streaming normalizes deltas, usage, and tool calls', async () => {
  const originalFetch = global.fetch;
  global.fetch = async (_url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer key');
    return responseJson({}, {
      stream: streamBody([
        'data: {"choices":[{"delta":{"content":"hello "}}]}\n\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call-1","function":{"name":"search_local_context","arguments":"{\\"query\\":\\"roadmap\\"}"}}]}}]}\n\n',
        'data: {"usage":{"prompt_tokens":4,"completion_tokens":2,"total_tokens":6}}\n\n',
        'data: [DONE]\n\n',
      ]),
    });
  };
  try {
    const events = [];
    const result = await new HttpLlmAdapter('xai').stream({ apiKey: 'key', model: 'grok-custom', messages: [{ role: 'user', content: 'hi' }], tools: [{ function: { name: 'search_local_context', parameters: { type: 'object' } } }] }, (event) => events.push(event));
    assert.equal(result.text, 'hello');
    assert.equal(result.toolCalls[0].name, 'search_local_context');
    assert.deepEqual(result.toolCalls[0].arguments, { query: 'roadmap' });
    assert.equal(events.find((event) => event.type === 'usage').usage.totalTokens, 6);
  } finally {
    global.fetch = originalFetch;
  }
});

test('OpenAI-compatible continuation converts normalized tool calls to provider messages', async () => {
  const originalFetch = global.fetch;
  let call;
  global.fetch = async (_url, options) => {
    call = options;
    return responseJson({ choices: [{ message: { content: 'continued' } }] });
  };
  try {
    await new HttpLlmAdapter('groq').complete({
      apiKey: 'key',
      model: 'custom-groq',
      messages: [
        { role: 'user', content: 'Find it' },
        { role: 'assistant', content: '', tool_calls: [{ id: 'call-1', name: 'get_note', arguments: { id: 'note-1' } }] },
        { role: 'tool', tool_call_id: 'call-1', name: 'get_note', content: { content: 'local result' } },
      ],
    });
    const body = JSON.parse(call.body);
    assert.deepEqual(body.messages[1].tool_calls[0], {
      id: 'call-1',
      type: 'function',
      function: { name: 'get_note', arguments: '{"id":"note-1"}' },
    });
    assert.equal(body.messages[2].content, '{"content":"local result"}');
  } finally {
    global.fetch = originalFetch;
  }
});

test('custom OpenAI-compatible providers use the configured API root and fixed Bearer auth', async () => {
  const originalFetch = global.fetch;
  let call;
  global.fetch = async (url, options) => {
    call = { url, options };
    return responseJson({ choices: [{ message: { content: 'custom response' } }] });
  };
  try {
    const adapter = new HttpLlmAdapter('custom:team-gateway', {
      id: 'custom:team-gateway',
      label: 'Team Gateway',
      endpoint: 'https://gateway.example.com/v1/',
      models: [{ id: 'team-model' }],
    });
    const result = await adapter.complete({ apiKey: 'custom-secret', model: 'team-model', messages: [{ role: 'user', content: 'hi' }] });
    assert.equal(call.url, 'https://gateway.example.com/v1/chat/completions');
    assert.equal(call.options.headers.Authorization, 'Bearer custom-secret');
    assert.equal(result.text, 'custom response');
  } finally {
    global.fetch = originalFetch;
  }
});

test('Gemini streaming uses the real SSE endpoint and native API-key header', async () => {
  const originalFetch = global.fetch;
  let call;
  global.fetch = async (url, options) => {
    call = { url, options };
    return responseJson({}, { stream: streamBody(['data: {"candidates":[{"content":{"parts":[{"text":"gemini"}]}}]}\n\n']) });
  };
  try {
    const result = await new HttpLlmAdapter('gemini').stream({ apiKey: 'gemini-key', model: 'custom-gemini', messages: [{ role: 'user', content: 'hi' }] }, () => {});
    assert.equal(call.url, 'https://generativelanguage.googleapis.com/v1beta/models/custom-gemini:streamGenerateContent?alt=sse');
    assert.equal(call.options.headers['x-goog-api-key'], 'gemini-key');
    assert.equal(result.text, 'gemini');
  } finally {
    global.fetch = originalFetch;
  }
});
