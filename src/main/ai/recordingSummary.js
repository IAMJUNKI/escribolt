const {
  resolveRecordingSummaryLanguage,
} = require('../data/settingsStore');
const {
  delay,
} = require('../utils/timing');

function buildRecordingSummaryPrompt({ summaryLanguage } = {}) {
  const targetLanguage = resolveRecordingSummaryLanguage(summaryLanguage);
  return [
    'You are an expert note-taker and summarization assistant.',
    '',
    'Analyze the transcript privately before writing. Do not expose your analysis unless it belongs in the final summary.',
    '',
    'First determine:',
    '- the recording type: work meeting, technical discussion, lecture/training, interview, brainstorm, personal note/dictation, or unclear',
    '- the user\'s likely goal: remember, execute tasks, learn, decide, or extract follow-ups',
    '- whether the transcript contains decisions, action items, blockers, deadlines, owners, technical details, or open questions',
    '',
    `Write the final answer in ${targetLanguage.label}. This configured summary language is mandatory; do not infer the output language from the transcript.`,
    `Use ${targetLanguage.label} for all section headings, table headers, labels, explanations, and missing-detail placeholders.`,
    'Keep quoted phrases in their original language when that preserves meaning.',
    '',
    'Rules:',
    '- Do not invent facts, owners, dates, decisions, or tasks.',
    `- If an owner, date, decision, or section detail is missing, say "Not stated" translated into ${targetLanguage.label}.`,
    '- Ignore filler, repeated speech, transcription artifacts, and side chatter unless it changes the meaning.',
    '- Preserve important caveats, temporary decisions, hacks, constraints, disagreements, and uncertainty.',
    '- Use clean Markdown with short sections and scannable bullets.',
    '',
    `The following section names describe the structure; translate their wording to ${targetLanguage.label} in the final answer.`,
    '',
    'If this is a work meeting or technical discussion, use:',
    '## Snapshot',
    '## Decisions',
    '## Action Items',
    'Use a Markdown table with columns: Task, Owner, Due/Timing, Notes.',
    '## Key Details',
    '## Open Questions / Risks',
    '',
    'If this is a lecture or learning recording, use:',
    '## Core Summary',
    '## Key Concepts',
    '## Examples or Details',
    '## Things to Review',
    '',
    'If this is a brainstorm, use:',
    '## Main Themes',
    '## Promising Ideas',
    '## Decisions or Signals',
    '## Next Steps',
    '',
    'If this is a personal note, interview, or unclear recording, use the most useful compact structure:',
    '## Summary',
    '## Key Points',
    '## Follow-ups',
    '## Open Questions'
  ].join('\n');
}

function buildRecordingSummaryMessages({ transcript, summaryLanguage }) {
  const targetLanguage = resolveRecordingSummaryLanguage(summaryLanguage);
  return [
    {
      role: 'system',
      content: `You are an expert note-taker and summarization assistant. Write every final heading, table label, and explanation in ${targetLanguage.label}. Do not infer the output language from the transcript. Adapt the final Markdown structure to the transcript type, preserve facts and uncertainty, and never invent missing details.`
    },
    {
      role: 'user',
      content: `${buildRecordingSummaryPrompt({ summaryLanguage: targetLanguage.code })}\n\nTranscript:\n${transcript}`,
    },
  ];
}

function takeSummaryStreamChunk(text) {
  const source = String(text || '');
  if (source.length <= 420) {
    return source;
  }

  const minLength = 144;
  const maxLength = 420;
  const slice = source.slice(0, maxLength);
  const breakpoints = ['\n\n', '\n', '. ', '? ', '! ', '; ', ', ', ' '];
  for (const breakpoint of breakpoints) {
    const index = slice.lastIndexOf(breakpoint);
    if (index >= minLength) {
      return source.slice(0, index + breakpoint.length);
    }
  }

  return source.slice(0, maxLength);
}

