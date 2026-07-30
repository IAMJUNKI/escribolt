function buildLabeledRecordModeTranscript({ othersText = '', meText = '' } = {}) {
  const cleanOthersText = typeof othersText === 'string' ? othersText.trim() : '';
  const cleanMeText = typeof meText === 'string' ? meText.trim() : '';
  const sections = [];
  if (cleanOthersText) {
    sections.push(`Others:\n${cleanOthersText}`);
  }
  if (cleanMeText) {
    sections.push(`Me:\n${cleanMeText}`);
  }
  return sections.join('\n\n').trim();
}

function buildLabeledRecordModeRoute({
  othersRoute = null,
  meRoute = null,
  microphoneMode = 'unknown',
  microphoneEnabled = false,
} = {}) {
  const primaryRoute = othersRoute || meRoute || {};
  return {
    provider: primaryRoute.provider || 'local',
    mode: primaryRoute.mode || 'local',
    transport: 'dual-track-labeled',
    channels: {
      others: othersRoute ? (othersRoute.transport || 'unknown') : null,
      me: meRoute ? (meRoute.transport || 'unknown') : null,
    },
    microphone: {
      enabled: !!microphoneEnabled,
      mode: typeof microphoneMode === 'string' ? microphoneMode : 'unknown',
    },
  };
}

function createElectronRecordModeSession({
  crypto,
  path,
  fs,
  tempDir,
  recordModeSessions,
  logger = console,
} = {}) {
  const sessionId = crypto.randomUUID();
  const rawWebmPath = path.join(tempDir, `escribolt-record-${sessionId}.webm`);
  const processedWavPath = path.join(tempDir, `escribolt-record-${sessionId}-processed.wav`);
  const writeStream = fs.createWriteStream(rawWebmPath, { flags: 'a' });

  const session = {
    id: sessionId,
    captureEngine: 'electron-mediarecorder',
    rawInputPath: rawWebmPath,
    processedWavPath,
    writeStream,
    startedAt: Date.now(),
    chunkCount: 0,
    totalBytes: 0,
    streamClosed: false,
  };

  writeStream.on('error', (error) => {
    logger.error(`[record-mode] Write stream error for ${sessionId}:`, error.message);
  });

  recordModeSessions.set(sessionId, session);
  return {
    sessionId,
    startedAt: session.startedAt,
    captureEngine: session.captureEngine,
  };
}

function handleNativeHelperStdoutLine(line, session = null, {
  syncRecordModeWidgetAudio = () => {},
  logger = console,
} = {}) {
  const trimmed = String(line || '').trim();
  if (!trimmed) {
    return;
  }

  try {
    const payload = JSON.parse(trimmed);
    if (payload && payload.status === 'level') {
      const value = Number(payload.value);
      if (Number.isFinite(value)) {
        syncRecordModeWidgetAudio({ level: value });
      }
      return;
    }
    if (payload && payload.status === 'started') {
      const microphoneEnabled = !!payload.microphone;
      const microphoneMode = typeof payload.microphoneMode === 'string' ? payload.microphoneMode : 'unknown';
      const systemOutputPath = typeof payload.output === 'string' ? payload.output : 'unknown';
      if (session && typeof session === 'object') {
        session.nativeStartup = {
          microphoneEnabled,
          microphoneMode,
          systemOutputPath,
          microphoneOutputPath: typeof payload.microphoneOutput === 'string' ? payload.microphoneOutput : '',
        };
      }
      logger.log(`[record-mode][native-helper] started system=${systemOutputPath} mic=${microphoneEnabled ? 'on' : 'off'} mode=${microphoneMode}`);
      return;
    }
  } catch (_error) {
    // Non-JSON output is logged below.
  }

  logger.log(`[record-mode][native-helper][stdout] ${trimmed}`);
}

