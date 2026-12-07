const { buildMeThemTranscript, buildSpeakerTranscript, renameSpeakerInTranscript } = require('./speakerLabels');
const {
  computeStereoChannelActivity: computeStereoChannelActivityFromModule,
  downmixWavToMono: downmixWavToMonoFromModule,
  measureWavVoicedSeconds: measureWavVoicedSecondsFromModule,
  preprocessMeetingStereoAudio: preprocessMeetingStereoAudioFromModule,
  probeAudioDurationMs: probeAudioDurationMsFromModule,
} = require('./audioProcessing');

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
  captureMic = false,
  recordingConsentAt = null,
  logger = console,
} = {}) {
  const sessionId = crypto.randomUUID();
  const rawWebmPath = path.join(tempDir, `escribolt-record-${sessionId}.webm`);
  const processedWavPath = path.join(tempDir, `escribolt-record-${sessionId}-processed.wav`);
  const writeStream = fs.createWriteStream(rawWebmPath, { flags: 'a' });

  const session = {
    id: sessionId,
    captureEngine: 'electron-mediarecorder',
    captureMicRequested: !!captureMic,
    recordingConsentAt: Number(recordingConsentAt || 0) || null,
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
  // Tells the dashboard about capture problems people would otherwise not notice.
  onCaptureNotice = () => {},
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
    if (payload && payload.status === 'live-stats') {
      // Every 5 s during a live meeting: how much audio each source sent, and how loud.
      logger.log(`[record-mode][live-audio] call ${payload.systemSeconds}s peak ${payload.systemPeak} · mic ${payload.micSeconds}s peak ${payload.micPeak}${payload.broken ? ' · pipe closed' : ''}`);
      return;
    }
    if (payload && payload.status === 'awaiting-permission') {
      // The helper is waiting on macOS's "record system audio" dialog; nothing starts until it is answered.
      logger.log('[record-mode][native-helper] waiting for the macOS system audio permission dialog');
      onCaptureNotice({ kind: 'awaiting-system-audio' });
      return;
    }
    if (payload && payload.status === 'started') {
      const microphoneEnabled = !!payload.microphone;
      const microphoneMode = typeof payload.microphoneMode === 'string' ? payload.microphoneMode : 'unknown';
      const systemOutputPath = typeof payload.output === 'string' ? payload.output : 'unknown';
      const livePcm = payload.livePcm === true;
      const liveMicrophone = payload.liveMicrophone === true;
      if (session && typeof session === 'object') {
        session.nativeStartup = {
          microphoneEnabled,
          microphoneMode,
          systemOutputPath,
          microphoneOutputPath: typeof payload.microphoneOutput === 'string' ? payload.microphoneOutput : '',
          livePcm,
          liveMicrophone,
        };
      }
      logger.log(`[record-mode][native-helper] started system=${systemOutputPath} mic=${microphoneEnabled ? 'on' : 'off'} mode=${microphoneMode}${livePcm ? ` live-mic=${liveMicrophone ? 'on' : 'off'}` : ''}`);
      onCaptureNotice({ kind: 'system-audio-ready' });
      if (session && session.captureMicRequested && (!microphoneEnabled || (livePcm && !liveMicrophone))) {
        // Asked for "Call audio and my mic" but macOS gave no microphone.
        onCaptureNotice({ kind: 'microphone-missing' });
      }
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

const EMPTY_TRANSCRIPT_ERROR_CODE = 'RECORD_MODE_EMPTY_TRANSCRIPT';
const NO_SPEECH_ERROR_CODE = 'RECORD_MODE_NO_SPEECH';
const NO_AUDIO_ERROR_CODE = 'RECORD_MODE_NO_AUDIO';
const TRANSCRIPTION_FAILED_ERROR_CODE = 'RECORD_MODE_TRANSCRIPTION_FAILED';
const RETRY_MANIFEST_NAME = 'meeting.json';
// Less sound than this is treated as a silent recording (no language retry).
const MIN_VOICED_SECONDS_FOR_LANGUAGE_RETRY = 2;
const NO_SPEECH_MESSAGE = 'No speech content was detected in system or microphone tracks.';

function isEmptyTranscriptError(error) {
  return !!(error && error.code === EMPTY_TRANSCRIPT_ERROR_CODE);
}

/**
 * Transcribes the recording in the configured language and, if that comes back
 * empty, once more with language detection. A meeting in another language than
 * the one set (Spanish set, English call) otherwise looks like silence.
 */
async function transcribeWithLanguageFallback(transcribe, processedWavPath, options = {}, {
  logger = console,
  measureVoicedSeconds = measureWavVoicedSecondsFromModule,
} = {}) {
  try {
    return await transcribe(processedWavPath, options);
  } catch (error) {
    if (!isEmptyTranscriptError(error) || options.languageOverride === 'multi') throw error;
    // A silent recording would only be uploaded (and paid for) twice.
    let voicedSeconds = null;
    try {
      voicedSeconds = await measureVoicedSeconds(processedWavPath);
    } catch (measureError) {
      logger.warn(`[record-mode] Could not measure speech in the recording; retrying anyway: ${measureError.message}`);
    }
    if (voicedSeconds !== null && voicedSeconds < MIN_VOICED_SECONDS_FOR_LANGUAGE_RETRY) {
      logger.log(`[record-mode] Empty transcript and only ${voicedSeconds.toFixed(1)}s of sound; not retrying.`);
      throw error;
    }
    logger.log('[record-mode] Empty transcript in the configured language; retrying with language detection.');
    return transcribe(processedWavPath, { ...options, languageOverride: 'multi' });
  }
}

async function transcribeRecordModeProcessedAudio(processedWavPath, {
  transcribeAudioPathWithRouting,
  computeStereoChannelActivity = null,
  applySpeechDictionary = (text) => text,
  logger = console,
} = {}, {
  channelReferencePath = '',
  // off: plain text · me-them: You/Them from the mic channel · speakers: You + Speaker 1, 2, 3
  speakerLabelMode = 'speakers',
  // e.g. 'multi' to detect the language instead of the configured one.
  languageOverride = '',
} = {}) {
  // Diarization is included in Deepgram's pre-recorded price; it also gives the
  // utterance timing that You/Them needs.
  const transcription = await transcribeAudioPathWithRouting(processedWavPath, {
    intent: 'record',
    logContext: 'record-mode',
    includeRoute: true,
    allowLocalFallback: false,
    diarize: speakerLabelMode !== 'off',
    ...(languageOverride ? { proLanguage: languageOverride, byokDeepgramLanguage: languageOverride } : {}),
  });
  if (!transcription.text) {
    const emptyError = new Error('Record-mode STT response contained no transcript text');
    emptyError.code = EMPTY_TRANSCRIPT_ERROR_CODE;
    throw emptyError;
  }

  const utterances = Array.isArray(transcription.utterances) ? transcription.utterances : [];
  if (!utterances.length || speakerLabelMode === 'off') {
    return { text: applySpeechDictionary(transcription.text), route: transcription.route };
  }

  let activity = null;
  if (channelReferencePath && typeof computeStereoChannelActivity === 'function') {
    try {
      activity = await computeStereoChannelActivity(channelReferencePath);
    } catch (error) {
      logger.warn(`[record-mode] Could not measure mic/system activity for speaker labels: ${error.message}`);
    }
  }

  // Replace within each speaker turn so labels ("You:") are never rewritten.
  const correctedUtterances = utterances.map((utterance) => ({
    ...utterance,
    transcript: applySpeechDictionary(utterance.transcript),
  }));
  // Local (Whisper) utterances have no speakers: You/Them is all that can be told apart.
  const hasSpeakers = utterances.some((utterance) => Number.isInteger(utterance.speaker));
  const labelled = speakerLabelMode === 'me-them' || !hasSpeakers
    ? buildMeThemTranscript(correctedUtterances, { activity })
    : buildSpeakerTranscript(correctedUtterances, { activity });
  if (!labelled) {
    return { text: applySpeechDictionary(transcription.text), route: transcription.route };
  }
  return {
    text: labelled.text,
    route: {
      ...(transcription.route || {}),
      speakerLabels: labelled.speakers,
      selfIdentified: labelled.hasSelfLabel,
    },
  };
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

/** Earlier transcript of a resumed meeting + what was added now. */
function joinTranscripts(previous = '', next = '') {
  return [previous, next].map((part) => String(part || '').trim()).filter(Boolean).join('\n\n');
}

async function finishLiveTranscript(session, { logger = console } = {}) {
  if (!session || !session.liveTranscriber) return null;
  let result = null;
  try {
    result = await session.liveTranscriber.finish();
  } catch (error) {
    logger.warn(`[record-mode] Live transcript failed to finish: ${error.message}`);
    return null;
  }
  if (!result || !result.complete || !String(result.text || '').trim()) {
    // Live heard the call but returned almost nothing: most likely the meeting
    // language was wrong (e.g. Spanish set, English call). Detect it on upload.
    if (result && result.tooFewWords) session.uploadLanguageOverride = 'multi';
    logger.log('[record-mode] Live transcript incomplete; uploading the recording instead.');
    return null;
  }
  const labels = Array.from(new Set((result.paragraphs || []).map((p) => p.label).filter(Boolean)));
  return {
    text: result.text,
    route: {
      provider: 'deepgram',
      mode: session.liveRouteMode || 'pro',
      transport: 'live-stream',
      ...(labels.length ? { speakerLabels: labels, selfIdentified: labels.includes('You') } : {}),
      liveSpeakerNumbers: result.diarized === true,
    },
  };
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

function createRecordModeError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

/** Failures that keeping the audio can fix later (not "nothing was recorded / said"). */
function isRetryableStopError(error) {
  return !!error && error.code !== NO_SPEECH_ERROR_CODE && error.code !== NO_AUDIO_ERROR_CODE;
}

/** Turns a failed upload into the error the user sees. */
function toUploadError(error) {
  if (isEmptyTranscriptError(error)) return createRecordModeError(NO_SPEECH_MESSAGE, NO_SPEECH_ERROR_CODE);
  const message = error && error.message ? error.message : String(error);
  const failed = createRecordModeError(`Transcription failed: ${message}`, TRANSCRIPTION_FAILED_ERROR_CODE);
  failed.cause = error;
  return failed;
}

/**
 * Upload a meeting's call and mic tracks (either may be missing) and return
 * { text, route }. Throws "Transcription failed: ..." for a failed request and
 * the no-speech error only for a transcript that came back empty.
 */
async function uploadMeetingTracks({ key, systemInputPath = '', micInputPath = '', languageOverride = '' } = {}, {
  path,
  tempDir,
  preprocessRecordModeAudio,
  transcribeRecordModeProcessedAudio,
  deleteFileIfExists,
  preprocessMeetingStereoAudio = null,
  downmixWavToMono = null,
  speakerLabelMode = 'speakers',
  measureVoicedSeconds = measureWavVoicedSecondsFromModule,
  logger = console,
} = {}) {
  const validInputs = [systemInputPath, micInputPath].filter(Boolean);
  if (!validInputs.length) throw createRecordModeError('No audio was captured', NO_AUDIO_ERROR_CODE);
  const mixedWavPath = path.join(tempDir, `escribolt-record-${key}-mixed-processed.wav`);
  const stereoWavPath = path.join(tempDir, `escribolt-record-${key}-stereo-processed.wav`);
  let transcription = null;
  try {
    // With both tracks, build a mic/system stereo reference so the
    // diarized speaker on the mic can be labelled "You".
    let channelReferencePath = '';
    if (systemInputPath && micInputPath
      && typeof preprocessMeetingStereoAudio === 'function'
      && typeof downmixWavToMono === 'function') {
      try {
        await preprocessMeetingStereoAudio({
          micPath: micInputPath,
          systemPath: systemInputPath,
          outputPath: stereoWavPath,
        });
        await downmixWavToMono(stereoWavPath, mixedWavPath);
        channelReferencePath = stereoWavPath;
      } catch (stereoError) {
        logger.warn(`[record-mode] Stereo preprocessing failed; using mono mix without "You" labels: ${stereoError.message}`);
      }
    }
    if (!channelReferencePath) {
      await preprocessRecordModeAudio(validInputs, mixedWavPath);
    }
    transcription = await transcribeWithLanguageFallback(transcribeRecordModeProcessedAudio, mixedWavPath, {
      channelReferencePath,
      speakerLabelMode,
      ...(languageOverride ? { languageOverride } : {}),
    }, { logger, measureVoicedSeconds });
  } catch (error) {
    logger.error(`[record-mode] Failed to process mixed audio tracks: ${error.message}`);
    throw toUploadError(error);
  } finally {
    await deleteFileIfExists(stereoWavPath);
    await deleteFileIfExists(mixedWavPath);
  }
  if (!transcription || !transcription.text) {
    throw createRecordModeError(NO_SPEECH_MESSAGE, NO_SPEECH_ERROR_CODE);
  }
  return transcription;
}

/** Upload one mixed recording (the in-app capture path). */
async function uploadSingleRecording({ inputPath, processedWavPath, languageOverride = '' } = {}, {
  preprocessRecordModeAudio,
  transcribeRecordModeProcessedAudio,
  speakerLabelMode = 'speakers',
  measureVoicedSeconds = measureWavVoicedSecondsFromModule,
  logger = console,
} = {}) {
  let transcription = null;
  try {
    await preprocessRecordModeAudio(inputPath, processedWavPath);
    transcription = await transcribeWithLanguageFallback(
      transcribeRecordModeProcessedAudio,
      processedWavPath,
      { speakerLabelMode, ...(languageOverride ? { languageOverride } : {}) },
      { logger, measureVoicedSeconds },
    );
  } catch (error) {
    throw toUploadError(error);
  }
  if (!transcription || !transcription.text) {
    throw createRecordModeError(NO_SPEECH_MESSAGE, NO_SPEECH_ERROR_CODE);
  }
  return transcription;
}

function recordModeAudioTracks(session) {
  return session.captureEngine === 'native-helper'
    ? [['system', session.rawSystemInputPath || session.rawInputPath], ['mic', session.rawMicInputPath]]
    : [['mixed', session.rawInputPath]];
}

async function hasRecordModeAudio(session, { fs }) {
  for (const [, source] of recordModeAudioTracks(session)) {
    if (!source) continue;
    const stat = await fs.promises.stat(source).catch(() => null);
    if (stat && stat.size > 0) return true;
  }
  return false;
}

async function moveFile(fs, from, to) {
  try {
    await fs.promises.rename(from, to);
  } catch (error) {
    if (!error || error.code !== 'EXDEV') throw error;
    await fs.promises.copyFile(from, to);
    await fs.promises.unlink(from);
  }
}

function getRetryAudioDir(retryAudioRoot, recordingId, path) {
  const safeId = String(recordingId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!retryAudioRoot || !safeId) return '';
  return path.join(retryAudioRoot, safeId);
}

/**
 * Move a failed meeting's raw tracks into `<retryAudioRoot>/<recordingId>/`
 * with a small manifest. Returns true when at least one track was kept.
 */
async function keepRecordModeAudioForRetry(session, { recordingId, retryAudioRoot, fs, path }) {
  const dir = getRetryAudioDir(retryAudioRoot, recordingId, path);
  if (!dir) return false;
  await fs.promises.rm(dir, { recursive: true, force: true });
  await fs.promises.mkdir(dir, { recursive: true });
  const tracks = {};
  for (const [role, source] of recordModeAudioTracks(session)) {
    if (!source) continue;
    const stat = await fs.promises.stat(source).catch(() => null);
    if (!stat || !stat.size) continue;
    const fileName = `${role}${path.extname(source) || '.audio'}`;
    await moveFile(fs, source, path.join(dir, fileName));
    tracks[role] = fileName;
  }
  if (!Object.keys(tracks).length) {
    await fs.promises.rm(dir, { recursive: true, force: true });
    return false;
  }
  const nativeStartup = session.nativeStartup || {};
  const manifest = {
    version: 1,
    recordingId,
    tracks,
    languageOverride: session.uploadLanguageOverride || '',
    // A resumed meeting: the part before this recording, put back in front on retry.
    resumePrefix: session.resumeRecordingId ? String(session.resumePrefix || '') : '',
    microphoneMode: nativeStartup.microphoneMode || 'unknown',
    microphoneEnabled: !!nativeStartup.microphoneEnabled,
    keptAt: Date.now(),
  };
  await fs.promises.writeFile(path.join(dir, RETRY_MANIFEST_NAME), JSON.stringify(manifest), 'utf8');
  return true;
}

async function readRetryManifest(recordingId, { retryAudioRoot, fs, path }) {
  const dir = getRetryAudioDir(retryAudioRoot, recordingId, path);
  if (!dir) return null;
  try {
    const manifest = JSON.parse(await fs.promises.readFile(path.join(dir, RETRY_MANIFEST_NAME), 'utf8'));
    return manifest && manifest.tracks && typeof manifest.tracks === 'object' ? { dir, manifest } : null;
  } catch (_error) {
    return null;
  }
}

/** Transcribe a failed meeting again from its kept audio and fill it in. */
async function retryRecordModeTranscription(recordingId, {
  retryAudioRoot,
  fs,
  path,
  tempDir,
  completeRecordingRetry,
  buildLabeledRecordModeRoute: buildRoute = buildLabeledRecordModeRoute,
  logger = console,
  ...uploadDeps
} = {}) {
  const kept = await readRetryManifest(recordingId, { retryAudioRoot, fs, path });
  if (!kept) throw new Error('The audio for this meeting is no longer available.');
  const { dir, manifest } = kept;
  const trackPath = (role) => (manifest.tracks[role] ? path.join(dir, path.basename(String(manifest.tracks[role]))) : '');
  const deps = { ...uploadDeps, path, tempDir, logger };
  let transcription;
  if (manifest.tracks.mixed) {
    const processedWavPath = path.join(tempDir, `escribolt-record-retry-${path.basename(dir)}-processed.wav`);
    try {
      transcription = await uploadSingleRecording({
        inputPath: trackPath('mixed'),
        processedWavPath,
        languageOverride: manifest.languageOverride || '',
      }, deps);
    } finally {
      await uploadDeps.deleteFileIfExists(processedWavPath);
    }
  } else {
    const combined = await uploadMeetingTracks({
      key: `retry-${path.basename(dir)}`,
      systemInputPath: trackPath('system'),
      micInputPath: trackPath('mic'),
      languageOverride: manifest.languageOverride || '',
    }, deps);
    transcription = {
      text: combined.text,
      route: buildRoute({
        othersRoute: combined.route,
        meRoute: null,
        microphoneMode: manifest.microphoneMode || 'unknown',
        microphoneEnabled: !!manifest.microphoneEnabled,
      }),
    };
  }
  const recording = completeRecordingRetry(recordingId, {
    transcript: joinTranscripts(manifest.resumePrefix, transcription.text),
    route: transcription.route,
  });
  await fs.promises.rm(dir, { recursive: true, force: true });
  if (!recording) throw new Error('This meeting no longer exists.');
  logger.log(`[record-mode] Meeting ${recordingId} transcribed again from its kept audio.`);
  return recording;
}

/** Delete kept audio of meetings that no longer exist, or older than maxAgeMs. */
async function pruneRetryAudio({
  retryAudioRoot,
  fs,
  path,
  existingRecordingIds = new Set(),
  maxAgeMs = 30 * 24 * 60 * 60 * 1000,
  now = Date.now(),
  logger = console,
} = {}) {
  if (!retryAudioRoot) return 0;
  const entries = await fs.promises.readdir(retryAudioRoot).catch(() => []);
  let removed = 0;
  for (const name of entries) {
    const dir = path.join(retryAudioRoot, name);
    const stat = await fs.promises.stat(dir).catch(() => null);
    const tooOld = !!stat && now - stat.mtimeMs > maxAgeMs;
    if (!existingRecordingIds.has(name) || tooOld) {
      await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
      removed += 1;
    }
  }
  if (removed) logger.log(`[record-mode] Removed ${removed} kept meeting recording(s).`);
  return removed;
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
  preprocessMeetingStereoAudio = null,
  downmixWavToMono = null,
  buildLabeledRecordModeRoute: buildRoute = buildLabeledRecordModeRoute,
  getMeetingSpeakerLabels = () => 'speakers',
  finishLiveRecordingEntry = null,
  finishResumedRecordingEntry = null,
  onLiveMeetingEnded = () => {},
  measureVoicedSeconds = measureWavVoicedSecondsFromModule,
  // Where a failed meeting's audio is kept so it can be transcribed again.
  retryAudioRoot = '',
  fs = null,
  logger = console,
} = {}) {
  const session = recordModeSessions.get(sessionId);
  if (!session) {
    throw new Error('Record mode session not found');
  }
  const speakerLabelMode = getMeetingSpeakerLabels();
  const uploadDeps = {
    path,
    tempDir,
    preprocessRecordModeAudio,
    transcribeRecordModeProcessedAudio,
    deleteFileIfExists,
    preprocessMeetingStereoAudio,
    downmixWavToMono,
    speakerLabelMode,
    measureVoicedSeconds,
    logger,
  };

  if (session.stoppingPromise) {
    return session.stoppingPromise;
  }

  session.stoppingPromise = (async () => {
    try {
      let transcription = null;
      if (session.captureEngine === 'native-helper') {
        await stopNativeHelperProcess(session);
        const nativeStartup = session.nativeStartup || {};
        // A complete live transcript replaces the upload (that's the saving);
        // if live audio was lost, the recording is uploaded as usual.
        const liveTranscription = await finishLiveTranscript(session, { logger });

        const systemBytes = await getFileSizeIfExists(session.rawSystemInputPath || session.rawInputPath);
        const microphoneBytes = await getFileSizeIfExists(session.rawMicInputPath);
        session.systemBytes = systemBytes;
        session.microphoneBytes = microphoneBytes;
        session.totalBytes = systemBytes + microphoneBytes;
        session.chunkCount = [systemBytes, microphoneBytes].filter((value) => value > 0).length;

        if (!session.chunkCount || !session.totalBytes) {
          throw createRecordModeError('No audio was captured', NO_AUDIO_ERROR_CODE);
        }

        const systemInputPath = systemBytes > 0 ? (session.rawSystemInputPath || session.rawInputPath || '') : '';
        const micInputPath = microphoneBytes > 0 ? (session.rawMicInputPath || '') : '';

        let combinedTranscription = liveTranscription;
        if (!combinedTranscription) {
          combinedTranscription = await uploadMeetingTracks({
            key: session.id,
            systemInputPath,
            micInputPath,
            languageOverride: session.uploadLanguageOverride || '',
          }, uploadDeps);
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
          throw createRecordModeError('No audio was captured', NO_AUDIO_ERROR_CODE);
        }
        transcription = await uploadSingleRecording({
          inputPath: session.rawInputPath,
          processedWavPath: session.processedWavPath,
          languageOverride: session.uploadLanguageOverride || '',
        }, uploadDeps);
      }

      const durationMs = Date.now() - session.startedAt;
      const stats = {
        chunkCount: session.chunkCount,
        totalBytes: session.totalBytes,
        durationMs,
        startedAt: Number(session.startedAt || 0) || null,
        systemBytes: Number(session.systemBytes || 0),
        microphoneBytes: Number(session.microphoneBytes || 0),
      };
      // A resumed meeting gets the new part appended; a live meeting already has its
      // entry (and open tab) and is filled in; anything else is a new meeting.
      const resumed = session.resumeRecordingId && typeof finishResumedRecordingEntry === 'function'
        ? finishResumedRecordingEntry(session.resumeRecordingId, {
          transcript: joinTranscripts(session.resumePrefix, transcription.text),
          addedDurationMs: durationMs,
        })
        : null;
      const recording = resumed || (session.liveRecordingId && typeof finishLiveRecordingEntry === 'function'
        ? finishLiveRecordingEntry(session.liveRecordingId, {
          transcript: transcription.text,
          route: transcription.route,
          stats,
        })
        : null) || addRecordingEntry({
        transcript: transcription.text,
        route: transcription.route,
        captureMode: session.captureMicRequested ? 'all-audio' : 'system-only',
        recordingConsentAt: session.recordingConsentAt,
        stats,
      });

      if (session.liveRecordingId) onLiveMeetingEnded({ recordingId: session.liveRecordingId, outcome: 'saved' });

      return {
        status: 'success',
        transcript: transcription.text,
        route: transcription.route,
        stats,
        recording,
      };
    } catch (error) {
      // Keep what was transcribed live instead of losing the meeting.
      const liveText = session.liveTranscriber && typeof session.liveTranscriber.getSnapshot === 'function'
        ? String(session.liveTranscriber.getSnapshot().text || '')
        : '';
      if (session.resumeRecordingId && typeof finishResumedRecordingEntry === 'function') {
        finishResumedRecordingEntry(session.resumeRecordingId, {
          transcript: joinTranscripts(session.resumePrefix, liveText),
          addedDurationMs: Date.now() - session.startedAt,
          liveStatus: session.liveRecordingId ? 'interrupted' : '',
        });
        if (session.liveRecordingId) onLiveMeetingEnded({ recordingId: session.liveRecordingId, outcome: 'interrupted' });
      } else if (session.liveRecordingId && typeof finishLiveRecordingEntry === 'function') {
        logger.warn(`[record-mode] Live meeting could not be finished: ${error && error.message}`);
        finishLiveRecordingEntry(session.liveRecordingId, {
          transcript: liveText,
          // Kept so a cut-off meeting says why.
          stats: { durationMs: Date.now() - session.startedAt, endedBecause: String((error && error.message) || 'unknown error').slice(0, 300) },
          liveStatus: 'interrupted',
        });
        onLiveMeetingEnded({ recordingId: session.liveRecordingId, outcome: 'interrupted' });
      }
      // Keep the audio of a meeting that could not be transcribed (network,
      // sign-in, provider), so it can be tried again instead of being lost.
      if (isRetryableStopError(error) && retryAudioRoot && fs) {
        try {
          let recordingId = session.resumeRecordingId || session.liveRecordingId || '';
          if (!recordingId && await hasRecordModeAudio(session, { fs })) {
            const entry = addRecordingEntry({
              transcript: '',
              route: {},
              captureMode: session.captureMicRequested ? 'all-audio' : 'system-only',
              recordingConsentAt: session.recordingConsentAt,
              stats: {
                durationMs: Date.now() - session.startedAt,
                startedAt: Number(session.startedAt || 0) || null,
                endedBecause: String((error && error.message) || 'unknown error').slice(0, 300),
              },
              liveStatus: 'interrupted',
            });
            recordingId = entry && entry.id ? entry.id : '';
          }
          const kept = recordingId
            ? await keepRecordModeAudioForRetry(session, { recordingId, retryAudioRoot, fs, path })
            : false;
          if (kept) {
            error.retryRecordingId = recordingId;
            error.message = `${error.message}. The recording was kept: open the meeting to try again.`;
            logger.warn(`[record-mode] Kept the audio of meeting ${recordingId} for a retry.`);
          }
        } catch (keepError) {
          logger.error(`[record-mode] Could not keep the meeting audio for a retry: ${keepError.message}`);
        }
      }
      throw error;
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
  deleteRecording = null,
  finishResumedRecordingEntry = null,
  onLiveMeetingEnded = () => {},
  logger = console,
} = {}) {
  const session = recordModeSessions.get(sessionId);
  if (!session) {
    return { status: 'ok' };
  }

  try {
    if (session.liveTranscriber) {
      // Close the stream so it stops costing money; the transcript is discarded.
      session.liveTranscriber.finish().catch(() => {});
    }
    if (session.resumeRecordingId) {
      // Discarding a resumed recording leaves the meeting exactly as it was.
      if (typeof finishResumedRecordingEntry === 'function') {
        finishResumedRecordingEntry(session.resumeRecordingId, { transcript: session.resumePrefix, liveStatus: '' });
      }
      if (session.liveRecordingId) onLiveMeetingEnded({ recordingId: session.liveRecordingId, outcome: 'saved' });
    } else if (session.liveRecordingId) {
      onLiveMeetingEnded({ recordingId: session.liveRecordingId, outcome: 'discarded' });
    }
    if (session.liveRecordingId && !session.resumeRecordingId && typeof deleteRecording === 'function') {
      try {
        deleteRecording(session.liveRecordingId);
      } catch (error) {
        logger.warn(`[record-mode] Could not remove the discarded live meeting: ${error.message}`);
      }
    }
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
  preprocessMeetingStereoAudio = preprocessMeetingStereoAudioFromModule,
  downmixWavToMono = downmixWavToMonoFromModule,
  computeStereoChannelActivity = computeStereoChannelActivityFromModule,
  probeAudioDurationMs = probeAudioDurationMsFromModule,
  applySpeechDictionary = (text) => text,
  getMeetingSpeakerLabels = () => 'speakers',
  // Returns { labelMode, routeMode } when this meeting should get a live transcript.
  resolveLiveMeetingPlan = () => null,
  // (plan, { expectMicrophone }) => live transcriber (see liveMeetingTranscriber.js)
  createLiveMeetingTranscriber = null,
  // Live meetings get their entry (and tab) as soon as they start.
  addLiveRecordingEntry = null,
  finishLiveRecordingEntry = null,
  deleteRecording = null,
  // A failed meeting's audio is kept here (per recording) so it can be retried.
  getRetryAudioRoot = () => '',
  completeRecordingRetry = null,
  // Resume: continue a finished meeting, appending to its transcript.
  getRecordingEntry = () => null,
  resumeRecordingEntry = null,
  finishResumedRecordingEntry = null,
  // The live meeting window follows these.
  onLiveMeetingStarted = () => {},
  onLiveMeetingEnded = () => {},
  onCaptureNotice = () => {},
  logger = console,
} = {}) {
  const recordModeSessions = new Map();

  function attachLiveTranscriber(sessionId, plan) {
    const session = recordModeSessions.get(sessionId);
    if (!session || !session.livePcmStream || typeof createLiveMeetingTranscriber !== 'function') return false;
    let recording = null;
    if (session.resumeRecordingId && typeof resumeRecordingEntry === 'function') {
      recording = resumeRecordingEntry(session.resumeRecordingId, { live: true });
    } else if (typeof addLiveRecordingEntry === 'function') {
      try {
        recording = addLiveRecordingEntry({
          captureMode: session.captureMicRequested ? 'all-audio' : 'system-only',
          recordingConsentAt: session.recordingConsentAt,
          startedAt: session.startedAt,
        });
      } catch (error) {
        logger.warn(`[record-mode] Could not create the live meeting entry: ${error.message}`);
      }
    }
    let transcriber = null;
    try {
      transcriber = createLiveMeetingTranscriber(plan, {
        expectMicrophone: !!session.captureMicRequested,
        recordingId: recording ? recording.id : '',
        previousTranscript: session.resumePrefix || '',
        getPreviousTranscript: () => session.resumePrefix || '',
      });
    } catch (error) {
      logger.warn(`[record-mode] Live transcript unavailable: ${error.message}`);
    }
    if (!transcriber) {
      if (session.resumeRecordingId) {
        if (typeof finishResumedRecordingEntry === 'function') {
          finishResumedRecordingEntry(session.resumeRecordingId, { transcript: session.resumePrefix, liveStatus: '' });
        }
      } else if (recording && typeof deleteRecording === 'function') {
        deleteRecording(recording.id);
      }
      return false;
    }
    session.liveRecordingId = recording ? recording.id : '';
    if (recording) {
      try {
        onLiveMeetingStarted({
          recordingId: recording.id,
          title: recording.title,
          startedAt: session.startedAt,
          resumed: !!session.resumeRecordingId,
        });
      } catch (error) {
        logger.warn(`[record-mode] Live meeting window failed to open: ${error.message}`);
      }
    }
    session.liveTranscriber = transcriber;
    session.liveRouteMode = plan.routeMode || 'pro';
    session.livePcmStream.on('data', (chunk) => transcriber.pushHelperBytes(chunk));
    session.livePcmStream.on('error', (error) => {
      logger.warn(`[record-mode] Live audio pipe error: ${error.message}`);
    });
    transcriber.start();
    return true;
  }

  function getControllerTempDir() {
    return getTempDir();
  }

  /** Remember which meeting a recording continues, and what it already says. */
  function applyResume(sessionId, resumeRecordingId) {
    const session = recordModeSessions.get(sessionId);
    const entry = resumeRecordingId ? getRecordingEntry(resumeRecordingId) : null;
    if (!session || !entry) return;
    session.resumeRecordingId = entry.id;
    session.resumePrefix = String(entry.transcript || '');
  }

  function controllerCreateElectronRecordModeSession(options = {}) {
    const created = createElectronRecordModeSession({
      crypto,
      path,
      fs,
      tempDir: getControllerTempDir(),
      recordModeSessions,
      captureMic: options.captureMic,
      recordingConsentAt: options.recordingConsentAt,
      logger,
    });
    if (created && created.sessionId) applyResume(created.sessionId, options.resumeRecordingId);
    return created;
  }

  function controllerHandleNativeHelperStdoutLine(line, session = null) {
    return handleNativeHelperStdoutLine(line, session, {
      syncRecordModeWidgetAudio,
      onCaptureNotice,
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
    let livePlan = null;
    try {
      livePlan = resolveLiveMeetingPlan();
    } catch (error) {
      logger.warn(`[record-mode] Could not plan a live transcript: ${error.message}`);
    }
    const created = await createNativeSession({ ...options, livePcm: !!livePlan }, {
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
    applyResume(created.sessionId, options.resumeRecordingId);
    const liveTranscript = livePlan ? attachLiveTranscriber(created.sessionId, livePlan) : false;
    const liveSession = recordModeSessions.get(created.sessionId);
    return {
      ...created,
      liveTranscript,
      liveRecordingId: liveTranscript && liveSession ? (liveSession.liveRecordingId || '') : '',
    };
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

  async function controllerTranscribeRecordModeProcessedAudio(processedWavPath, options = {}) {
    return transcribeRecordModeProcessedAudio(processedWavPath, {
      transcribeAudioPathWithRouting,
      computeStereoChannelActivity,
      applySpeechDictionary,
      logger,
    }, { speakerLabelMode: getMeetingSpeakerLabels(), ...options });
  }

  async function controllerPreprocessMeetingStereoAudio({ micPath, systemPath, outputPath } = {}) {
    const ffmpegBinaryPath = getFfmpegBinaryPath();
    const [micMs, systemMs] = await Promise.all([
      probeAudioDurationMs(micPath, { ffmpegBinaryPath }),
      probeAudioDurationMs(systemPath, { ffmpegBinaryPath }),
    ]);
    return preprocessMeetingStereoAudio({
      micPath,
      systemPath,
      outputPath,
      durationSeconds: Math.max(micMs, systemMs) / 1000,
    }, { ffmpegBinaryPath });
  }

  async function controllerDownmixWavToMono(inputPath, outputPath) {
    return downmixWavToMono(inputPath, outputPath, {
      ffmpegBinaryPath: getFfmpegBinaryPath(),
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
      getMeetingSpeakerLabels,
      finishLiveRecordingEntry,
      finishResumedRecordingEntry,
      onLiveMeetingEnded,
      addRecordingEntry,
      deleteFileIfExists,
      preprocessMeetingStereoAudio: controllerPreprocessMeetingStereoAudio,
      downmixWavToMono: controllerDownmixWavToMono,
      buildLabeledRecordModeRoute,
      retryAudioRoot: getRetryAudioRoot(),
      fs,
      logger,
    });
  }

  const retriesInFlight = new Map();

  /** Transcribe a failed meeting again from its kept audio (one retry at a time per meeting). */
  function controllerRetryRecordingTranscription(recordingId) {
    if (retriesInFlight.has(recordingId)) return retriesInFlight.get(recordingId);
    const promise = retryRecordModeTranscription(recordingId, {
      retryAudioRoot: getRetryAudioRoot(),
      fs,
      path,
      tempDir: getControllerTempDir(),
      completeRecordingRetry,
      buildLabeledRecordModeRoute,
      preprocessRecordModeAudio: controllerPreprocessRecordModeAudio,
      transcribeRecordModeProcessedAudio: controllerTranscribeRecordModeProcessedAudio,
      deleteFileIfExists,
      preprocessMeetingStereoAudio: controllerPreprocessMeetingStereoAudio,
      downmixWavToMono: controllerDownmixWavToMono,
      speakerLabelMode: getMeetingSpeakerLabels(),
      logger,
    }).finally(() => {
      retriesInFlight.delete(recordingId);
    });
    retriesInFlight.set(recordingId, promise);
    return promise;
  }

  async function controllerHasRecordingRetryAudio(recordingId) {
    return !!(await readRetryManifest(recordingId, { retryAudioRoot: getRetryAudioRoot(), fs, path }));
  }

  async function controllerDiscardRecordingRetryAudio(recordingId) {
    const dir = getRetryAudioDir(getRetryAudioRoot(), recordingId, path);
    if (dir) await fs.promises.rm(dir, { recursive: true, force: true });
  }

  function controllerPruneRecordingRetryAudio(existingRecordingIds) {
    return pruneRetryAudio({
      retryAudioRoot: getRetryAudioRoot(),
      fs,
      path,
      existingRecordingIds,
      logger,
    });
  }

  async function controllerAbortRecordModeSession(sessionId) {
    return abortRecordModeSession(sessionId, {
      recordModeSessions,
      stopNativeHelperProcess: controllerStopNativeHelperProcess,
      closeRecordModeSessionStream: controllerCloseRecordModeSessionStream,
      deleteFileIfExists,
      deleteRecording,
      finishResumedRecordingEntry,
      onLiveMeetingEnded,
      logger,
    });
  }

  function abortAllRecordModeSessions() {
    recordModeSessions.forEach((session, sessionId) => {
      // Quitting mid-meeting keeps what was transcribed live (unlike discarding a recording).
      if (session.resumeRecordingId && typeof finishResumedRecordingEntry === 'function') {
        const snapshot = session.liveTranscriber && typeof session.liveTranscriber.getSnapshot === 'function'
          ? session.liveTranscriber.getSnapshot()
          : null;
        finishResumedRecordingEntry(session.resumeRecordingId, {
          transcript: joinTranscripts(session.resumePrefix, snapshot ? snapshot.text : ''),
          addedDurationMs: Date.now() - session.startedAt,
          liveStatus: session.liveRecordingId ? 'interrupted' : '',
        });
        session.resumeRecordingId = '';
        session.liveRecordingId = '';
      } else if (session.liveRecordingId && typeof finishLiveRecordingEntry === 'function') {
        try {
          const snapshot = session.liveTranscriber && typeof session.liveTranscriber.getSnapshot === 'function'
            ? session.liveTranscriber.getSnapshot()
            : null;
          finishLiveRecordingEntry(session.liveRecordingId, {
            transcript: snapshot ? String(snapshot.text || '') : '',
            stats: { durationMs: Date.now() - session.startedAt, endedBecause: 'Escribolt quit during the meeting' },
            liveStatus: 'interrupted',
          });
          onLiveMeetingEnded({ recordingId: session.liveRecordingId, outcome: 'interrupted' });
        } catch (error) {
          logger.warn(`[record-mode] Could not save the live meeting on quit: ${error.message}`);
        }
        session.liveRecordingId = '';
      }
      controllerAbortRecordModeSession(sessionId).catch((error) => {
        logger.error(`[record-mode] Failed to abort session ${sessionId} during shutdown:`, error.message);
      });
    });
  }

  /** Rename a speaker in a meeting that is being transcribed live (both the new and the resumed part). */
  function renameLiveSpeaker({ recordingId, from, to } = {}) {
    let renamed = false;
    recordModeSessions.forEach((session) => {
      if (!recordingId || (session.liveRecordingId !== recordingId && session.resumeRecordingId !== recordingId)) return;
      if (session.resumePrefix) {
        const next = renameSpeakerInTranscript(session.resumePrefix, from, to);
        if (next !== session.resumePrefix) {
          session.resumePrefix = next;
          renamed = true;
        }
      }
      if (session.liveTranscriber && typeof session.liveTranscriber.renameSpeaker === 'function') {
        renamed = session.liveTranscriber.renameSpeaker(from, to) || renamed;
      }
    });
    return renamed;
  }

  return {
    abortAllRecordModeSessions,
    renameLiveSpeaker,
    abortRecordModeSession: controllerAbortRecordModeSession,
    discardRecordingRetryAudio: controllerDiscardRecordingRetryAudio,
    hasRecordingRetryAudio: controllerHasRecordingRetryAudio,
    pruneRecordingRetryAudio: controllerPruneRecordingRetryAudio,
    retryRecordingTranscription: controllerRetryRecordingTranscription,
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
  keepRecordModeAudioForRetry,
  pruneRetryAudio,
  retryRecordModeTranscription,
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
