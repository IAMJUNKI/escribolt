// Meeting detection is driven by microphone use: when another app holds the
// microphone open for a few seconds, the user is very likely in a call.

const PROMPT_STABILITY_MS = 2500;
const PROMPT_VANISH_MS = 6000;
const PROMPT_REARM_MS = 30000;

// Apps whose microphone use means a call. Keys are lowercase bundle identifiers.
const CALL_APPS = {
  'us.zoom.xos': { provider: 'zoom', providerLabel: 'Zoom' },
  'com.microsoft.teams2': { provider: 'teams', providerLabel: 'Microsoft Teams' },
  'com.microsoft.teams': { provider: 'teams', providerLabel: 'Microsoft Teams' },
  'cisco-systems.spark': { provider: 'webex', providerLabel: 'Webex' },
  'com.webex.meetingmanager': { provider: 'webex', providerLabel: 'Webex' },
  'com.tinyspeck.slackmacgap': { provider: 'slack', providerLabel: 'Slack' },
  'com.hnc.discord': { provider: 'discord', providerLabel: 'Discord' },
  'com.apple.facetime': { provider: 'facetime', providerLabel: 'FaceTime' },
  'net.whatsapp.whatsapp': { provider: 'whatsapp', providerLabel: 'WhatsApp' },
};

// Browsers host Google Meet and the web versions of Zoom and Teams. The tab is
// not inspected, so the prompt names the browser rather than the service.
const BROWSER_APPS = {
  'com.google.chrome': 'Google Chrome',
  'org.chromium.chromium': 'Chromium',
  'com.brave.browser': 'Brave',
  'com.microsoft.edgemac': 'Microsoft Edge',
  'company.thebrowser.browser': 'Arc',
  'company.thebrowser.dia': 'Dia',
  'com.apple.safari': 'Safari',
  'com.apple.safaritechnologypreview': 'Safari Technology Preview',
  'org.mozilla.firefox': 'Firefox',
  'com.operasoftware.opera': 'Opera',
  'com.vivaldi.vivaldi': 'Vivaldi',
  'app.zen-browser.zen': 'Zen',
};

