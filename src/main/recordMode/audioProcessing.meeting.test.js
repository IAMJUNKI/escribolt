const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const {
  computeStereoChannelActivity,
  downmixWavToMono,
  encodeAudioToOpus,
  preprocessMeetingStereoAudio,
} = require('./audioProcessing');

let ffmpegBinaryPath = '';
try {
  ffmpegBinaryPath = require('ffmpeg-static') || '';
} catch (_error) {
  ffmpegBinaryPath = '';
}
const hasFfmpeg = !!ffmpegBinaryPath && fs.existsSync(ffmpegBinaryPath);

function makeTone(outputPath, { toneFirst, toneSeconds, silenceSeconds, channels }) {
  const tone = `sine=frequency=440:duration=${toneSeconds}:sample_rate=48000`;
  const silence = `anullsrc=r=48000:cl=mono:d=${silenceSeconds}`;
  const order = toneFirst ? '[0:a][1:a]' : '[1:a][0:a]';
  const result = spawnSync(ffmpegBinaryPath, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', tone,
    '-f', 'lavfi', '-i', silence,
    '-filter_complex', `${order}concat=n=2:v=0:a=1`,
    '-ac', String(channels),
    outputPath,
  ]);
  assert.equal(result.status, 0, String(result.stderr || ''));
}

test('meeting audio: stereo reference, mono downmix and Opus upload share one timeline', { skip: !hasFfmpeg && 'ffmpeg-static unavailable' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'escribolt-meeting-test-'));
  try {
    const micPath = path.join(dir, 'mic.wav');
    const systemPath = path.join(dir, 'system.wav');
    const stereoPath = path.join(dir, 'stereo.wav');
    const monoPath = path.join(dir, 'mono.wav');
    const opusPath = path.join(dir, 'mono.ogg');

    // You talk first on the mic; the remote side talks later on system audio,
    // which is stereo and longer than the mic track.
    makeTone(micPath, { toneFirst: true, toneSeconds: 3, silenceSeconds: 3, channels: 1 });
    makeTone(systemPath, { toneFirst: false, toneSeconds: 4, silenceSeconds: 6, channels: 2 });

    await preprocessMeetingStereoAudio({ micPath, systemPath, outputPath: stereoPath, durationSeconds: 10 }, { ffmpegBinaryPath });
    await downmixWavToMono(stereoPath, monoPath, { ffmpegBinaryPath });
    await encodeAudioToOpus(monoPath, opusPath, { ffmpegBinaryPath });

    const activity = await computeStereoChannelActivity(stereoPath);
    assert.equal(activity.windowSeconds, 0.1);
    // The shared silent gap is trimmed, so the output is shorter than 10s.
    assert.ok(activity.left.length < 95, `expected silence removal, got ${activity.left.length} windows`);

    const sum = (values) => values.reduce((total, value) => total + value, 0);
    const head = (values) => sum(values.slice(0, 20));
    const tail = (values) => sum(values.slice(-20));
    assert.ok(head(activity.left) > 10 * head(activity.right) + 0.01, 'mic dominates the start');
    assert.ok(tail(activity.right) > 10 * tail(activity.left) + 0.01, 'system dominates the end');

    assert.ok(fs.statSync(opusPath).size < fs.statSync(monoPath).size / 4, 'Opus upload is much smaller than WAV');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('stereo meeting preprocessing rejects a missing duration', async () => {
  await assert.rejects(
    preprocessMeetingStereoAudio({ micPath: 'a', systemPath: 'b', outputPath: 'c', durationSeconds: 0 }, { ffmpegBinaryPath: 'ffmpeg' }),
    /positive duration/
  );
});

/** Power of one frequency in a 16 kHz mono s16 WAV (Goertzel). */
function tonePower(wavPath, frequency) {
  const data = fs.readFileSync(wavPath).subarray(44);
  const samples = data.length / 2;
  const k = 2 * Math.cos((2 * Math.PI * frequency) / 16000);
  let s1 = 0;
  let s2 = 0;
  for (let i = 0; i < samples; i += 1) {
    const s0 = data.readInt16LE(i * 2) / 32768 + k * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  return (s1 * s1 + s2 * s2 - k * s1 * s2) / samples;
}

function makeStereo(outputPath, { micTone, micVolume, callVolume }) {
  // left = mic, right = call audio, 3 s each.
  const result = spawnSync(ffmpegBinaryPath, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', `sine=frequency=${micTone}:duration=3:sample_rate=16000`,
    '-f', 'lavfi', '-i', 'sine=frequency=1000:duration=3:sample_rate=16000',
    '-filter_complex', `[0:a]volume=${micVolume}[m];[1:a]volume=${callVolume}[c];[m][c]join=inputs=2:channel_layout=stereo:map=0.0-FL|1.0-FR`,
    '-c:a', 'pcm_s16le',
    outputPath,
  ]);
  assert.equal(result.status, 0, String(result.stderr || ''));
}

test('meeting mix: the mic is turned down while the call plays, so speaker bleed is not transcribed twice', { skip: !hasFfmpeg && 'ffmpeg-static unavailable' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'escribolt-duck-test-'));
  try {
    const bleed = path.join(dir, 'bleed.wav');
    const bleedMono = path.join(dir, 'bleed-mono.wav');
    makeStereo(bleed, { micTone: 300, micVolume: 0.08, callVolume: 0.5 });
    await downmixWavToMono(bleed, bleedMono, { ffmpegBinaryPath });

    const voice = path.join(dir, 'voice.wav');
    const voiceMono = path.join(dir, 'voice-mono.wav');
    makeStereo(voice, { micTone: 300, micVolume: 0.08, callVolume: 0 });
    await downmixWavToMono(voice, voiceMono, { ffmpegBinaryPath });

    const bleedLeft = tonePower(bleedMono, 300);
    const voiceLeft = tonePower(voiceMono, 300);
    assert.ok(bleedLeft < voiceLeft / 10, `mic under loud call audio should be >10 dB quieter (${bleedLeft} vs ${voiceLeft})`);
    assert.ok(tonePower(bleedMono, 1000) > 0, 'the call audio itself is kept');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
