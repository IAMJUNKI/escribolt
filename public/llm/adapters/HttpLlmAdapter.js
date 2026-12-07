const BaseLlmAdapter = require('./BaseLlmAdapter');
const {
  getProviderDefinition,
  getTokenLimitParam,
  normalizeProviderError,
  normalizeProviderId,
  normalizeCustomProviderDefinition,
  isCustomProviderId,
} = require('../providerRegistry');

function extractText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter((part) => part && part.type === 'text').map((part) => part.text || '').join('');
}

function asMessages({ messages, prompt, selectedText } = {}) {
  if (Array.isArray(messages) && messages.length) return messages;
  return [{ role: 'user', content: [String(prompt || '').trim(), selectedText ? `\n\nContext:\n${selectedText}` : ''].join('') }];
}

function parseToolArguments(value) {
  if (value && typeof value === 'object') return value;
  try { return JSON.parse(String(value || '{}')); } catch (_error) { return {}; }
}

function normalizeToolDefinitions(tools) {
  return (Array.isArray(tools) ? tools : []).map((tool) => {
    const fn = tool && tool.function ? tool.function : tool;
    return {
      type: 'function',
      function: {
        name: String(fn && fn.name || '').trim(),
        description: String(fn && fn.description || '').trim(),
        parameters: fn && fn.parameters && typeof fn.parameters === 'object'
          ? fn.parameters
          : { type: 'object', properties: {} },
      },
    };
  }).filter((tool) => tool.function.name);
}

function normalizeOpenAiMessages(messages) {
  return (Array.isArray(messages) ? messages : []).map((message) => {
    if (message && message.role === 'assistant' && Array.isArray(message.tool_calls)) {
      return {
        ...message,
        tool_calls: message.tool_calls.map((call, index) => ({
          id: String(call && call.id || `call-${index + 1}`),
          type: 'function',
          function: {
            name: String(call && (call.name || call.function?.name) || '').trim(),
            arguments: typeof call?.arguments === 'string'
              ? call.arguments
              : JSON.stringify(call?.arguments || call?.function?.arguments || {}),
          },
        })),
      };
    }
    if (message && message.role === 'tool') {
      return {
        ...message,
        content: typeof message.content === 'string' ? message.content : JSON.stringify(message.content || {}),
      };
    }
    return message;
  });
}

function parseSseLines(buffer, onPayload) {
  const lines = buffer.split(/\r?\n/);
  const remainder = lines.pop() || '';
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) continue;
    const payload = trimmed.slice(5).trim();
    if (payload && payload !== '[DONE]') onPayload(payload);
  }
  return remainder;
}

class HttpLlmAdapter extends BaseLlmAdapter {
  constructor(provider, customDefinition = null) {
    const normalizedProvider = normalizeProviderId(provider);
    const definition = isCustomProviderId(normalizedProvider)
      ? normalizeCustomProviderDefinition({ ...customDefinition, id: normalizedProvider })
      : getProviderDefinition(normalizedProvider);
    super({ id: `http-llm-${normalizedProvider}`, label: `${definition.label} (BYOK)`, transport: 'https' });
    this.provider = normalizedProvider;
    this.definition = definition;
  }

