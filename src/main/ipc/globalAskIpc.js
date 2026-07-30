async function sendGlobalAsk(payload = {}, {
  normalizeGlobalAskHistoryMessages,
  normalizeGlobalAskModelSelection,
  normalizeGlobalAskContextSelection,
  resolveGlobalAskRoute,
  resolveGlobalAskContextCharLimit,
  buildGlobalAskContextBundle,
  getSortedRecordings,
  getNotesData = () => ({}),
  executeGlobalAsk,
} = {}) {
  const prompt = typeof payload.prompt === 'string' ? payload.prompt.trim() : '';
  if (!prompt) {
    return { status: 'error', message: 'Prompt is required' };
  }

  const history = normalizeGlobalAskHistoryMessages(payload.history || []);
  const modelSelection = normalizeGlobalAskModelSelection(payload.modelSelection || {});
  const contextSelection = normalizeGlobalAskContextSelection(payload.contextSelection || {});
  const route = resolveGlobalAskRoute(modelSelection);
  const contextCharLimit = resolveGlobalAskContextCharLimit(route);
  const notesData = getNotesData();
  const contextBundle = buildGlobalAskContextBundle({
    selection: contextSelection,
    contextCharLimit,
    recordings: getSortedRecordings(),
    notes: Array.isArray(notesData && notesData.notes) ? notesData.notes : [],
    folders: Array.isArray(notesData && notesData.folders) ? notesData.folders : [],
  });

  try {
    const response = await executeGlobalAsk({
      question: prompt,
      contextBundle,
      history,
      modelSelection,
      routeOverride: route,
    });
    return {
      status: 'success',
      text: response.text,
      route: response.route,
      selectedTextChars: response.selectedTextChars,
      context: {
        scopeLabel: contextBundle.scopeLabel,
        itemCount: contextBundle.itemCount,
        contextCharCount: contextBundle.contextCharCount,
        contextCharLimit,
        truncated: contextBundle.wasTruncated,
      },
    };
  } catch (error) {
    return {
      status: 'error',
      message: error && error.message ? error.message : 'Global Ask failed',
    };
  }
}

function registerGlobalAskIpc({
  ipcMain,
  normalizeGlobalAskHistoryMessages,
  normalizeGlobalAskModelSelection,
  normalizeGlobalAskContextSelection,
  resolveGlobalAskRoute,
  resolveGlobalAskContextCharLimit,
  buildGlobalAskContextBundle,
  getSortedRecordings,
  getNotesData,
  executeGlobalAsk,
} = {}) {
  ipcMain.handle('global-ask:send', async (_event, payload = {}) => {
    return sendGlobalAsk(payload, {
      normalizeGlobalAskHistoryMessages,
      normalizeGlobalAskModelSelection,
      normalizeGlobalAskContextSelection,
      resolveGlobalAskRoute,
      resolveGlobalAskContextCharLimit,
      buildGlobalAskContextBundle,
      getSortedRecordings,
      getNotesData,
      executeGlobalAsk,
    });
  });
}

module.exports = {
  registerGlobalAskIpc,
  sendGlobalAsk,
};
