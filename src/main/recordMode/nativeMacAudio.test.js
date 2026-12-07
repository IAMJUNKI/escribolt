const test = require('node:test');
const assert = require('node:assert/strict');

const { describeNativeHelperStartFailure, SYSTEM_AUDIO_PERMISSION_DENIED } = require('./nativeMacAudio');

const TCC_STDERR = '{"status":"error","message":"The user declined TCCs for application, window, display capture"}\n';

test('code=2 with a TCC denial returns a short message and the permission code', () => {
  const result = describeNativeHelperStartFailure({ code: 2, signal: null, stderrText: TCC_STDERR });
  assert.equal(result.code, SYSTEM_AUDIO_PERMISSION_DENIED);
  assert.equal(result.message, 'Escribolt needs permission to capture system audio.');
});

test('other helper errors surface the helper message with the exit code', () => {
  const result = describeNativeHelperStartFailure({
    code: 2,
    stderrText: '{"status":"error","message":"No display source is available for ScreenCaptureKit."}',
  });
  assert.equal(result.code, '');
  assert.equal(result.message, 'System audio capture failed to start: No display source is available for ScreenCaptureKit. (code=2, signal=none)');
});

test('falls back to the exit code when the helper printed nothing', () => {
  assert.deepEqual(
    describeNativeHelperStartFailure({ code: 2, signal: null, stderrText: '' }),
    { code: '', message: 'Native helper exited before capture started (code=2, signal=none)' },
  );
});

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { createNativeRecordModeSession } = require('./nativeMacAudio');

function writeFakeHelper(body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'escribolt-helper-test-'));
  const helperPath = path.join(dir, 'fake-helper');
  fs.writeFileSync(helperPath, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  return { dir, helperPath };
}

function startWithFakeHelper(helperPath, extra = {}) {
  const sessions = new Map();
  return {
    sessions,
    promise: createNativeRecordModeSession({ captureMic: false }, {
      platform: 'darwin',
      crypto,
      spawn,
      tempDir: os.tmpdir(),
      recordModeSessions: sessions,
      handleNativeHelperStdoutLine() {},
      stopNativeHelperProcess: async (session) => { try { session.helperProcess.kill('SIGKILL'); } catch (_e) { /* gone */ } },
      deleteFileIfExists: async () => {},
      resolveHelperPath: () => helperPath,
      logger: { log() {}, warn() {}, error() {} },
      ...extra,
    }),
  };
}

test('waits past the grace period while the helper shows the permission prompt', async () => {
  const { helperPath } = writeFakeHelper([
    'echo \'{"status":"awaiting-permission","service":"system-audio"}\'',
    'sleep 1.5',
    'echo \'{"status":"started","engine":"process-tap"}\'',
    'sleep 5',
  ].join('\n'));
  const { promise, sessions } = startWithFakeHelper(helperPath, { startupGraceMs: 1000 });
  const result = await promise;
  const session = sessions.get(result.sessionId);
  assert.equal(session.helperExited, false);
  session.helperProcess.kill('SIGKILL');
});

test('a denied permission prompt rejects with the permission code', async () => {
  const { helperPath } = writeFakeHelper([
    'echo \'{"status":"awaiting-permission","service":"system-audio"}\'',
    'sleep 1.5',
    'echo \'{"status":"error","message":"The user declined TCC for system audio recording."}\' >&2',
    'exit 2',
  ].join('\n'));
  const { promise } = startWithFakeHelper(helperPath, { startupGraceMs: 1000 });
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, SYSTEM_AUDIO_PERMISSION_DENIED);
    return true;
  });
});

test('gives up when the permission prompt is never answered', async () => {
  const { helperPath } = writeFakeHelper([
    'echo \'{"status":"awaiting-permission","service":"system-audio"}\'',
    'sleep 5',
  ].join('\n'));
  const { promise } = startWithFakeHelper(helperPath, { startupGraceMs: 1000, permissionPromptTimeoutMs: 300 });
  await assert.rejects(promise, /Timed out waiting for system audio permission/);
});