  _headers(apiKey) {
    if (this.definition.protocol === 'anthropic') {
      return { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' };
    }
    if (this.definition.protocol === 'gemini') {
      return { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey };
    }
    return { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` };
  }

  _endpoint(model, streaming = false) {
    if (this.definition.protocol === 'openai-compatible') return `${this.definition.endpoint}/chat/completions`;
    if (this.definition.protocol === 'anthropic') return this.definition.endpoint;
    return `${this.definition.endpoint}/models/${encodeURIComponent(model)}:${streaming ? 'streamGenerateContent?alt=sse' : 'generateContent'}`;
  }

  _buildOpenAiBody({ messages, model, tools, maxTokens, stream }) {
    const body = { model, messages: normalizeOpenAiMessages(messages), ...getTokenLimitParam(this.provider, model, maxTokens) };
    if (stream) {
      body.stream = true;
      if (this.provider === 'openai' || this.provider === 'xai') body.stream_options = { include_usage: true };
    }
    if (tools.length) body.tools = tools;
    return body;
  }

  _buildAnthropicBody({ messages, model, tools, maxTokens, stream }) {
    const system = messages.filter((message) => message.role === 'system').map((message) => extractText(message.content)).join('\n\n');
    const converted = messages.filter((message) => message.role !== 'system').map((message) => {
      if (message.role === 'tool') return { role: 'user', content: [{ type: 'tool_result', tool_use_id: message.tool_call_id, content: String(message.content || '') }] };
      if (message.role === 'assistant' && Array.isArray(message.tool_calls)) {
        return { role: 'assistant', content: [
          ...(extractText(message.content) ? [{ type: 'text', text: extractText(message.content) }] : []),
          ...message.tool_calls.map((call) => ({ type: 'tool_use', id: call.id, name: call.name || call.function?.name, input: call.arguments || call.function?.arguments || {} })),
        ] };
      }
      return { role: message.role === 'assistant' ? 'assistant' : 'user', content: extractText(message.content) };
    });
    const body = { model, max_tokens: Math.max(1, Math.floor(Number(maxTokens) || 2048)), messages: converted };
    if (system) body.system = system;
    if (tools.length) body.tools = tools.map((tool) => ({ name: tool.function.name, description: tool.function.description, input_schema: tool.function.parameters }));
    if (stream) body.stream = true;
    return body;
  }

  _buildGeminiBody({ messages, tools, maxTokens }) {
    const contents = [];
    let systemInstruction = '';
    for (const message of messages) {
      if (message.role === 'system') { systemInstruction += `${extractText(message.content)}\n`; continue; }
      if (message.role === 'tool') {
        contents.push({ role: 'function', parts: [{ functionResponse: { name: message.name || message.tool_call_id, response: { result: String(message.content || '') } } }] });
        continue;
      }
      const role = message.role === 'assistant' ? 'model' : 'user';
      const parts = [];
      const text = extractText(message.content);
      if (text) parts.push({ text });
      if (message.role === 'assistant' && Array.isArray(message.tool_calls)) {
        message.tool_calls.forEach((call) => parts.push({ functionCall: { name: call.name || call.function?.name, args: call.arguments || call.function?.arguments || {} } }));
      }
      if (parts.length) contents.push({ role, parts });
    }
    const body = { contents, generationConfig: { maxOutputTokens: Math.max(1, Math.floor(Number(maxTokens) || 2048)) } };
    if (systemInstruction.trim()) body.systemInstruction = { parts: [{ text: systemInstruction.trim() }] };
    if (tools.length) body.tools = [{ functionDeclarations: tools.map((tool) => tool.function) }];
    return body;
  }

  async _request({ apiKey, model, messages, tools, maxTokens, stream = false, signal }) {
    const body = this.definition.protocol === 'openai-compatible'
      ? this._buildOpenAiBody({ messages, model, tools, maxTokens, stream })
      : this.definition.protocol === 'anthropic'
        ? this._buildAnthropicBody({ messages, model, tools, maxTokens, stream })
        : this._buildGeminiBody({ messages, tools, maxTokens });
    const response = await fetch(this._endpoint(model, stream), {
      method: 'POST', headers: this._headers(apiKey), body: JSON.stringify(body), ...(signal ? { signal } : {}),
    });
    if (!response.ok) {
      await response.text().catch(() => '');
      throw normalizeProviderError({ provider: this.provider, model, status: response.status, message: response.statusText || 'Provider request failed' });
    }
    return response;
  }

  _normalizeCompletion(data, model) {
    let text = '';
    let toolCalls = [];
    let usage = {};
    if (this.definition.protocol === 'openai-compatible') {
      const message = data.choices?.[0]?.message || {};
      text = extractText(message.content);
      toolCalls = (message.tool_calls || []).map((call, index) => ({ id: call.id || `call-${index + 1}`, name: call.function?.name || call.name, arguments: parseToolArguments(call.function?.arguments || call.arguments) }));
      usage = { promptTokens: data.usage?.prompt_tokens || 0, completionTokens: data.usage?.completion_tokens || 0, totalTokens: data.usage?.total_tokens || 0 };
    } else if (this.definition.protocol === 'anthropic') {
      text = extractText(data.content);
      toolCalls = (data.content || []).filter((block) => block.type === 'tool_use').map((block) => ({ id: block.id, name: block.name, arguments: block.input || {} }));
      usage = { promptTokens: data.usage?.input_tokens || 0, completionTokens: data.usage?.output_tokens || 0, totalTokens: (data.usage?.input_tokens || 0) + (data.usage?.output_tokens || 0) };
    } else {
      const parts = (data.candidates || []).flatMap((candidate) => candidate?.content?.parts || []);
      text = parts.filter((part) => typeof part.text === 'string').map((part) => part.text).join('');
      toolCalls = parts.filter((part) => part.functionCall).map((part, index) => ({ id: `call-${index + 1}`, name: part.functionCall.name, arguments: part.functionCall.args || {} }));
      usage = { promptTokens: data.usageMetadata?.promptTokenCount || 0, completionTokens: data.usageMetadata?.candidatesTokenCount || 0, totalTokens: data.usageMetadata?.totalTokenCount || 0 };
    }
    return { text: text.trim(), toolCalls, usage, provider: this.provider, model };
  }

  async complete({ prompt, selectedText, messages, apiKey, model, tools = [], maxTokens = 2048 } = {}) {
    if (!String(apiKey || '').trim()) throw normalizeProviderError({ provider: this.provider, model, message: `Missing API key for ${this.provider}` });
    const selectedModel = String(model || this.definition.defaultModel).trim();
    const response = await this._request({ apiKey, model: selectedModel, messages: asMessages({ messages, prompt, selectedText }), tools: normalizeToolDefinitions(tools), maxTokens });
    return this._normalizeCompletion(await response.json(), selectedModel);
  }

  async stream({ prompt, selectedText, messages, apiKey, model, tools = [], maxTokens = 2048, signal } = {}, onEvent = () => {}) {
    if (!String(apiKey || '').trim()) throw normalizeProviderError({ provider: this.provider, model, message: `Missing API key for ${this.provider}` });
    const selectedModel = String(model || this.definition.defaultModel).trim();
    let response;
    try {
      response = await this._request({ apiKey, model: selectedModel, messages: asMessages({ messages, prompt, selectedText }), tools: normalizeToolDefinitions(tools), maxTokens, stream: true, signal });
    } catch (error) {
      // Stopped by the user: not a provider failure.
      if (error && error.name === 'AbortError') throw error;
      const normalized = error && error.code === 'BYOK_PROVIDER_ERROR'
        ? error
        : normalizeProviderError({ provider: this.provider, model: selectedModel, status: error?.status || 0, message: error?.message || 'Provider streaming request failed' });
      onEvent({ type: 'error', error: {
        provider: normalized.provider,
        model: normalized.model,
        status: normalized.status,
        retryable: normalized.retryable,
        message: normalized.userMessage,
      } });
      throw normalized;
    }
    if (!response.body || typeof response.body.getReader !== 'function') {
      const result = this._normalizeCompletion(await response.json(), selectedModel);
      if (result.text) onEvent({ type: 'text_delta', text: result.text });
      result.toolCalls.forEach((toolCall) => onEvent({ type: 'tool_call', ...toolCall }));
      onEvent({ type: 'usage', usage: result.usage }); onEvent({ type: 'completed' });
      return result;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let text = '';
    let usage = {};
    const toolState = new Map();
    const handlePayload = (payload) => {
      let data;
      try { data = JSON.parse(payload); } catch (_error) { return; }
      if (this.definition.protocol === 'openai-compatible') {
        const delta = data.choices?.[0]?.delta || {};
        if (delta.content) { text += delta.content; onEvent({ type: 'text_delta', text: delta.content }); }
        for (const call of delta.tool_calls || []) {
          const current = toolState.get(call.index) || { id: call.id || `call-${call.index}`, name: '', raw: '' };
          if (call.id) current.id = call.id;
          if (call.function?.name) current.name += call.function.name;
          if (call.function?.arguments) current.raw += call.function.arguments;
          toolState.set(call.index, current);
        }
        if (data.usage) usage = { promptTokens: data.usage.prompt_tokens || 0, completionTokens: data.usage.completion_tokens || 0, totalTokens: data.usage.total_tokens || 0 };
      } else if (this.definition.protocol === 'anthropic') {
        if (data.type === 'content_block_start' && data.content_block?.type === 'tool_use') toolState.set(data.index, { id: data.content_block.id, name: data.content_block.name || '', raw: '' });
        if (data.type === 'content_block_delta' && data.delta?.type === 'text_delta' && data.delta.text) { text += data.delta.text; onEvent({ type: 'text_delta', text: data.delta.text }); }
        if (data.type === 'content_block_delta' && data.delta?.type === 'input_json_delta') { const current = toolState.get(data.index); if (current) current.raw += data.delta.partial_json || ''; }
        if (data.type === 'message_delta' && data.usage) usage = { ...usage, completionTokens: data.usage.output_tokens || 0 };
        if (data.type === 'message_start' && data.message?.usage) usage = { ...usage, promptTokens: data.message.usage.input_tokens || 0 };
      } else {
        const parts = (data.candidates || []).flatMap((candidate) => candidate?.content?.parts || []);
        for (const part of parts) {
          if (part.text) { text += part.text; onEvent({ type: 'text_delta', text: part.text }); }
          if (part.functionCall) toolState.set(part.functionCall.name, { id: `call-${part.functionCall.name}`, name: part.functionCall.name, raw: JSON.stringify(part.functionCall.args || {}) });
        }
        if (data.usageMetadata) usage = { promptTokens: data.usageMetadata.promptTokenCount || 0, completionTokens: data.usageMetadata.candidatesTokenCount || 0, totalTokens: data.usageMetadata.totalTokenCount || 0 };
      }
    };
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      buffer = parseSseLines(buffer, handlePayload);
    }
    buffer += decoder.decode();
    if (buffer.trim()) parseSseLines(`${buffer}\n`, handlePayload);
    const toolCalls = [...toolState.values()].map((call) => ({ id: call.id, name: call.name, arguments: parseToolArguments(call.raw) }));
    toolCalls.forEach((toolCall) => onEvent({ type: 'tool_call', ...toolCall }));
    onEvent({ type: 'usage', usage }); onEvent({ type: 'completed' });
    return { text: text.trim(), toolCalls, usage, provider: this.provider, model: selectedModel };
  }

  async listModels({ apiKey } = {}) {
    if (!String(apiKey || '').trim()) throw normalizeProviderError({ provider: this.provider, message: `Missing API key for ${this.provider}` });
    const url = this.definition.protocol === 'openai-compatible'
      ? `${this.definition.endpoint}/models`
      : this.definition.protocol === 'anthropic'
        ? 'https://api.anthropic.com/v1/models'
        : `${this.definition.endpoint}/models`;
    const response = await fetch(url, { headers: this._headers(apiKey) });
    if (!response.ok) {
      await response.text().catch(() => '');
      throw normalizeProviderError({ provider: this.provider, status: response.status, message: response.statusText || 'Model discovery failed' });
    }
    const data = await response.json();
    const models = Array.isArray(data.data) ? data.data : (Array.isArray(data.models) ? data.models : []);
    return models.map((entry) => ({ id: String(entry.id || entry.name || '').replace(/^models\//, ''), label: String(entry.displayName || entry.id || entry.name || '').replace(/^models\//, ''), ...(entry.owned_by ? { ownedBy: String(entry.owned_by) } : {}) })).filter((entry) => entry.id);
  }

  async execute(options = {}) { return this.complete(options); }

  async executeStream(options = {}, onChunk = () => {}) {
    const result = await this.stream(options, (event) => { if (event.type === 'text_delta') onChunk(event.text); });
    return { usage: result.usage || {}, text: result.text || '', toolCalls: result.toolCalls || [] };
  }
}

module.exports = HttpLlmAdapter;
