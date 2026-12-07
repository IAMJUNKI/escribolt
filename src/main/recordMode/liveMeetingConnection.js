/**
 * Decides whether a meeting gets a live transcript and opens its Deepgram streams.
 *
 * Live transcripts need cloud meeting transcription through Deepgram:
 *  - PRO: a short-lived key from the Escribolt server with purpose "meeting", so the
 *    stream spends meeting hours (twice as fast; 1x on the trial). The server also
 *    says whether this plan may use live Speaker 1, 2, 3 (Deepgram diarization).
 *  - BYOK: the user's own Deepgram key; they pay Deepgram directly, so no gating.
 */

const {
  STT_STREAMING_PROFILE_MONOLINGUAL,
  STT_STREAMING_PROFILE_MULTILINGUAL,
  resolveSpeechPlanForSettings,
} = require('../voice/sttConfig');

const LABEL_MODES = ['off', 'me-them', 'speakers'];
// Meetings have natural pauses; wait a little longer than dictation before
// finalising a phrase so sentences aren't cut in half.
const MEETING_ENDPOINTING_MS = 300;
const MEETING_UTTERANCE_END_MS = 1000;

function normalizeLabelMode(value) {
  return LABEL_MODES.includes(value) ? value : 'speakers';
}

/**
 * @returns {{labelMode: string, routeMode: 'pro'|'byok'} | null}
 */
function resolveLiveMeetingPlan({ settings, routePreview } = {}) {
  if (!settings || settings.meetingLiveTranscript !== true) return null;
  const route = (routePreview && routePreview.route) || {};
  if (route.mode !== 'pro' && route.mode !== 'byok') return null;
  if (route.provider && route.provider !== 'deepgram') return null;
  return {
    labelMode: normalizeLabelMode(settings.meetingSpeakerLabels),
    routeMode: route.mode,
  };
}

function createLiveMeetingConnectionFactory({
  getSettings = () => ({}),
  resolveDefaultNova3Language = () => 'en',
  sttRouter,
  readAuthJwtWithAutoRefresh = async () => '',
  getDeviceIdHash = () => '',
  backendBaseUrl = '',
  getByokApiKey = () => '',
  reportStreamUsage = async () => false,
  logger = console,
} = {}) {
  /** Returns (handlers) => Promise<{ connection, diarized }> for one meeting. */
  return function forPlan(plan) {
    return async function openConnection({ onResult, onUnexpectedClose } = {}) {
      const settings = getSettings() || {};
      const speechPlan = resolveSpeechPlanForSettings(settings.aiEngine || {}, {
        intent: 'record',
        defaultLanguage: resolveDefaultNova3Language(),
      });
      let language = speechPlan.cloudLanguage || 'multi';
      const monolingual = language !== 'multi';
      let apiKey = '';
      let authType = 'token';
      let endpoint;
      let model = 'nova-3';
      let diarize = false;

      if (plan.routeMode === 'pro') {
        const jwt = await readAuthJwtWithAutoRefresh();
        if (!jwt) throw new Error('Sign in to use live transcripts (401)');
        const proAdapter = sttRouter && sttRouter.proAdapter;
        if (!proAdapter || typeof proAdapter.getWsToken !== 'function') {
          throw new Error('Live transcripts are unavailable in this build');
        }
        const token = await proAdapter.getWsToken({
          jwt,
          serverUrl: backendBaseUrl,
          deviceIdHash: getDeviceIdHash(),
          streamingProfile: monolingual ? STT_STREAMING_PROFILE_MONOLINGUAL : STT_STREAMING_PROFILE_MULTILINGUAL,
          language: monolingual ? language : '',
          purpose: 'meeting',
        });
        if (!token || !token.key) throw new Error('No live transcript key was issued');
        apiKey = token.key;
        authType = token.authType === 'bearer' ? 'bearer' : 'token';
        endpoint = token.endpoint;
        model = token.model || model;
        language = token.language || language;
        diarize = plan.labelMode === 'speakers' && token.liveSpeakerLabels === true;
      } else {
        apiKey = getByokApiKey('deepgram');
        if (!apiKey) throw new Error('Add a Deepgram key to use live transcripts (401)');
        diarize = plan.labelMode === 'speakers';
      }

      const adapter = sttRouter && sttRouter.deepgramAdapter;
      if (!adapter || typeof adapter.connectRealtime !== 'function') {
        throw new Error('Live transcripts are unavailable in this build');
      }
      const connection = adapter.connectRealtime({
        apiKey,
        authType,
        model,
        ...(endpoint ? { endpoint } : {}),
        language,
        languageHints: speechPlan.languageHints || [],
        keyterms: speechPlan.cloudKeyterms || [],
        diarize,
        endpointing: MEETING_ENDPOINTING_MS,
        utteranceEndMs: MEETING_UTTERANCE_END_MS,
        onTranscript: ({ raw }) => {
          if (raw && typeof onResult === 'function') onResult(raw);
        },
        onError: (error) => {
          logger.warn(`[live-meeting] Stream error: ${error && error.message ? error.message : error}`);
        },
        onClose: (code, reasonText, meta = {}) => {
          if (meta.expectedClose || typeof onUnexpectedClose !== 'function') return;
          const suffix = reasonText ? `: ${reasonText}` : '';
          onUnexpectedClose(new Error(`Live transcript stream closed (code ${code}${suffix})`));
        },
        onUsage: plan.routeMode === 'pro'
          ? (usage) => { void reportStreamUsage({ ...usage, purpose: 'meeting', diarized: diarize }); }
          : undefined,
      });
      return { connection, diarized: diarize };
    };
  };
}

module.exports = {
  MEETING_ENDPOINTING_MS,
  createLiveMeetingConnectionFactory,
  normalizeLabelMode,
  resolveLiveMeetingPlan,
};
