/**
 * Live meeting transcripts.
 *
 * The native helper (with --live-pcm) streams 16 kHz mono PCM of the call audio
 * and the microphone on fd 3. We mix both into ONE track for Deepgram (so each
 * word is paid for and transcribed once) and keep each source's loudness per
 * 100 ms window on this Mac. A phrase whose sound is mostly on the mic channel is
 * "You", the same rule uploaded meetings use (see speakerLabels.js). Nothing here
 * runs a model locally: it is a loudness comparison.
 *
 * Label modes:
 *   off       plain text
 *   me-them   "You" / "Them"
 *   speakers  "You" / "Speaker 1, 2, 3" (needs Deepgram diarization on the stream,
 *             which only some plans get; otherwise it falls back to me-them)
 */

const {
  cleanSpeakerName,
  MIN_SELF_MIC_SHARE,
  OTHERS_LABEL,
  PAUSE_PARAGRAPH_SECONDS,
  SELF_LABEL,
  measureSpeakerChannelEnergy,
} = require('./speakerLabels');

const SAMPLE_RATE = 16000;
const WINDOW_SECONDS = 0.1;
const WINDOW_SAMPLES = SAMPLE_RATE * WINDOW_SECONDS;
const WINDOW_BYTES = WINDOW_SAMPLES * 2;
// Wait this long for a lagging source before filling it with silence.
const MAX_SOURCE_LAG_WINDOWS = 3;
// A source more than this far ahead is trimmed so the two stay in sync.
const MAX_SOURCE_BACKLOG_WINDOWS = 20;
// Audio kept while reconnecting (60 s). Older audio is dropped and the live
// transcript is marked incomplete, so the meeting falls back to an upload.
const MAX_PENDING_WINDOWS = 600;
const MAX_FRAME_BYTES = 1024 * 1024;
const PARAGRAPH_GAP_SECONDS = 1.5;
const RECONNECT_DELAYS_MS = [1000, 2000, 5000, 10000];
const CLOSE_TIMEOUT_MS = 15000;
const UPDATE_THROTTLE_MS = 200;

const LIVE_LABEL_MODES = ['off', 'me-them', 'speakers'];
// A phrase between this and MIN_SELF_MIC_SHARE is "You" only if its Deepgram
// speaker is mostly you.
const UNCLEAR_SELF_MIC_SHARE = 0.4;

// Silence gate: Deepgram bills every second of audio it receives, silence
// included. Quiet stretches are not sent; KeepAlive holds the stream open.
const GATE_MIN_MEAN_SQUARE = 2e-5; // about -47 dBFS: below this is silence
const GATE_MAX_THRESHOLD = 1e-3; // about -30 dBFS: speech always opens the gate
const GATE_NOISE_RATIO = 6; // speech is this far above the room's noise floor
const GATE_NOISE_HISTORY_WINDOWS = 300; // 30 s
const GATE_NOISE_PERCENTILE = 0.1;
const GATE_HANGOVER_WINDOWS = 15; // keep sending 1.5 s after speech (word endings)
const GATE_PREROLL_WINDOWS = 3; // and the 300 ms before it (word beginnings)
const KEEPALIVE_EVERY_WINDOWS = 50; // 5 s; Deepgram closes idle streams after ~10 s
// This long without speech and the widget asks "Still in a meeting?".
const LONG_SILENCE_WINDOWS = 10 * 60 * 10; // 10 min

/** Decides per 100 ms window whether there is anything worth transcribing. */
function createSilenceGate() {
  const history = [];
  let open = false;
  let hangover = 0;
  function threshold() {
    if (history.length < 10) return GATE_MIN_MEAN_SQUARE;
    const sorted = [...history].sort((a, b) => a - b);
    const floor = sorted[Math.floor((sorted.length - 1) * GATE_NOISE_PERCENTILE)];
    return Math.min(GATE_MAX_THRESHOLD, Math.max(GATE_MIN_MEAN_SQUARE, floor * GATE_NOISE_RATIO));
  }
  return {
    /** 'open' (speech starts: send the pre-roll too), 'send', 'close' (last window), or 'skip'. */
    next(energy) {
      const speech = energy >= threshold();
      history.push(energy);
      if (history.length > GATE_NOISE_HISTORY_WINDOWS) history.shift();
      if (speech) {
        hangover = GATE_HANGOVER_WINDOWS;
        if (!open) {
          open = true;
          return 'open';
        }
        return 'send';
      }
      if (!open) return 'skip';
      hangover -= 1;
      if (hangover > 0) return 'send';
      open = false;
      return 'close';
    },
  };
}