function appendRecordModeChunk(sessionId, chunk, {
  recordModeSessions,
} = {}) {
  const session = recordModeSessions.get(sessionId);
  if (!session || session.captureEngine !== 'electron-mediarecorder' || session.streamClosed) {
    return false;
  }

  let buffer;
  if (Buffer.isBuffer(chunk) || chunk instanceof Uint8Array) {
    buffer = Buffer.from(chunk);
  } else if (chunk && chunk.type === 'Buffer' && Array.isArray(chunk.data)) {
    buffer = Buffer.from(chunk.data);
  } else {
    throw new Error('Chunk payload is not a valid binary buffer');
  }

  if (!buffer.length) {
    return false;
  }

  session.chunkCount += 1;
  session.totalBytes += buffer.length;
  session.writeStream.write(buffer);
  return true;
}

function closeRecordModeSessionStream(session) {
  return new Promise((resolve, reject) => {
    if (!session || session.captureEngine !== 'electron-mediarecorder' || session.streamClosed || !session.writeStream) {
      resolve();
      return;
    }

    let settled = false;
    const handleError = (error) => {
      if (!settled) {
        settled = true;
        reject(error);
      }
    };

    session.writeStream.once('error', handleError);
    session.writeStream.end(() => {
      if (!settled) {
        settled = true;
        session.streamClosed = true;
        resolve();
      }
    });
  });
}

function stopNativeHelperProcess(session, { forceKill = false } = {}) {
  return new Promise((resolve) => {
    if (!session || session.captureEngine !== 'native-helper' || !session.helperProcess || session.helperExited) {
      resolve();
      return;
    }

    let settled = false;
    const finish = () => {
      if (!settled) {
        settled = true;
        resolve();
      }
    };

    const child = session.helperProcess;
    let killTimer = null;
    const onExit = () => {
      if (killTimer) {
        clearTimeout(killTimer);
      }
      finish();
    };
    child.once('exit', onExit);

    const softSignal = forceKill ? 'SIGTERM' : 'SIGINT';
    killTimer = setTimeout(() => {
      if (!session.helperExited) {
        try {
          child.kill('SIGKILL');
        } catch (_error) {
          // Ignore process kill errors.
        }
      }
      setTimeout(finish, 500);
    }, forceKill ? 800 : 5000);

    try {
      child.kill(softSignal);
    } catch (_error) {
      clearTimeout(killTimer);
      finish();
    }
  });
}

async function transcribeRecordModeProcessedAudio(processedWavPath, {
  transcribeAudioPathWithRouting,
} = {}) {
  const transcription = await transcribeAudioPathWithRouting(processedWavPath, {
    intent: 'record',
    logContext: 'record-mode',
    includeRoute: true,
    allowLocalFallback: false,
  });
  if (!transcription.text) {
    throw new Error('Record-mode STT response contained no transcript text');
  }
  return transcription;
}

async function transcribeImportedAudioFile(audioPath, {
  path,
  crypto,
  tempDir,
  preprocessRecordModeAudio,
  transcribeRecordModeProcessedAudio,
  deleteFileIfExists,
} = {}) {
  const tempProcessedPath = path.join(
    tempDir,
    `escribolt-upload-${Date.now()}-${crypto.randomUUID()}-processed.wav`,
  );

  try {
    await preprocessRecordModeAudio(audioPath, tempProcessedPath);
    return await transcribeRecordModeProcessedAudio(tempProcessedPath);
  } finally {
    await deleteFileIfExists(tempProcessedPath);
  }
}

async function cleanupRecordModeSessionFiles(session, {
  deleteFileIfExists,
} = {}) {
  await deleteFileIfExists(session.rawInputPath);
  await deleteFileIfExists(session.processedWavPath);
  await deleteFileIfExists(session.rawSystemInputPath);
  await deleteFileIfExists(session.rawMicInputPath);
  await deleteFileIfExists(session.processedSystemWavPath);
  await deleteFileIfExists(session.processedMicWavPath);
}