function createSummaryChunkEmitter(onChunk, { delayMs = 8 } = {}) {
  const emit = typeof onChunk === 'function' ? onChunk : null;
  if (!emit) {
    return {
      push: () => {},
      flush: async () => {},
    };
  }

  let queue = '';
  let drainPromise = null;
  const safeDelayMs = Number.isFinite(Number(delayMs)) ? Math.max(0, Number(delayMs)) : 8;

  const startDrain = () => {
    if (drainPromise) return;
    drainPromise = (async () => {
      while (queue.length > 0) {
        const nextChunk = takeSummaryStreamChunk(queue);
        queue = queue.slice(nextChunk.length);
        emit(nextChunk);
        if (queue.length > 0 && safeDelayMs > 0) {
          await delay(safeDelayMs);
        }
      }
    })().finally(() => {
      drainPromise = null;
      if (queue.length > 0) {
        startDrain();
      }
    });
  };

  return {
    push: (text) => {
      const nextText = String(text || '');
      if (!nextText) return;
      queue += nextText;
      startDrain();
    },
    flush: async () => {
      while (queue.length > 0 || drainPromise) {
        startDrain();
        if (drainPromise) {
          await drainPromise;
        }
      }
    },
  };
}

async function runByokRecordingSummary({
  provider,
  apiKey,
  model,
  transcript,
  summaryLanguage,
  requestJson,
  runByokAnthropicCompletion,
  runByokGeminiCompletion,
  anthropicAgentModel,
  geminiAgentModel,
  groqAgentModel,
  openaiAgentModel,
  extractMessageContent,
  byokController,
} = {}) {
  if (!apiKey || typeof apiKey !== 'string') {
    throw new Error(`Missing BYOK API key for ${provider}`);
  }

  if (byokController && typeof byokController.complete === 'function') {
    const result = await byokController.complete({
      provider,
      apiKey,
      model,
      messages: buildRecordingSummaryMessages({ transcript, summaryLanguage }),
      maxTokens: 2048,
    });
    if (!result.text) throw new Error(`${provider} summary response did not include text output`);
    return result.text;
  }

  if (provider === 'anthropic') {
    return runByokAnthropicCompletion({
      requestJson,
      apiKey,
      model: model || anthropicAgentModel,
      messages: buildRecordingSummaryMessages({ transcript, summaryLanguage }),
      errorLabel: 'summary',
    });
  }

  if (provider === 'gemini') {
    return runByokGeminiCompletion({
      requestJson,
      apiKey,
      model: model || geminiAgentModel,
      messages: buildRecordingSummaryMessages({ transcript, summaryLanguage }),
      errorLabel: 'summary',
    });
  }

  const endpoint = provider === 'groq'
    ? 'https://api.groq.com/openai/v1/chat/completions'
    : 'https://api.openai.com/v1/chat/completions';
  const selectedModel = model || (provider === 'groq' ? groqAgentModel : openaiAgentModel);

  const result = await requestJson({
    targetUrl: endpoint,
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
    body: {
      model: selectedModel,
      temperature: 0.2,
      messages: buildRecordingSummaryMessages({ transcript, summaryLanguage }),
    },
  });

  if (result.statusCode < 200 || result.statusCode >= 300) {
    throw new Error(`${provider} summary request failed with status ${result.statusCode}`);
  }

  const text = extractMessageContent(result.payload);
  if (!text) {
    throw new Error(`${provider} summary response did not include text output`);
  }
  return text;
}

async function runProRecordingSummary({
  transcript,
  modelAlias,
  summaryLanguage,
  normalizeProLlmModelAlias,
  proRequestWithAutoRefresh,
  requestJson,
  capabilityIssueUrl,
  relayLlmTransformUrl,
  proLlmProviderId,
  proSummaryMaxTokens,
  extractApiErrorMessage,
  extractMessageContent,
} = {}) {
  const normalizedModelAlias = normalizeProLlmModelAlias(modelAlias);
  const capability = await proRequestWithAutoRefresh((jwt) => requestJson({
    targetUrl: capabilityIssueUrl,
    method: 'POST',
    headers: {
      Authorization: `Bearer ${jwt}`,
    },
    body: {
      service: 'llm',
      action: 'transform',
      provider: proLlmProviderId,
      metadata: {
        intent: 'user_summary',
        actionType: 'user_summary',
        aiActionType: 'user_summary',
        modelAlias: normalizedModelAlias,
      },
    },
  }));

  if (capability.statusCode < 200 || capability.statusCode >= 300) {
    const capabilityError = extractApiErrorMessage(capability.payload);
    throw new Error(
      `Capability issue failed with status ${capability.statusCode}${capabilityError ? `: ${capabilityError}` : ''}`
    );
  }

  const capabilityToken = capability.payload && capability.payload.capability && capability.payload.capability.token;
  if (!capabilityToken) {
    throw new Error('Capability token missing in issue response');
  }

  const relay = await requestJson({
    targetUrl: relayLlmTransformUrl,
    method: 'POST',
    headers: {
      Authorization: `Bearer ${capabilityToken}`,
    },
    body: {
      actionType: 'user_summary',
      selectedText: transcript || '',
      transcript: transcript || '',
      summaryLanguage,
      maxTokens: proSummaryMaxTokens,
      provider: proLlmProviderId,
      modelAlias: normalizedModelAlias,
    },
  });

  if (relay.statusCode < 200 || relay.statusCode >= 300) {
    const relayError = extractApiErrorMessage(relay.payload);
    throw new Error(
      `PRO relay summary request failed with status ${relay.statusCode}${relayError ? `: ${relayError}` : ''}`
    );
  }

  const text = extractMessageContent(relay.payload);
  if (!text) {
    throw new Error('PRO relay summary response did not include text output');
  }
  return text;
}

