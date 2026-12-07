/**
 * "Still in a meeting?": after a long silence in a live meeting the recording
 * widget asks, and the meeting is stopped (and saved) if nobody answers.
 * Sound coming back, "Keep recording", or the meeting ending hides the question.
 */

const IDLE_PROMPT_EVENT = 'record-mode:idle-prompt';
const IDLE_PROMPT_GRACE_MS = 2 * 60 * 1000;

function createMeetingIdlePrompt({
  sendToWidget = () => {},
  stopMeeting = () => {},
  graceMs = IDLE_PROMPT_GRACE_MS,
  now = () => Date.now(),
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
  logger = console,
} = {}) {
  let current = null; // { recordingId, silentSeconds, stopsAt, timer, onKeep }

  function hide() {
    if (!current) return;
    clearTimeoutFn(current.timer);
    current = null;
    sendToWidget(IDLE_PROMPT_EVENT, { visible: false });
  }

  return {
    /** Long silence: ask, and stop when the grace period runs out. onKeep re-arms the silence check. */
    show({ recordingId = '', silentSeconds = 0, onKeep = () => {} } = {}) {
      if (current) clearTimeoutFn(current.timer);
      const stopsAt = now() + graceMs;
      const timer = setTimeoutFn(() => {
        if (!current || current.timer !== timer) return;
        logger.log(`[live-meeting] No sound for ${Math.round(current.silentSeconds / 60)} min and no answer; stopping the meeting.`);
        current = null;
        sendToWidget(IDLE_PROMPT_EVENT, { visible: false });
        stopMeeting({ recordingId, reason: 'idle' });
      }, graceMs);
      current = { recordingId, silentSeconds, stopsAt, timer, onKeep };
      sendToWidget(IDLE_PROMPT_EVENT, { visible: true, recordingId, silentSeconds, stopsAt });
    },
    /** "Keep recording" in the widget. */
    keep() {
      if (!current) return;
      const { onKeep } = current;
      hide();
      try {
        onKeep();
      } catch (error) {
        logger.warn(`[live-meeting] Could not re-arm the silence check: ${error.message}`);
      }
    },
    /** Someone spoke again, or the meeting ended. */
    hide,
    isVisible: () => !!current,
  };
}

module.exports = {
  IDLE_PROMPT_EVENT,
  IDLE_PROMPT_GRACE_MS,
  createMeetingIdlePrompt,
};