async function stopRecordModeSession(sessionId, {
  recordModeSessions,
  stopNativeHelperProcess,
  getFileSizeIfExists,
  path,
  tempDir,
  preprocessRecordModeAudio,
  transcribeRecordModeProcessedAudio,
  closeRecordModeSessionStream,
  addRecordingEntry,
  deleteFileIfExists,
  buildLabeledRecordModeRoute: buildRoute = buildLabeledRecordModeRoute,
  logger = console,
} = {}) {
  const session = recordModeSessions.get(sessionId);
  if (!session) {
    throw new Error('Record mode session not found');
  }

  if (session.stoppingPromise) {
    return session.stoppingPromise;
  }

  session.stoppingPromise = (async () => {
    try {
      let transcription = null;
      if (session.captureEngine === 'native-helper') {
        await stopNativeHelperProcess(session);
        const nativeStartup = session.nativeStartup || {};

        const systemBytes = await getFileSizeIfExists(session.rawSystemInputPath || session.rawInputPath);
        const microphoneBytes = await getFileSizeIfExists(session.rawMicInputPath);
        session.systemBytes = systemBytes;
        session.microphoneBytes = microphoneBytes;
        session.totalBytes = systemBytes + microphoneBytes;
        session.chunkCount = [systemBytes, microphoneBytes].filter((value) => value > 0).length;

        if (!session.chunkCount || !session.totalBytes) {
          throw new Error('No audio was captured');
        }

        let combinedTranscription = null;
        const validInputs = [];

        if (systemBytes > 0 && (session.rawSystemInputPath || session.rawInputPath)) {
          validInputs.push(session.rawSystemInputPath || session.rawInputPath);
        }
        if (microphoneBytes > 0 && session.rawMicInputPath) {
          validInputs.push(session.rawMicInputPath);
        }

        if (validInputs.length > 0) {
          try {
            const mixedWavPath = path.join(tempDir, `escribolt-record-${session.id}-mixed-processed.wav`);
            await preprocessRecordModeAudio(validInputs, mixedWavPath);
            combinedTranscription = await transcribeRecordModeProcessedAudio(mixedWavPath);
          } catch (error) {
            logger.error(`[record-mode] Failed to process mixed audio tracks: ${error.message}`);
          }
        }

        if (!combinedTranscription || !combinedTranscription.text) {
          throw new Error('No speech content was detected in system or microphone tracks.');
        }

        transcription = {
          text: combinedTranscription.text,
          route: buildRoute({
            othersRoute: combinedTranscription ? combinedTranscription.route : null,
            meRoute: null,
            microphoneMode: nativeStartup.microphoneMode || 'unknown',
            microphoneEnabled: !!nativeStartup.microphoneEnabled,
          }),
        };
      } else {
        await closeRecordModeSessionStream(session);
        if (!session.chunkCount || !session.totalBytes) {
          throw new Error('No audio was captured');
        }
        await preprocessRecordModeAudio(session.rawInputPath, session.processedWavPath);
        transcription = await transcribeRecordModeProcessedAudio(session.processedWavPath);
      }

      const durationMs = Date.now() - session.startedAt;
      const stats = {
        chunkCount: session.chunkCount,
        totalBytes: session.totalBytes,
        durationMs,
        systemBytes: Number(session.systemBytes || 0),
        microphoneBytes: Number(session.microphoneBytes || 0),
      };
      const recording = addRecordingEntry({
        transcript: transcription.text,
        route: transcription.route,
        stats,
      });

      return {
        status: 'success',
        transcript: transcription.text,
        route: transcription.route,
        stats,
        recording,
      };
    } finally {
      await cleanupRecordModeSessionFiles(session, { deleteFileIfExists });
      recordModeSessions.delete(sessionId);
    }
  })();

  return session.stoppingPromise;
}