async function runByokStreamingRecordingSummary({
  provider,
  apiKey,
  model,
  transcript,
  summaryLanguage,
  route,
  onChunk,
  llmRouter,
  byokController,
} = {}) {
  if (!apiKey || typeof apiKey !== 'string') {
    throw new Error(`Missing BYOK API key for ${provider}`);
  }

  if (byokController && typeof byokController.stream === 'function') {
    let fullText = '';
    const result = await byokController.stream({
      provider,
      model,
      messages: buildRecordingSummaryMessages({ transcript, summaryLanguage }),
      maxTokens: 2048,
    }, (event) => {
      if (event.type === 'text_delta' && event.text) {
        fullText += event.text;
        if (onChunk) onChunk(event.text);
      }
    });
    const streamedText = (fullText || result.text || '').trim();
    if (!streamedText) throw new Error(`${provider} summary response did not include text output`);
    return streamedText;
  }

  const adapter = route ? llmRouter.getAdapterForRoute(route) : (llmRouter.byokAdapters && llmRouter.byokAdapters[provider]);
  if (!adapter || typeof adapter.executeStream !== 'function') {
    throw new Error(`Streaming summary is not available for ${provider}`);
  }

  let fullText = '';
  await adapter.executeStream({
    prompt: buildRecordingSummaryPrompt({ summaryLanguage }),
    selectedText: transcript || null,
    apiKey,
    model: model || undefined,
  }, (text) => {
    fullText += text;
    if (onChunk) onChunk(text);
  });

  const trimmed = fullText.trim();
  if (!trimmed) {
    throw new Error(`${provider} summary response did not include text output`);
  }
  return trimmed;
}

async function runProStreamingRecordingSummary({
  transcript,
  modelAlias,
  summaryLanguage,
  route,
  onChunk,
  normalizeProLlmModelAlias,
  readAuthJwtWithAutoRefresh,
  llmRouter,
  proLlmProviderId,
  proSummaryMaxTokens,
  backendBaseUrl,
  getDeviceIdHash,
} = {}) {
  const normalizedModelAlias = normalizeProLlmModelAlias(modelAlias);
  const jwt = await readAuthJwtWithAutoRefresh();
  if (!jwt) {
    throw new Error('PRO authentication is required for summary streaming');
  }

  const adapter = route ? llmRouter.getAdapterForRoute(route) : llmRouter.proAdapter;
  if (!adapter || typeof adapter.executeStream !== 'function') {
    throw new Error('PRO summary streaming is not available');
  }

  let fullText = '';
  await adapter.executeStream({
    actionType: 'user_summary',
    selectedText: transcript || '',
    transcript: transcript || '',
    summaryLanguage,
    jwt,
    provider: proLlmProviderId,
    model: normalizedModelAlias,
    modelAlias: normalizedModelAlias,
    aiActionType: 'user_summary',
    maxTokens: proSummaryMaxTokens,
    serverUrl: backendBaseUrl,
    deviceIdHash: getDeviceIdHash(),
  }, (text) => {
    fullText += text;
    if (onChunk) onChunk(text);
  });

  const trimmed = fullText.trim();
  if (!trimmed) {
    throw new Error('PRO relay summary response did not include text output');
  }
  return trimmed;
}