function normalizeText(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function normalizeKeyPart(value) {
  return normalizeText(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
}

// Matches the app itself and its helper processes ("com.google.Chrome.helper").
function findByBundleId(table, bundleId) {
  const id = normalizeText(bundleId).toLowerCase();
  if (!id) return null;
  const match = Object.keys(table).find((known) => id === known || id.startsWith(`${known}.`));
  return match ? { bundleId: match, value: table[match] } : null;
}

/** Classifies one microphone-owning process, or returns null when it is not a call app. */
function classifyMicProcess(processInfo = {}) {
  const candidates = [processInfo.appBundleId, processInfo.bundleId];
  for (const bundleId of candidates) {
    const callApp = findByBundleId(CALL_APPS, bundleId);
    if (callApp) {
      return {
        kind: 'app',
        provider: callApp.value.provider,
        providerLabel: callApp.value.providerLabel,
        bundleId: callApp.bundleId,
      };
    }
  }
  for (const bundleId of candidates) {
    const browser = findByBundleId(BROWSER_APPS, bundleId);
    if (browser) {
      return {
        kind: 'browser',
        provider: 'browser',
        providerLabel: normalizeText(processInfo.appName) || browser.value,
        bundleId: browser.bundleId,
      };
    }
  }
  return null;
}

/**
 * Turns the helper's `{ active, processes }` state into the meeting to prompt
 * for, or null. A dedicated call app wins over a browser.
 */
function detectMeetingFromMicState(micState = {}) {
  const processes = Array.isArray(micState && micState.processes) ? micState.processes : [];
  const matches = processes.map(classifyMicProcess).filter(Boolean);
  const match = matches.find((entry) => entry.kind === 'app') || matches[0];
  if (!match) return null;
  return {
    provider: match.provider,
    providerLabel: match.providerLabel,
    kind: match.kind,
    key: `${match.provider}:${normalizeKeyPart(match.bundleId)}`,
    title: match.providerLabel,
    url: '',
    source: 'microphone',
    detectedAt: Date.now(),
  };
}

/**
 * Decides when the prompt is shown.
 *
 * - A meeting must be seen continuously for `stabilityMs` before the prompt
 *   appears, so short microphone use (dictation, voice search) is ignored.
 * - A dismissed meeting stays quiet while that app keeps using the microphone,
 *   and can prompt again once the app has been off it for `rearmMs`.
 */
class MeetingPromptStateMachine {
  constructor(options = {}) {
    this.stabilityMs = Number.isFinite(options.stabilityMs) ? options.stabilityMs : PROMPT_STABILITY_MS;
    this.vanishMs = Number.isFinite(options.vanishMs) ? options.vanishMs : PROMPT_VANISH_MS;
    this.rearmMs = Number.isFinite(options.rearmMs) ? options.rearmMs : PROMPT_REARM_MS;
    this.dismissed = new Map(); // meeting key -> when that meeting was last seen
    this.candidate = null;
    this.visibleMeeting = null;
    this.visibleLastSeenAt = 0;
  }

  snapshot() {
    return {
      visible: !!this.visibleMeeting,
      meeting: this.visibleMeeting,
    };
  }

  hide() {
    this.candidate = null;
    this.visibleMeeting = null;
    this.visibleLastSeenAt = 0;
  }

  isDismissed(key = '') {
    return this.dismissed.has(key);
  }

  dismiss(key = '', nowMs = Date.now()) {
    const resolvedKey = key || (this.visibleMeeting && this.visibleMeeting.key) || '';
    if (resolvedKey) this.dismissed.set(resolvedKey, nowMs);
    if (this.visibleMeeting && (!resolvedKey || this.visibleMeeting.key === resolvedKey)) {
      this.hide();
    }
    if (this.candidate && (!resolvedKey || this.candidate.meeting.key === resolvedKey)) {
      this.candidate = null;
    }
    return this.snapshot();
  }

  suppress(key = '', nowMs = Date.now()) {
    if (!key) return this.snapshot();
    return this.dismiss(key, nowMs);
  }

  update({
    meeting = null,
    nowMs = Date.now(),
    enabled = true,
    busy = false,
    recording = false,
  } = {}) {
    const now = Number.isFinite(nowMs) ? nowMs : Date.now();
    const key = meeting && meeting.key ? meeting.key : '';

    for (const [dismissedKey, lastSeenAt] of this.dismissed) {
      if (dismissedKey !== key && now - lastSeenAt >= this.rearmMs) {
        this.dismissed.delete(dismissedKey);
      }
    }

    if (!enabled) {
      this.hide();
      return this.snapshot();
    }

    if (key && this.dismissed.has(key)) {
      if (now - this.dismissed.get(key) >= this.rearmMs) {
        this.dismissed.delete(key);
      } else {
        this.dismissed.set(key, now);
      }
    }

    // A call that is already being recorded should not prompt when recording stops.
    if (key && recording) {
      this.dismissed.set(key, now);
    }

    if (busy) {
      this.hide();
      return this.snapshot();
    }

    if (!key) {
      this.candidate = null;
      if (this.visibleMeeting && now - this.visibleLastSeenAt >= this.vanishMs) {
        this.hide();
      }
      return this.snapshot();
    }

    if (this.dismissed.has(key)) {
      if (this.visibleMeeting && this.visibleMeeting.key === key) this.hide();
      this.candidate = null;
      return this.snapshot();
    }

    if (this.visibleMeeting && this.visibleMeeting.key === key) {
      this.visibleMeeting = { ...this.visibleMeeting, ...meeting };
      this.visibleLastSeenAt = now;
      return this.snapshot();
    }

    if (this.visibleMeeting) {
      this.hide();
    }

    if (!this.candidate || this.candidate.meeting.key !== key) {
      this.candidate = { meeting, firstSeenAt: now };
    } else {
      this.candidate.meeting = meeting;
    }

    if (now - this.candidate.firstSeenAt >= this.stabilityMs) {
      this.visibleMeeting = this.candidate.meeting;
      this.visibleLastSeenAt = now;
      this.candidate = null;
    }
    return this.snapshot();
  }
}

module.exports = {
  BROWSER_APPS,
  CALL_APPS,
  PROMPT_REARM_MS,
  PROMPT_STABILITY_MS,
  PROMPT_VANISH_MS,
  MeetingPromptStateMachine,
  classifyMicProcess,
  detectMeetingFromMicState,
  normalizeKeyPart,
};