async function abortRecordModeSession(sessionId, {
  recordModeSessions,
  stopNativeHelperProcess,
  closeRecordModeSessionStream,
  deleteFileIfExists,
  logger = console,
} = {}) {
  const session = recordModeSessions.get(sessionId);
  if (!session) {
    return { status: 'ok' };
  }

  try {
    if (session.captureEngine === 'native-helper') {
      await stopNativeHelperProcess(session, { forceKill: true });
    } else {
      await closeRecordModeSessionStream(session);
    }
  } catch (error) {
    logger.error('[record-mode] Error while aborting session stream:', error.message);
  } finally {
    await cleanupRecordModeSessionFiles(session, { deleteFileIfExists });
    recordModeSessions.delete(sessionId);
  }

  return { status: 'ok' };
}

function createRecordModeSessionController({
  crypto,
  path,
  fs,
  getTempDir = () => '',
  platform = process.platform,
  spawn,
  syncRecordModeWidgetAudio = () => {},
  permissionState = {
    status: 'unknown',
    message: '',
    requestedAt: 0,
    checkedAt: 0,
  },
  deleteFileIfExists,
  getFileSizeIfExists,
  resolveNativeMacLoopbackHelperPath,
  createNativeRecordModeSession: createNativeSession,
  getNativeMacSystemAudioPermissionStatus: getNativePermissionStatus,
  runNativeMacSystemAudioPermissionPreflight: runNativePermissionPreflight = async (_options, {
    platform: fallbackPlatform,
    permissionState: fallbackPermissionState,
  } = {}) => getNativePermissionStatus({
    platform: fallbackPlatform,
    permissionState: fallbackPermissionState,
  }),
  runNativeMacSystemAudioPermissionProbe: runNativePermissionProbe,
  preprocessRecordModeAudio,
  ffmpeg,
  getFfmpegBinaryPath = () => '',
  transcribeAudioPathWithRouting,
  addRecordingEntry,
  logger = console,
} = {}) {
  const recordModeSessions = new Map();

  function getControllerTempDir() {
    return getTempDir();
  }

  function controllerCreateElectronRecordModeSession() {
    return createElectronRecordModeSession({
      crypto,
      path,
      fs,
      tempDir: getControllerTempDir(),
      recordModeSessions,
      logger,
    });
  }

  function controllerHandleNativeHelperStdoutLine(line, session = null) {
    return handleNativeHelperStdoutLine(line, session, {
      syncRecordModeWidgetAudio,
      logger,
    });
  }

  function controllerStopNativeHelperProcess(session, { forceKill = false } = {}) {
    return stopNativeHelperProcess(session, { forceKill });
  }

  function controllerGetNativeMacSystemAudioPermissionStatus() {
    return getNativePermissionStatus({
      platform,
      permissionState,
    });
  }

  async function controllerRunNativeMacSystemAudioPermissionPreflight({ timeoutMs = 5000 } = {}) {
    return runNativePermissionPreflight({ timeoutMs }, {
      platform,
      spawn,
      permissionState,
      resolveHelperPath: resolveNativeMacLoopbackHelperPath,
      logger,
    });
  }

  async function controllerRunNativeMacSystemAudioPermissionProbe({ timeoutMs = 60000 } = {}) {
    return runNativePermissionProbe({ timeoutMs }, {
      platform,
      crypto,
      spawn,
      tempDir: getControllerTempDir(),
      permissionState,
      deleteFileIfExists,
      resolveHelperPath: resolveNativeMacLoopbackHelperPath,
      logger,
    });
  }

  async function controllerCreateNativeRecordModeSession(options = {}) {
    return createNativeSession(options, {
      platform,
      crypto,
      spawn,
      tempDir: getControllerTempDir(),
      recordModeSessions,
      handleNativeHelperStdoutLine: controllerHandleNativeHelperStdoutLine,
      stopNativeHelperProcess: controllerStopNativeHelperProcess,
      deleteFileIfExists,
      resolveHelperPath: resolveNativeMacLoopbackHelperPath,
      logger,
    });
  }

  function controllerAppendRecordModeChunk(sessionId, chunk) {
    return appendRecordModeChunk(sessionId, chunk, {
      recordModeSessions,
    });
  }

  function controllerCloseRecordModeSessionStream(session) {
    return closeRecordModeSessionStream(session);
  }

  function controllerPreprocessRecordModeAudio(inputPaths, outputPath) {
    return preprocessRecordModeAudio(inputPaths, outputPath, {
      ffmpeg,
      ffmpegBinaryPath: getFfmpegBinaryPath(),
      logger,
    });
  }

  async function controllerTranscribeRecordModeProcessedAudio(processedWavPath) {
    return transcribeRecordModeProcessedAudio(processedWavPath, {
      transcribeAudioPathWithRouting,
    });
  }

  async function controllerTranscribeImportedAudioFile(audioPath) {
    return transcribeImportedAudioFile(audioPath, {
      path,
      crypto,
      tempDir: getControllerTempDir(),
      preprocessRecordModeAudio: controllerPreprocessRecordModeAudio,
      transcribeRecordModeProcessedAudio: controllerTranscribeRecordModeProcessedAudio,
      deleteFileIfExists,
    });
  }

  async function controllerStopRecordModeSession(sessionId) {
    return stopRecordModeSession(sessionId, {
      recordModeSessions,
      stopNativeHelperProcess: controllerStopNativeHelperProcess,
      getFileSizeIfExists,
      path,
      tempDir: getControllerTempDir(),
      preprocessRecordModeAudio: controllerPreprocessRecordModeAudio,
      transcribeRecordModeProcessedAudio: controllerTranscribeRecordModeProcessedAudio,
      closeRecordModeSessionStream: controllerCloseRecordModeSessionStream,
      addRecordingEntry,
      deleteFileIfExists,
      buildLabeledRecordModeRoute,
      logger,
    });
  }

  async function controllerAbortRecordModeSession(sessionId) {
    return abortRecordModeSession(sessionId, {
      recordModeSessions,
      stopNativeHelperProcess: controllerStopNativeHelperProcess,
      closeRecordModeSessionStream: controllerCloseRecordModeSessionStream,
      deleteFileIfExists,
      logger,
    });
  }

  function abortAllRecordModeSessions() {
    recordModeSessions.forEach((session, sessionId) => {
      controllerAbortRecordModeSession(sessionId).catch((error) => {
        logger.error(`[record-mode] Failed to abort session ${sessionId} during shutdown:`, error.message);
      });
    });
  }

  return {
    abortAllRecordModeSessions,
    abortRecordModeSession: controllerAbortRecordModeSession,
    appendRecordModeChunk: controllerAppendRecordModeChunk,
    closeRecordModeSessionStream: controllerCloseRecordModeSessionStream,
    createElectronRecordModeSession: controllerCreateElectronRecordModeSession,
    createNativeRecordModeSession: controllerCreateNativeRecordModeSession,
    getNativeMacSystemAudioPermissionStatus: controllerGetNativeMacSystemAudioPermissionStatus,
    handleNativeHelperStdoutLine: controllerHandleNativeHelperStdoutLine,
    preprocessRecordModeAudio: controllerPreprocessRecordModeAudio,
    runNativeMacSystemAudioPermissionPreflight: controllerRunNativeMacSystemAudioPermissionPreflight,
    runNativeMacSystemAudioPermissionProbe: controllerRunNativeMacSystemAudioPermissionProbe,
    stopNativeHelperProcess: controllerStopNativeHelperProcess,
    stopRecordModeSession: controllerStopRecordModeSession,
    transcribeImportedAudioFile: controllerTranscribeImportedAudioFile,
    transcribeRecordModeProcessedAudio: controllerTranscribeRecordModeProcessedAudio,
  };
}

module.exports = {
  abortRecordModeSession,
  appendRecordModeChunk,
  buildLabeledRecordModeRoute,
  buildLabeledRecordModeTranscript,
  cleanupRecordModeSessionFiles,
  closeRecordModeSessionStream,
  createRecordModeSessionController,
  createElectronRecordModeSession,
  handleNativeHelperStdoutLine,
  stopNativeHelperProcess,
  stopRecordModeSession,
  transcribeImportedAudioFile,
  transcribeRecordModeProcessedAudio,
};
