/**
 * Turn Deepgram diarized utterances into a speaker-labelled meeting transcript.
 *
 * When the recording has separate microphone and system-audio tracks we know
 * which channel each moment of speech came from. The diarized speaker whose
 * speech is mostly on the microphone channel is labelled "You"; everyone else
 * is "Speaker 1", "Speaker 2", ... in order of first appearance.
 */

const SELF_LABEL = 'You';
const OTHERS_LABEL = 'Them';
// Share of a speaker's energy that must come from the microphone channel
// before we call them "You". Remote voices land on the system channel (and
// only leak into the mic when the user is not on headphones), so their share
// stays well below this.
const MIN_SELF_MIC_SHARE = 0.65;
// Ignore speakers with too little speech to judge reliably.
const MIN_SELF_SPEECH_SECONDS = 2;
// A pause this long starts a new paragraph, even for the same speaker.
const PAUSE_PARAGRAPH_SECONDS = 2;

/** Same speaker and no long pause: the text joins the previous paragraph. */
function continuesParagraph(previous, key, start) {
  return !!previous && previous.key === key && start - previous.end < PAUSE_PARAGRAPH_SECONDS;
}

function sumWindowEnergy(values, startIndex, endIndex) {
  let total = 0;
  for (let i = startIndex; i < endIndex && i < values.length; i += 1) {
    total += Number(values[i]) || 0;
  }
  return total;
}

/**
 * @param {Array<{start:number,end:number,speaker:number}>} utterances
 * @param {{windowSeconds:number,left:number[],right:number[]}} activity - left = mic, right = system
 * @returns {Map<number, {mic:number, system:number, seconds:number}>}
 */
function measureSpeakerChannelEnergy(utterances = [], activity = null) {
  const totals = new Map();
  if (!activity || !(activity.windowSeconds > 0)) {
    return totals;
  }
  utterances.forEach((utterance) => {
    const start = Math.max(0, Number(utterance.start) || 0);
    const end = Math.max(start, Number(utterance.end) || 0);
    const startIndex = Math.floor(start / activity.windowSeconds);
    const endIndex = Math.max(startIndex + 1, Math.ceil(end / activity.windowSeconds));
    const entry = totals.get(utterance.speaker) || { mic: 0, system: 0, seconds: 0 };
    entry.mic += sumWindowEnergy(activity.left || [], startIndex, endIndex);
    entry.system += sumWindowEnergy(activity.right || [], startIndex, endIndex);
    entry.seconds += end - start;
    totals.set(utterance.speaker, entry);
  });
  return totals;
}

function findSelfSpeaker(utterances, activity) {
  const totals = measureSpeakerChannelEnergy(utterances, activity);
  let best = null;
  totals.forEach((entry, speaker) => {
    const energy = entry.mic + entry.system;
    if (energy <= 0 || entry.seconds < MIN_SELF_SPEECH_SECONDS) return;
    const micShare = entry.mic / energy;
    if (micShare >= MIN_SELF_MIC_SHARE && (!best || micShare > best.micShare)) {
      best = { speaker, micShare };
    }
  });
  return best ? best.speaker : null;
}

/**
 * @returns {Map<number, string>} speaker id -> display label
 */
function assignSpeakerLabels(utterances = [], { activity = null } = {}) {
  const labels = new Map();
  const selfSpeaker = findSelfSpeaker(utterances, activity);
  let nextNumber = 1;
  utterances.forEach((utterance) => {
    if (labels.has(utterance.speaker)) return;
    if (utterance.speaker === selfSpeaker) {
      labels.set(utterance.speaker, SELF_LABEL);
      return;
    }
    labels.set(utterance.speaker, `Speaker ${nextNumber}`);
    nextNumber += 1;
  });
  return labels;
}

/**
 * Build "Label: text" paragraphs, merging consecutive turns by one speaker.
 * Returns null when there is nothing to label (no utterances or a single
 * speaker), so callers keep Deepgram's plain transcript.
 */
function buildSpeakerTranscript(utterances = [], { activity = null } = {}) {
  const clean = (Array.isArray(utterances) ? utterances : [])
    .filter((entry) => entry && String(entry.transcript || '').trim())
    .map((entry) => ({
      start: Number(entry.start) || 0,
      end: Number(entry.end) || 0,
      speaker: Number.isInteger(entry.speaker) ? entry.speaker : 0,
      transcript: String(entry.transcript).trim(),
    }))
    .sort((a, b) => a.start - b.start);

  const distinctSpeakers = new Set(clean.map((entry) => entry.speaker));
  if (distinctSpeakers.size < 2) {
    return null;
  }

  const labels = assignSpeakerLabels(clean, { activity });
  const paragraphs = [];
  clean.forEach((entry) => {
    const previous = paragraphs[paragraphs.length - 1];
    if (continuesParagraph(previous, entry.speaker, entry.start)) {
      previous.text = `${previous.text} ${entry.transcript}`;
      previous.end = entry.end;
      return;
    }
    paragraphs.push({ key: entry.speaker, speaker: entry.speaker, text: entry.transcript, end: entry.end });
  });

  return {
    text: paragraphs
      .map((paragraph) => `${labels.get(paragraph.speaker)}: ${paragraph.text}`)
      .join('\n\n'),
    speakers: Array.from(labels.values()),
    hasSelfLabel: Array.from(labels.values()).includes(SELF_LABEL),
  };
}