async function runLocalRecordingSummary({
  transcript,
  summaryLanguage,
  runLocalPromptCompletion,
} = {}) {
  return runLocalPromptCompletion({
    prompt: buildRecordingSummaryPrompt({ summaryLanguage }),
    selectedText: transcript || null,
  });
}

async function runLocalStreamingRecordingSummary({
  transcript,
  summaryLanguage,
  onChunk,
  runLocalStreamingPromptCompletion,
} = {}) {
  return runLocalStreamingPromptCompletion({
    prompt: buildRecordingSummaryPrompt({ summaryLanguage }),
    selectedText: transcript || null,
    onChunk,
  });
}

async function executeRecordingSummary({
  transcript,
  onChunk = null,
  summaryLanguage,
  resolveByokLlmSelection,
  getLlmRoutingPreview,
  resolveProLlmModelAlias,
  getByokApiKey,
  runLocalStreamingRecordingSummary: runLocalStreaming,
  runLocalRecordingSummary: runLocal,
  runProStreamingRecordingSummary: runProStreaming,
  runProRecordingSummary: runPro,
  runByokStreamingRecordingSummary: runByokStreaming,
  runByokRecordingSummary: runByok,
} = {}) {
  const byokSelection = resolveByokLlmSelection('summary');
  const summaryProvider = byokSelection.provider;
  const summaryModel = byokSelection.model;
  const chunkEmitter = createSummaryChunkEmitter(onChunk);
  const emitSummaryChunk = (chunk) => {
    chunkEmitter.push(chunk);
  };
  const finishSummaryStream = async (summaryText) => {
    await chunkEmitter.flush();
    return String(summaryText || '').trim();
  };

  const plan = getLlmRoutingPreview({ intent: 'recording-summary', providerOverride: summaryProvider });
  console.log(`[llm-router] summary adapter=${plan.adapter.id}, mode=${plan.route.mode}, provider=${plan.route.provider}, hasOnChunk=${!!onChunk}`);

  if (plan.route.mode === 'local') {
    if (onChunk) {
      const summaryText = await runLocalStreaming({ transcript, summaryLanguage, onChunk: emitSummaryChunk });
      return finishSummaryStream(summaryText);
    }
    return runLocal({ transcript, summaryLanguage });
  }
  if (plan.route.mode === 'pro') {
    if (onChunk) {
      const summaryText = await runProStreaming({
        transcript,
        modelAlias: resolveProLlmModelAlias('summary'),
        summaryLanguage,
        route: plan.route,
        onChunk: emitSummaryChunk,
      });
      return finishSummaryStream(summaryText);
    }
    return runPro({
      transcript,
      modelAlias: resolveProLlmModelAlias('summary'),
      summaryLanguage,
    });
  }

  const provider = summaryProvider;
  const apiKey = getByokApiKey(provider);
  if (onChunk) {
    const summaryText = await runByokStreaming({
      provider,
      apiKey,
      model: summaryModel,
      transcript,
      summaryLanguage,
      route: plan.route,
      onChunk: emitSummaryChunk,
    });
    return finishSummaryStream(summaryText);
  }
  return runByok({ provider, apiKey, model: summaryModel, transcript, summaryLanguage });
}

