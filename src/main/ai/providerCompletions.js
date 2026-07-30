async function runByokAnthropicCompletion({ requestJson, apiKey, model, messages, errorLabel = 'completion' }) {
  if (typeof requestJson !== 'function') {
    throw new Error('requestJson is required for Anthropic completion');
  }

  const systemMessages = messages.filter((m) => m.role === 'system');
  const nonSystemMessages = messages.filter((m) => m.role !== 'system');
  const systemPrompt = systemMessages.map((m) => m.content).join('\n').trim();

  const anthropicMessages = nonSystemMessages.map((m) => ({
    role: m.role === 'assistant' ? 'assistant' : 'user',
    content: m.content,
  }));

  const body = {
    model,
    max_tokens: 2048,
    messages: anthropicMessages,
  };

  if (systemPrompt) {
    body.system = systemPrompt;
  }

  const result = await requestJson({
    targetUrl: 'https://api.anthropic.com/v1/messages',
    method: 'POST',
    headers: {
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body,
  });

  if (result.statusCode < 200 || result.statusCode >= 300) {
    throw new Error(`Anthropic ${errorLabel} request failed with status ${result.statusCode}`);
  }

  const content = result.payload && Array.isArray(result.payload.content)
    ? result.payload.content
        .filter((block) => block.type === 'text')
        .map((block) => block.text)
        .join('')
        .trim()
    : '';

  if (!content) {
    throw new Error(`Anthropic ${errorLabel} response did not include text output`);
  }
  return content;
}

async function runByokGeminiCompletion({ requestJson, apiKey, model, messages, errorLabel = 'completion' }) {
  if (typeof requestJson !== 'function') {
    throw new Error('requestJson is required for Gemini completion');
  }

  const prompt = messages
    .map((message) => `${message.role.toUpperCase()}:\n${message.content}`)
    .join('\n\n')
    .trim();

  const targetUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const result = await requestJson({
    targetUrl,
    method: 'POST',
    body: {
      contents: [{
        role: 'user',
        parts: [{ text: prompt }],
      }],
      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: 2048,
      },
    },
  });

  if (result.statusCode < 200 || result.statusCode >= 300) {
    throw new Error(`Gemini ${errorLabel} request failed with status ${result.statusCode}`);
  }

  const candidates = (result.payload && Array.isArray(result.payload.candidates)) ? result.payload.candidates : [];
  const content = candidates
    .flatMap((candidate) => ((candidate && candidate.content && candidate.content.parts) || []))
    .map((part) => (part && typeof part.text === 'string' ? part.text : ''))
    .join('')
    .trim();

  if (!content) {
    throw new Error(`Gemini ${errorLabel} response did not include text output`);
  }

  return content;
}

module.exports = {
  runByokAnthropicCompletion,
  runByokGeminiCompletion,
};