/**
 * "You" / "Them" labels from the mic channel alone: each utterance mostly on the
 * mic is "You", everything else "Them". Returns null without mic/system activity.
 */
function buildMeThemTranscript(utterances = [], { activity = null } = {}) {
  if (!activity || !(activity.windowSeconds > 0)) return null;
  const clean = (Array.isArray(utterances) ? utterances : [])
    .filter((entry) => entry && String(entry.transcript || '').trim())
    .map((entry) => ({
      start: Number(entry.start) || 0,
      end: Number(entry.end) || 0,
      transcript: String(entry.transcript).trim(),
    }))
    .sort((a, b) => a.start - b.start);
  if (!clean.length) return null;

  const paragraphs = [];
  clean.forEach((entry) => {
    const totals = measureSpeakerChannelEnergy([{ ...entry, speaker: 0 }], activity).get(0);
    const energy = totals ? totals.mic + totals.system : 0;
    const label = energy > 0 && totals.mic / energy >= MIN_SELF_MIC_SHARE ? SELF_LABEL : OTHERS_LABEL;
    const previous = paragraphs[paragraphs.length - 1];
    if (continuesParagraph(previous, label, entry.start)) {
      previous.text = `${previous.text} ${entry.transcript}`;
      previous.end = entry.end;
      return;
    }
    paragraphs.push({ key: label, label, text: entry.transcript, end: entry.end });
  });
  const labels = Array.from(new Set(paragraphs.map((paragraph) => paragraph.label)));
  return {
    text: paragraphs.map((paragraph) => `${paragraph.label}: ${paragraph.text}`).join('\n\n'),
    speakers: labels,
    hasSelfLabel: labels.includes(SELF_LABEL),
  };
}

/**
 * Local (Whisper) transcripts have timed segments with word times but no
 * speakers. Cut them into sentences so each can be labelled "You" or "Them"
 * from the mic, like Deepgram utterances: [{ start, end, transcript }].
 */
function buildUtterancesFromWhisperSegments(segments = []) {
  const utterances = [];
  (Array.isArray(segments) ? segments : []).forEach((segment) => {
    const words = Array.isArray(segment && segment.words) ? segment.words.filter((w) => String(w.word || '').trim()) : [];
    if (!words.length) {
      const transcript = String((segment && segment.text) || '').trim();
      if (transcript) utterances.push({ start: Number(segment.start) || 0, end: Number(segment.end) || 0, transcript });
      return;
    }
    let current = null;
    words.forEach((word) => {
      const text = String(word.word).trim();
      if (!current) current = { start: Number(word.start) || 0, end: Number(word.end) || 0, words: [] };
      current.words.push(text);
      current.end = Number(word.end) || current.end;
      if (/[.?!…]["')\]]*$/.test(text)) {
        utterances.push({ start: current.start, end: current.end, transcript: current.words.join(' ') });
        current = null;
      }
    });
    if (current) utterances.push({ start: current.start, end: current.end, transcript: current.words.join(' ') });
  });
  return utterances;
}

/** A speaker name as typed by the user: one line, no colon (it ends the label), short. */
function cleanSpeakerName(name) {
  return String(name || '').replace(/[\r\n:]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
}

/** Rename "From: ..." paragraphs to "To: ..." in a "Label: text" transcript. */
function renameSpeakerInTranscript(text, from, to) {
  const source = cleanSpeakerName(from);
  const target = cleanSpeakerName(to);
  if (!source || !target || source === target) return String(text || '');
  return String(text || '')
    .split(/(\n{2,})/)
    .map((part) => (part.startsWith(`${source}: `) ? `${target}: ${part.slice(source.length + 2)}` : part))
    .join('');
}

module.exports = {
  OTHERS_LABEL,
  buildUtterancesFromWhisperSegments,
  cleanSpeakerName,
  renameSpeakerInTranscript,
  buildMeThemTranscript,
  MIN_SELF_MIC_SHARE,
  PAUSE_PARAGRAPH_SECONDS,
  SELF_LABEL,
  assignSpeakerLabels,
  buildSpeakerTranscript,
  measureSpeakerChannelEnergy,
};