function createRecordingSummaryController({
  getSummaryLanguage = () => 'auto',
  normalizeRecordingSummaryLanguageCode = (language) => language,
  resolveByokLlmSelection,
  getLlmRoutingPreview,
  resolveProLlmModelAlias,
  getByokApiKey,
  runLocalPromptCompletion,
  runLocalStreamingPromptCompletion,
  requestJson,
  runByokAnthropicCompletion,
  runByokGeminiCompletion,
  anthropicAgentModel,
  geminiAgentModel,
  groqAgentModel,
  openaiAgentModel,
  extractMessageContent,
  normalizeProLlmModelAlias,
  proRequestWithAutoRefresh,
  capabilityIssueUrl,
  relayLlmTransformUrl,
  proLlmProviderId,
  proSummaryMaxTokens,
  extractApiErrorMessage,
  llmRouter,
  byokController,
  readAuthJwtWithAutoRefresh,
  backendBaseUrl,
  getDeviceIdHash,
} = {}) {
  async function controllerRunByokRecordingSummary({ provider, apiKey, model, transcript, summaryLanguage }) {
    return runByokRecordingSummary({
      provider,
      apiKey,
      model,
      transcript,
      summaryLanguage,
      requestJson,
      runByokAnthropicCompletion,
      runByokGeminiCompletion,
      anthropicAgentModel,
      geminiAgentModel,
      groqAgentModel,
      openaiAgentModel,
      extractMessageContent,
      byokController,
    });
  }

  async function controllerRunProRecordingSummary({ transcript, modelAlias, summaryLanguage }) {
    return runProRecordingSummary({
      transcript,
      modelAlias,
      summaryLanguage,
      normalizeProLlmModelAlias,
      proRequestWithAutoRefresh,
      requestJson,
      capabilityIssueUrl,
      relayLlmTransformUrl,
      proLlmProviderId,
      proSummaryMaxTokens,
      extractApiErrorMessage,
      extractMessageContent,
    });
  }

  async function controllerRunByokStreamingRecordingSummary({
    provider,
    apiKey,
    model,
    transcript,
    summaryLanguage,
    route,
    onChunk,
  }) {
    return runByokStreamingRecordingSummary({
      provider,
      apiKey,
      model,
      transcript,
      summaryLanguage,
      route,
      onChunk,
      llmRouter,
      byokController,
    });
  }

  async function controllerRunProStreamingRecordingSummary({
    transcript,
    modelAlias,
    summaryLanguage,
    route,
    onChunk,
  }) {
    return runProStreamingRecordingSummary({
      transcript,
      modelAlias,
      summaryLanguage,
      route,
      onChunk,
      normalizeProLlmModelAlias,
      readAuthJwtWithAutoRefresh,
      llmRouter,
      proLlmProviderId,
      proSummaryMaxTokens,
      backendBaseUrl,
      getDeviceIdHash,
    });
  }

  async function controllerRunLocalRecordingSummary({ transcript, summaryLanguage }) {
    return runLocalRecordingSummary({
      transcript,
      summaryLanguage,
      runLocalPromptCompletion,
    });
  }

  async function controllerRunLocalStreamingRecordingSummary({ transcript, summaryLanguage, onChunk }) {
    return runLocalStreamingRecordingSummary({
      transcript,
      summaryLanguage,
      onChunk,
      runLocalStreamingPromptCompletion,
    });
  }

  async function controllerExecuteRecordingSummary({ transcript, onChunk = null }) {
    return executeRecordingSummary({
      transcript,
      onChunk,
      summaryLanguage: normalizeRecordingSummaryLanguageCode(getSummaryLanguage()),
      resolveByokLlmSelection,
      getLlmRoutingPreview,
      resolveProLlmModelAlias,
      getByokApiKey,
      runLocalStreamingRecordingSummary: controllerRunLocalStreamingRecordingSummary,
      runLocalRecordingSummary: controllerRunLocalRecordingSummary,
      runProStreamingRecordingSummary: controllerRunProStreamingRecordingSummary,
      runProRecordingSummary: controllerRunProRecordingSummary,
      runByokStreamingRecordingSummary: controllerRunByokStreamingRecordingSummary,
      runByokRecordingSummary: controllerRunByokRecordingSummary,
    });
  }

  return {
    executeRecordingSummary: controllerExecuteRecordingSummary,
    runByokRecordingSummary: controllerRunByokRecordingSummary,
    runByokStreamingRecordingSummary: controllerRunByokStreamingRecordingSummary,
    runLocalRecordingSummary: controllerRunLocalRecordingSummary,
    runLocalStreamingRecordingSummary: controllerRunLocalStreamingRecordingSummary,
    runProRecordingSummary: controllerRunProRecordingSummary,
    runProStreamingRecordingSummary: controllerRunProStreamingRecordingSummary,
  };
}

module.exports = {
  buildRecordingSummaryMessages,
  buildRecordingSummaryPrompt,
  createRecordingSummaryController,
  createSummaryChunkEmitter,
  executeRecordingSummary,
  runByokRecordingSummary,
  runByokStreamingRecordingSummary,
  runLocalRecordingSummary,
  runLocalStreamingRecordingSummary,
  runProRecordingSummary,
  runProStreamingRecordingSummary,
  takeSummaryStreamChunk,
};