/**
 * Deepgram's timestamps count only the audio it received. This maps a position
 * in the sent audio back to the meeting's own time (so labels and pauses line up).
 */
function createStreamTimeline() {
  const spans = []; // { stream, meeting } window indexes where a sent stretch starts
  return {
    add(streamIndex, meetingIndex) {
      const last = spans[spans.length - 1];
      if (!last || last.meeting + (streamIndex - last.stream) !== meetingIndex) {
        spans.push({ stream: streamIndex, meeting: meetingIndex });
      }
    },
    toMeetingSeconds(streamSeconds) {
      const position = streamSeconds / WINDOW_SECONDS;
      let low = 0;
      let high = spans.length - 1;
      let found = null;
      while (low <= high) {
        const middle = (low + high) >> 1;
        if (spans[middle].stream <= position + 1e-9) {
          found = spans[middle];
          low = middle + 1;
        } else {
          high = middle - 1;
        }
      }
      if (!found) return streamSeconds;
      return (found.meeting + (position - found.stream)) * WINDOW_SECONDS;
    },
  };
}

const SENTENCE_END = /[.?!…]["')\]]*$/;
const SHORT_RUN_WORDS = 4;

function wordsOf(text) {
  return String(text || '').split(/\s+/).filter(Boolean);
}

/**
 * Tidy where one speaker hands over to the next. Deepgram's speaker changes
 * often land a word or two off:
 * - "…did not receive it? I I | B: don't recall": the words after A's last
 *   sentence belong to B;
 * - "A: ask Jessica to | B: send this to | A: Fabian": a short piece in the
 *   middle of A's sentence is A's.
 * "You" comes from the mic, so it is never reassigned by this.
 */
function smoothSpeakerTurns(segments, labels) {
  const runs = segments.map((segment, index) => ({ ...segment, label: labels[index] || null }));
  for (let i = 1; i < runs.length - 1; i += 1) {
    const previous = runs[i - 1];
    const current = runs[i];
    const next = runs[i + 1];
    if (!current.label || current.label === SELF_LABEL || previous.label !== next.label || current.label === previous.label) continue;
    if (wordsOf(current.text).length <= SHORT_RUN_WORDS && !SENTENCE_END.test(String(previous.text).trim())) {
      current.label = previous.label;
    }
  }
  for (let i = 0; i < runs.length - 1; i += 1) {
    const current = runs[i];
    const next = runs[i + 1];
    if (!current.label || !next.label || current.label === next.label) continue;
    const text = String(current.text).trim();
    if (SENTENCE_END.test(text)) continue;
    const words = wordsOf(text);
    let lastEnd = -1;
    words.forEach((word, index) => { if (SENTENCE_END.test(word)) lastEnd = index; });
    const tail = words.slice(lastEnd + 1);
    if (lastEnd < 0 || !tail.length || tail.length > SHORT_RUN_WORDS) continue;
    current.text = words.slice(0, lastEnd + 1).join(' ');
    next.text = `${tail.join(' ')} ${String(next.text).trim()}`;
    next.start = Math.min(next.start, current.end);
  }
  const kept = runs.filter((run) => String(run.text).trim());
  return { segments: kept, labels: kept.map((run) => run.label) };
}

// "Too few words" check: when someone was clearly talking (call audio RMS above
// about -35 dBFS, or mic RMS above about -30 dBFS) for a while but almost
// nothing came back, the stream likely used the wrong language. The caller then
// uploads with language detection. The mic counts too, so an in-person meeting
// (mic only, silent call audio) gets the same check. Its threshold is higher so
// room noise and a fan don't count as speech.
const VOICED_SYSTEM_MEAN_SQUARE = 3e-4;
const VOICED_MIC_MEAN_SQUARE = 1e-3;
const MIN_VOICED_SECONDS_FOR_CHECK = 15;
const MIN_WORDS_PER_VOICED_SECOND = 0.8;

/** Why the server refused the live stream: free credits used up, plan hours used up, or sign-in. */
function resolveUnavailableReason(message = '') {
  const text = String(message || '').toUpperCase();
  if (text.includes('TRIAL_EXHAUSTED')) return 'trial-exhausted';
  if (text.includes('QUOTA_EXCEEDED') || text.includes('LIMIT_EXCEEDED')) return 'quota';
  return 'auth';
}

/** True when far fewer words came back than the call's speech should give. */
function isLiveTranscriptTooThin({ voicedSeconds = 0, words = 0 } = {}) {
  return voicedSeconds >= MIN_VOICED_SECONDS_FOR_CHECK
    && words < voicedSeconds * MIN_WORDS_PER_VOICED_SECOND;
}

/** Parses fd-3 frames: [1 byte source][UInt32 LE byte count][Int16 LE samples]. */
function createPcmFrameParser(onFrame) {
  let pending = Buffer.alloc(0);
  return function parse(chunk) {
    pending = pending.length ? Buffer.concat([pending, chunk]) : Buffer.from(chunk);
    while (pending.length >= 5) {
      const sourceByte = pending[0];
      const length = pending.readUInt32LE(1);
      if (length > MAX_FRAME_BYTES || length % 2 !== 0) {
        // Out of sync: drop what we have rather than misread audio.
        pending = Buffer.alloc(0);
        return;
      }
      if (pending.length < 5 + length) return;
      const samples = Buffer.from(pending.subarray(5, 5 + length));
      pending = pending.subarray(5 + length);
      onFrame(sourceByte === 1 ? 'mic' : 'system', samples);
    }
  };
}

function meanSquare(buffer) {
  const count = Math.floor(buffer.length / 2);
  if (!count) return 0;
  let sum = 0;
  for (let i = 0; i < count; i += 1) {
    const sample = buffer.readInt16LE(i * 2) / 32768;
    sum += sample * sample;
  }
  return sum / count;
}

// On speakers the mic also hears the call a moment later; that bleed would be
// transcribed twice. When the mic is much quieter than the call it is only bleed,
// so it is turned down (not off, so talking over someone still comes through).
const MIC_BLEED_RATIO = 0.25;
const MIC_BLEED_GAIN = 0.15;

function micGainFor(micEnergy, systemEnergy, bleedRatio = MIC_BLEED_RATIO) {
  return systemEnergy > 0 && micEnergy < systemEnergy * bleedRatio ? MIC_BLEED_GAIN : 1;
}

// How loud the call is on the mic depends on the speaker volume and how close
// the mic is, so the bleed ratio is learned: the typical mic/call energy ratio
// while the call talks (a low percentile, so your own talking doesn't count),
// times a margin. Your voice is far louder on the mic than that echo.
const ECHO_HISTORY_WINDOWS = 150;
const ECHO_MIN_SAMPLES = 20;
const ECHO_PERCENTILE = 0.3;
const ECHO_MARGIN = 4;
const MAX_MIC_BLEED_RATIO = 2;

function createEchoEstimator() {
  const ratios = [];
  return {
    observe(micEnergy, systemEnergy) {
      if (systemEnergy < VOICED_SYSTEM_MEAN_SQUARE) return;
      ratios.push(micEnergy / systemEnergy);
      if (ratios.length > ECHO_HISTORY_WINDOWS) ratios.shift();
    },
    /** Typical mic/call energy ratio of the echo (0 until there is enough call audio). */
    typicalRatio() {
      if (ratios.length < ECHO_MIN_SAMPLES) return 0;
      const sorted = [...ratios].sort((a, b) => a - b);
      return sorted[Math.floor((sorted.length - 1) * ECHO_PERCENTILE)];
    },
    bleedRatio() {
      const typical = this.typicalRatio();
      if (!typical) return MIC_BLEED_RATIO;
      return Math.min(MAX_MIC_BLEED_RATIO, Math.max(MIC_BLEED_RATIO, typical * ECHO_MARGIN));
    },
    /** Mic energy minus the expected echo, so the echo isn't mistaken for you. */
    ownMicEnergy(micEnergy, systemEnergy) {
      return Math.max(0, micEnergy - this.typicalRatio() * 2 * systemEnergy);
    },
  };
}

function mixWindows(system, mic, micGain = 1) {
  const out = Buffer.alloc(WINDOW_BYTES);
  for (let i = 0; i < WINDOW_SAMPLES; i += 1) {
    const value = system.readInt16LE(i * 2) + Math.round(mic.readInt16LE(i * 2) * micGain);
    out.writeInt16LE(Math.max(-32768, Math.min(32767, value)), i * 2);
  }
  return out;
}

/**
 * Lines the call audio and the mic up in 100 ms windows and mixes them.
 * expectMicrophone: wait for the mic too (up to 300 ms) so the first moments
 * aren't mixed without it. onWindow({ mixed, micEnergy, systemEnergy })
 */
function createLiveAudioMixer({ onWindow, expectMicrophone = false }) {
  const queues = { system: Buffer.alloc(0), mic: Buffer.alloc(0) };
  const seen = { system: false, mic: false };
  const silence = Buffer.alloc(WINDOW_BYTES);
  const echo = createEchoEstimator();

  function take(source) {
    const queue = queues[source];
    if (queue.length >= WINDOW_BYTES) {
      queues[source] = queue.subarray(WINDOW_BYTES);
      return queue.subarray(0, WINDOW_BYTES);
    }
    queues[source] = Buffer.alloc(0);
    if (!queue.length) return silence;
    const padded = Buffer.alloc(WINDOW_BYTES);
    queue.copy(padded);
    return padded;
  }

  function drain() {
    const active = ['system', 'mic'].filter((source) => seen[source] || source === 'system' || expectMicrophone);
    while (active.length) {
      const allReady = active.every((source) => queues[source].length >= WINDOW_BYTES);
      const lagging = active.some((source) => queues[source].length >= WINDOW_BYTES * MAX_SOURCE_LAG_WINDOWS);
      if (!allReady && !lagging) return;
      const system = take('system');
      const mic = take('mic');
      const micEnergy = seen.mic ? meanSquare(mic) : 0;
      const systemEnergy = meanSquare(system);
      if (seen.mic) echo.observe(micEnergy, systemEnergy);
      onWindow({
        mixed: mixWindows(system, mic, micGainFor(micEnergy, systemEnergy, echo.bleedRatio())),
        // For "You" labels: what the mic heard beyond the call's echo.
        micEnergy: echo.ownMicEnergy(micEnergy, systemEnergy),
        systemEnergy,
      });
      active.forEach((source) => {
        const maxBytes = WINDOW_BYTES * MAX_SOURCE_BACKLOG_WINDOWS;
        if (queues[source].length > maxBytes) {
          queues[source] = queues[source].subarray(queues[source].length - maxBytes);
        }
      });
    }
  }

  return {
    push(source, samples) {
      if (source !== 'system' && source !== 'mic') return;
      seen[source] = true;
      queues[source] = queues[source].length ? Buffer.concat([queues[source], samples]) : samples;
      drain();
    },
    hasMicrophone: () => seen.mic,
  };
}

function wordText(word) {
  return String((word && (word.punctuated_word || word.word)) || '').trim();
}

/** Split a final Deepgram result into runs by speaker (one run without diarization). */
function splitResultIntoRuns(result, { offsetSeconds = 0, connectionIndex = 0, toMeetingSeconds = null } = {}) {
  const at = (seconds) => (typeof toMeetingSeconds === 'function'
    ? toMeetingSeconds(offsetSeconds + seconds)
    : offsetSeconds + seconds);
  const alternative = result && result.channel && Array.isArray(result.channel.alternatives)
    ? result.channel.alternatives[0]
    : null;
  if (!alternative) return [];
  const words = Array.isArray(alternative.words) ? alternative.words : [];
  if (!words.length) {
    const text = String(alternative.transcript || '').trim();
    if (!text) return [];
    const begin = Number(result.start) || 0;
    return [{ start: at(begin), end: at(begin + (Number(result.duration) || 0)), text, speakerKey: null }];
  }
  const runs = [];
  words.forEach((word) => {
    const text = wordText(word);
    if (!text) return;
    const speakerKey = Number.isInteger(word.speaker) ? `${connectionIndex}:${word.speaker}` : null;
    const start = at(Number(word.start) || 0);
    const end = at(Number(word.end) || 0);
    const previous = runs[runs.length - 1];
    if (previous && previous.speakerKey === speakerKey) {
      previous.text = `${previous.text} ${text}`;
      previous.end = end;
      return;
    }
    runs.push({ start, end, text, speakerKey });
  });
  return runs;
}

/**
 * Decide labels for segments from the per-window loudness.
 * activity = { windowSeconds, left: mic[], right: system[] }
 */
function labelLiveSegments(segments, { activity, mode, hasMicrophone, diarized }) {
  if (mode === 'off') return segments.map(() => null);
  const shareOf = (entry) => {
    const energy = entry.mic + entry.system;
    return energy > 0 ? entry.mic / energy : 0;
  };
  const isSelfSegment = (segment) => {
    if (!hasMicrophone) return false;
    const totals = measureSpeakerChannelEnergy([{ ...segment, speaker: 0 }], activity).get(0);
    return !!totals && shareOf(totals) >= MIN_SELF_MIC_SHARE;
  };

  if (mode === 'speakers' && diarized) {
    // "You" is decided per phrase from the mic, not per Deepgram speaker: the
    // diarizer can merge your voice with someone on the call (or with the
    // echo of the call on speakers), which used to flip your earlier lines to
    // "Speaker 1". A Deepgram speaker that is mostly you also keeps short,
    // unclear phrases as "You".
    const bySpeaker = measureSpeakerChannelEnergy(
      segments.map((segment) => ({ ...segment, speaker: segment.speakerKey || 'unknown' })),
      activity,
    );
    const numbers = new Map();
    let next = 1;
    return segments.map((segment) => {
      const key = segment.speakerKey || 'unknown';
      if (hasMicrophone) {
        const own = measureSpeakerChannelEnergy([{ ...segment, speaker: 0 }], activity).get(0);
        const ownShare = own ? shareOf(own) : 0;
        const totals = bySpeaker.get(key);
        const speakerIsSelf = !!totals && shareOf(totals) >= MIN_SELF_MIC_SHARE;
        if (ownShare >= MIN_SELF_MIC_SHARE || (speakerIsSelf && ownShare >= UNCLEAR_SELF_MIC_SHARE)) return SELF_LABEL;
      }
      if (!numbers.has(key)) {
        numbers.set(key, `Speaker ${next}`);
        next += 1;
      }
      return numbers.get(key);
    });
  }

  // me-them (and speakers without live diarization): needs the mic to know who "You" is.
  if (!hasMicrophone) return segments.map(() => null);
  return segments.map((segment) => (isSelfSegment(segment) ? SELF_LABEL : OTHERS_LABEL));
}

/** Paragraphs: consecutive segments by the same label merge; a pause starts a new one. */
function buildLiveParagraphs(segments, labels) {
  const paragraphs = [];
  segments.forEach((segment, index) => {
    const label = labels[index] || null;
    const previous = paragraphs[paragraphs.length - 1];
    const gap = label === null ? PARAGRAPH_GAP_SECONDS : PAUSE_PARAGRAPH_SECONDS;
    const continues = previous
      && previous.label === label
      && segment.start - previous.end < gap;
    if (continues) {
      previous.text = `${previous.text} ${segment.text}`;
      previous.end = segment.end;
      return;
    }
    paragraphs.push({ label, text: segment.text, start: segment.start, end: segment.end });
  });
  return paragraphs;
}

function formatLiveTranscript(paragraphs) {
  return paragraphs
    .map((paragraph) => (paragraph.label ? `${paragraph.label}: ${paragraph.text}` : paragraph.text))
    .join('\n\n')
    .trim();
}

/**
 * @param {object} deps
 * @param {(handlers) => Promise<object>} deps.openConnection - opens one Deepgram stream:
 *   resolves { connection: {send, close, waitForReady, waitForClose}, diarized: boolean }.
 *   handlers: { onResult(msg), onUnexpectedClose(error) }
 * @param {'off'|'me-them'|'speakers'} deps.labelMode
 * @param {(update) => void} [deps.onUpdate]
 * @param {(text) => string} [deps.applySpeechDictionary] - finished-text clean-up: Dictionary
 *   replacements and built-in filler removal (see voice/fillerWords.js)
 */
function createLiveMeetingTranscriber({
  openConnection,
  labelMode = 'speakers',
  expectMicrophone = false,
  onUpdate = () => {},
  applySpeechDictionary = (text) => text,
  logger = console,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
  now = () => Date.now(),
  // Called once after longSilenceWindows without speech, and when speech returns.
  onLongSilence = () => {},
  onSoundResumed = () => {},
  longSilenceWindows = LONG_SILENCE_WINDOWS,
  reconnectDelaysMs = RECONNECT_DELAYS_MS,
  closeTimeoutMs = CLOSE_TIMEOUT_MS,
} = {}) {
  const mode = LIVE_LABEL_MODES.includes(labelMode) ? labelMode : 'speakers';
  const activity = { windowSeconds: WINDOW_SECONDS, left: [], right: [] };
  const segments = [];
  let partial = null;
  let connection = null;
  let connectionIndex = -1;
  // Positions in the audio Deepgram receives (the gate skips silence).
  let connectionStartStream = 0;
  let streamWindows = 0;
  let sentWindows = 0;
  let pending = []; // { audio, stream } waiting for a (re)connection
  const gate = createSilenceGate();
  const timeline = createStreamTimeline();
  let preroll = []; // recent quiet windows, sent when speech starts
  let quietWindows = 0;
  let longSilenceReported = false;
  // Why live transcription stopped: 'trial-exhausted' | 'quota' | 'auth' | ''.
  let unavailableReason = '';
  let state = 'connecting';
  let diarized = false;
  let complete = true;
  let finishing = false;
  let finished = false;
  let reconnectAttempt = 0;
  let reconnectTimer = null;
  let updateTimer = null;
  let lastUpdateAt = 0;
  let lastError = '';
  // For the end-of-meeting log line: what Deepgram got and what came back.
  const counters = { results: 0, finals: 0, words: 0, voicedWindows: 0 };
  let tooFewWords = false;
  const mixer = createLiveAudioMixer({ onWindow: handleWindow, expectMicrophone });

  // Names the user gave speakers: automatic label ("Speaker 1") -> name ("Eric").
  const speakerNames = new Map();

  function snapshot() {
    const labels = labelLiveSegments(segments, {
      activity,
      mode,
      hasMicrophone: mixer.hasMicrophone(),
      diarized,
    }).map((label) => (label ? (speakerNames.get(label) || label) : label));
    const smoothed = smoothSpeakerTurns(segments, labels);
    const paragraphs = buildLiveParagraphs(smoothed.segments, smoothed.labels);
    return {
      state,
      labelMode: mode,
      diarized,
      hasMicrophone: mixer.hasMicrophone(),
      paragraphs: paragraphs.map(({ label, text }) => ({ label, text })),
      partial: partial ? { text: partial.text } : null,
      text: formatLiveTranscript(paragraphs),
      seconds: Math.round(activity.left.length * WINDOW_SECONDS),
      complete,
      tooFewWords,
      unavailableReason,
      error: lastError,
    };
  }

  function emitUpdate({ immediate = false } = {}) {
    if (updateTimer) return;
    const wait = immediate ? 0 : Math.max(0, UPDATE_THROTTLE_MS - (now() - lastUpdateAt));
    const fire = () => {
      updateTimer = null;
      lastUpdateAt = now();
      try {
        onUpdate(snapshot());
      } catch (error) {
        logger.warn('[live-meeting] update handler failed:', error && error.message);
      }
    };
    if (wait === 0) {
      fire();
      return;
    }
    updateTimer = setTimeoutFn(fire, wait);
  }

  function setState(next) {
    if (state === next) return;
    state = next;
    emitUpdate({ immediate: true });
  }

  function handleWindow({ mixed, micEnergy, systemEnergy }) {
    const meetingIndex = activity.left.length;
    activity.left.push(micEnergy);
    activity.right.push(systemEnergy);
    if (systemEnergy >= VOICED_SYSTEM_MEAN_SQUARE || micEnergy >= VOICED_MIC_MEAN_SQUARE) {
      counters.voicedWindows += 1;
    }
    if (finished) return;
    const decision = gate.next(meanSquare(mixed));
    if (decision === 'skip') {
      preroll.push({ audio: mixed, meetingIndex });
      if (preroll.length > GATE_PREROLL_WINDOWS) preroll.shift();
      quietWindows += 1;
      if (quietWindows >= longSilenceWindows && !longSilenceReported) {
        longSilenceReported = true;
        notify(onLongSilence, { silentSeconds: Math.round(quietWindows * WINDOW_SECONDS) });
      }
      if (quietWindows % KEEPALIVE_EVERY_WINDOWS === 0 && connection && state === 'live'
        && typeof connection.keepAlive === 'function') {
        connection.keepAlive();
      }
      return;
    }
    if (decision === 'open') {
      preroll.forEach((entry) => queueForStream(entry.audio, entry.meetingIndex));
      preroll = [];
    }
    quietWindows = 0;
    if (longSilenceReported) {
      longSilenceReported = false;
      notify(onSoundResumed);
    }
    queueForStream(mixed, meetingIndex);
    if (decision === 'close' && connection && state === 'live' && typeof connection.finalize === 'function') {
      // Speech paused: get its last words now rather than when it resumes.
      connection.finalize();
    }
  }

  function notify(callback, payload) {
    try {
      callback(payload);
    } catch (error) {
      logger.warn(`[live-meeting] Silence callback failed: ${error && error.message}`);
    }
  }

  function queueForStream(audio, meetingIndex) {
    const streamIndex = streamWindows;
    streamWindows += 1;
    timeline.add(streamIndex, meetingIndex);
    if (connection && state === 'live') {
      connection.send(audio);
      sentWindows += 1;
      return;
    }
    pending.push({ audio, stream: streamIndex });
    if (pending.length > MAX_PENDING_WINDOWS) {
      pending.shift();
      if (complete) {
        complete = false;
        logger.warn('[live-meeting] Audio dropped while reconnecting; the meeting will be uploaded at the end.');
      }
    }
  }

  function handleResult(index, message) {
    if (index !== connectionIndex || !message || message.type !== 'Results') return;
    counters.results += 1;
    const offsetSeconds = connectionStartStream * WINDOW_SECONDS;
    if (!message.is_final) {
      const alternative = message.channel && message.channel.alternatives ? message.channel.alternatives[0] : null;
      const text = String((alternative && alternative.transcript) || '').trim();
      partial = text ? { text: applySpeechDictionary(text) } : null;
      emitUpdate();
      return;
    }
    partial = null;
    counters.finals += 1;
    splitResultIntoRuns(message, {
      offsetSeconds,
      connectionIndex: index,
      toMeetingSeconds: timeline.toMeetingSeconds,
    }).forEach((run) => {
      counters.words += run.text.split(/\s+/).filter(Boolean).length;
      // Clean-up (Dictionary, filler words) can leave nothing, e.g. "Um."
      const text = applySpeechDictionary(run.text);
      if (String(text || '').trim()) segments.push({ ...run, text });
    });
    emitUpdate();
  }

  function flushPending() {
    while (pending.length && connection && state === 'live') {
      connection.send(pending.shift().audio);
      sentWindows += 1;
    }
  }

  async function connect() {
    if (finished) return;
    const index = connectionIndex + 1;
    try {
      const opened = await openConnection({
        onResult: (message) => handleResult(index, message),
        onUnexpectedClose: (error) => handleUnexpectedClose(index, error),
      });
      await opened.connection.waitForReady();
      if (finished) {
        opened.connection.close();
        return;
      }
      connection = opened.connection;
      connectionIndex = index;
      diarized = opened.diarized === true;
      // Deepgram's clock for this connection starts at the first audio it gets.
      connectionStartStream = pending.length ? pending[0].stream : streamWindows;
      reconnectAttempt = 0;
      lastError = '';
      state = 'live';
      flushPending();
      emitUpdate({ immediate: true });
    } catch (error) {
      lastError = error && error.message ? error.message : String(error || 'Live transcript connection failed');
      logger.warn(`[live-meeting] Could not connect: ${lastError}`);
      if (isFatal(error)) {
        complete = false;
        unavailableReason = resolveUnavailableReason(lastError);
        setState('unavailable');
        return;
      }
      scheduleReconnect();
    }
  }

  function isFatal(error) {
    const message = String((error && error.message) || '');
    return /QUOTA_EXCEEDED|TRIAL_EXHAUSTED|LIMIT_EXCEEDED|401|403/.test(message);
  }

  function handleUnexpectedClose(index, error) {
    if (index !== connectionIndex || finishing || finished) return;
    // Audio in flight on the dropped connection may never be transcribed.
    complete = false;
    connection = null;
    lastError = error && error.message ? error.message : 'Live transcript connection dropped';
    logger.warn(`[live-meeting] ${lastError}; reconnecting.`);
    scheduleReconnect();
  }

  function scheduleReconnect() {
    if (finished || finishing || reconnectTimer) return;
    setState('reconnecting');
    const delay = reconnectDelaysMs[Math.min(reconnectAttempt, reconnectDelaysMs.length - 1)];
    reconnectAttempt += 1;
    reconnectTimer = setTimeoutFn(() => {
      reconnectTimer = null;
      void connect();
    }, delay);
  }

  function withTimeout(promise, ms) {
    let timer = null;
    return Promise.race([
      promise,
      new Promise((resolve) => { timer = setTimeoutFn(() => resolve('timeout'), ms); }),
    ]).finally(() => clearTimeoutFn(timer));
  }

  return {
    start() {
      void connect();
      emitUpdate({ immediate: true });
    },
    /** Raw fd-3 bytes from the helper. */
    pushHelperBytes: createPcmFrameParser((source, samples) => mixer.push(source, samples)),
    pushSamples: (source, samples) => mixer.push(source, samples),
    /**
     * Send what's left, close the stream, and wait for the final words.
     * complete=false means audio was lost; the caller should upload instead.
     */
    async finish() {
      if (finished) return snapshot();
      finishing = true;
      if (reconnectTimer) {
        clearTimeoutFn(reconnectTimer);
        reconnectTimer = null;
      }
      if (pending.length) {
        if (connection && state === 'live') flushPending();
        else complete = false;
      }
      if (connection) {
        const closed = await withTimeout(connection.close(), closeTimeoutMs);
        if (closed === 'timeout') {
          complete = false;
          logger.warn('[live-meeting] Timed out waiting for the last words.');
        }
      } else {
        complete = false;
      }
      finished = true;
      if (updateTimer) {
        clearTimeoutFn(updateTimer);
        updateTimer = null;
      }
      partial = null;
      state = 'finished';
      const voicedSeconds = Math.round(counters.voicedWindows * WINDOW_SECONDS);
      if (isLiveTranscriptTooThin({ voicedSeconds, words: counters.words })) {
        tooFewWords = true;
        complete = false;
        logger.warn(`[live-meeting] Only ${counters.words} words for ${voicedSeconds}s of speech; `
          + 'uploading the recording with language detection instead.');
      }
      logger.log(`[live-meeting] Stream ended: ${Math.round(sentWindows * WINDOW_SECONDS)}s sent `
        + `of ${Math.round(activity.left.length * WINDOW_SECONDS)}s (silence skipped), `
        + `${counters.results} results (${counters.finals} final), ${counters.words} words, `
        + `speech ${voicedSeconds}s, mic ${mixer.hasMicrophone() ? 'heard' : 'never heard'}, complete=${complete}`);
      const result = snapshot();
      try {
        onUpdate(result);
      } catch (_error) {
        // Ignore UI errors at the end.
      }
      return { ...result, segmentCount: segments.length };
    },
    getSnapshot: snapshot,
    /** "Keep recording": count the silence again from now. */
    resetSilence() {
      quietWindows = 0;
      longSilenceReported = false;
    },
    /** Rename a speaker as currently shown ("Speaker 1" or a name given earlier). */
    renameSpeaker(from, to) {
      const source = cleanSpeakerName(from);
      const target = cleanSpeakerName(to);
      if (!source || !target) return false;
      let renamed = false;
      const automatic = new Set(labelLiveSegments(segments, {
        activity, mode, hasMicrophone: mixer.hasMicrophone(), diarized,
      }).filter(Boolean));
      automatic.forEach((label) => {
        if ((speakerNames.get(label) || label) !== source) return;
        if (label === target) speakerNames.delete(label); else speakerNames.set(label, target);
        renamed = true;
      });
      if (renamed) emitUpdate({ immediate: true });
      return renamed;
    },
  };
}

module.exports = {
  LIVE_LABEL_MODES,
  createEchoEstimator,
  createSilenceGate,
  createStreamTimeline,
  micGainFor,
  smoothSpeakerTurns,
  OTHERS_LABEL,
  WINDOW_BYTES,
  WINDOW_SAMPLES,
  buildLiveParagraphs,
  createLiveAudioMixer,
  createLiveMeetingTranscriber,
  createPcmFrameParser,
  formatLiveTranscript,
  isLiveTranscriptTooThin,
  resolveUnavailableReason,
  labelLiveSegments,
  splitResultIntoRuns,
};
