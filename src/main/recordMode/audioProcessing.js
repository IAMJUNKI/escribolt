const { spawn } = require('child_process');
const fs = require('fs');

async function deleteFileIfExists(filePath) {
  if (!filePath) return;
  try {
    await fs.promises.unlink(filePath);
  } catch (error) {
    if (error && error.code !== 'ENOENT') {
      console.error(`[record-mode] Failed to delete temp file ${filePath}:`, error.message);
    }
  }
}

async function getFileSizeIfExists(filePath) {
  if (!filePath) return 0;
  try {
    const stats = await fs.promises.stat(filePath);
    return Number(stats.size || 0);
  } catch (error) {
    if (error && error.code !== 'ENOENT') {
      console.error(`[record-mode] Failed to stat file ${filePath}:`, error.message);
    }
    return 0;
  }
}

function parseClockToDurationMs(clockValue) {
  const clean = typeof clockValue === 'string' ? clockValue.trim() : '';
  const match = clean.match(/^(\d+):(\d{2}):(\d{2}(?:\.\d+)?)$/);
  if (!match) return 0;

  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || !Number.isFinite(seconds)) {
    return 0;
  }

  return Math.max(0, Math.round(((hours * 60 * 60) + (minutes * 60) + seconds) * 1000));
}

function extractAudioDurationMsFromFfmpegLog(logText) {
  const clean = typeof logText === 'string' ? logText : '';
  if (!clean) return 0;

  const match = clean.match(/Duration:\s*([0-9]+:[0-9]{2}:[0-9]{2}(?:\.[0-9]+)?)/i);
  if (!match || !match[1]) {
    return 0;
  }

  return parseClockToDurationMs(match[1]);
}

async function probeAudioDurationMs(filePath, { ffmpegBinaryPath, spawnImpl = spawn } = {}) {
  if (!filePath || !ffmpegBinaryPath) {
    return 0;
  }

  return await new Promise((resolve) => {
    let stderr = '';
    let settled = false;
    const finish = (durationMs) => {
      if (settled) return;
      settled = true;
      resolve(Math.max(0, Math.round(Number(durationMs) || 0)));
    };

    let probeProcess = null;
    try {
      probeProcess = spawnImpl(ffmpegBinaryPath, ['-hide_banner', '-i', filePath], {
        stdio: ['ignore', 'ignore', 'pipe'],
      });
    } catch (error) {
      console.warn(`[record-mode] Failed to spawn ffmpeg duration probe: ${error.message}`);
      finish(0);
      return;
    }

    if (probeProcess.stderr) {
      probeProcess.stderr.on('data', (chunk) => {
        if (chunk) {
          stderr += String(chunk);
        }
      });
    }

    probeProcess.on('error', (error) => {
      console.warn(`[record-mode] Audio duration probe failed: ${error.message}`);
      finish(0);
    });

    probeProcess.on('close', () => {
      finish(extractAudioDurationMsFromFfmpegLog(stderr));
    });
  });
}

function preprocessRecordModeAudio(inputPaths, outputPath, {
  ffmpeg,
  ffmpegBinaryPath,
  logger = console,
} = {}) {
  return new Promise((resolve, reject) => {
    if (!ffmpeg) {
      reject(new Error('fluent-ffmpeg is not installed. Install fluent-ffmpeg and ffmpeg-static.'));
      return;
    }
    if (!ffmpegBinaryPath) {
      reject(new Error('ffmpeg-static is not installed. Install ffmpeg-static.'));
      return;
    }

    const inputs = Array.isArray(inputPaths) ? inputPaths : [inputPaths];
    if (inputs.length === 0) {
      reject(new Error('No input paths provided for preprocessing'));
      return;
    }

    let commandRef = ffmpeg().setFfmpegPath(ffmpegBinaryPath);

    inputs.forEach((input) => {
      commandRef = commandRef.input(input);
    });

    try {
      if (inputs.length > 1) {
        commandRef = commandRef
          .complexFilter([
            `amix=inputs=${inputs.length}:duration=longest:dropout_transition=2[aout]`,
            '[aout]silenceremove=stop_periods=-1:stop_threshold=-30dB:stop_duration=2:window=0[final]',
          ], 'final');
      } else {
        commandRef = commandRef
          .audioFilters('silenceremove=stop_periods=-1:stop_threshold=-30dB:stop_duration=2:window=0');
      }

      commandRef = commandRef
        .audioCodec('pcm_s16le')
        .audioFrequency(16000)
        .audioChannels(1)
        .format('wav')
        .output(outputPath)
        .on('start', (commandLine) => {
          logger.log(`[record-mode] ffmpeg start: ${commandLine}`);
        })
        .on('stderr', (line) => {
          if (line) {
            logger.log(`[record-mode] ffmpeg: ${line}`);
          }
        })
        .on('error', (error, stdout, stderr) => {
          const stderrText = typeof stderr === 'string' ? stderr.trim() : '';
          const errorDetails = stderrText ? `${error.message} | ${stderrText}` : error.message;
          reject(new Error(`FFmpeg preprocessing failed: ${errorDetails}`));
        })
        .on('end', () => {
          resolve(outputPath);
        });

      commandRef.run();
    } catch (error) {
      const message = error && error.message ? error.message : String(error);
      reject(new Error(`FFmpeg preprocessing spawn error: ${message}`));
    }
  });
}

const SILENCE_REMOVE_FILTER = 'silenceremove=stop_periods=-1:stop_threshold=-30dB:stop_duration=2:window=0';

function runFfmpeg(ffmpegBinaryPath, args, { spawnImpl = spawn, label = 'ffmpeg' } = {}) {
  return new Promise((resolve, reject) => {
    if (!ffmpegBinaryPath) {
      reject(new Error('ffmpeg-static is not installed. Install ffmpeg-static.'));
      return;
    }
    let stderr = '';
    let child;
    try {
      child = spawnImpl(ffmpegBinaryPath, ['-hide_banner', '-nostdin', '-y', ...args], {
        stdio: ['ignore', 'ignore', 'pipe'],
      });
    } catch (error) {
      reject(new Error(`${label} spawn error: ${error.message}`));
      return;
    }
    if (child.stderr) {
      child.stderr.on('data', (chunk) => {
        stderr = (stderr + String(chunk || '')).slice(-4000);
      });
    }
    child.on('error', (error) => reject(new Error(`${label} failed: ${error.message}`)));
    child.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`${label} exited with code ${code}: ${stderr.trim()}`));
      }
    });
  });
}

/**
 * Build a 16 kHz stereo meeting track: left = microphone (you), right =
 * system audio (everyone else). Silence is removed only where both channels
 * are silent, so the mono downmix sent to Deepgram and this stereo reference
 * share one timeline. That lets us tell which diarized speaker is "You".
 */
async function preprocessMeetingStereoAudio({
  micPath,
  systemPath,
  outputPath,
  durationSeconds,
} = {}, {
  ffmpegBinaryPath,
  spawnImpl = spawn,
} = {}) {
  if (!micPath || !systemPath || !outputPath) {
    throw new Error('Stereo meeting preprocessing needs mic, system, and output paths');
  }
  const duration = Number(durationSeconds);
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error('Stereo meeting preprocessing needs a positive duration');
  }
  // apad keeps the shorter track from ending the join early; atrim then cuts
  // the infinite padding at the longest input's duration.
  const filter = [
    '[0:a]aformat=channel_layouts=mono,aresample=16000,apad[mic]',
    '[1:a]aformat=channel_layouts=mono,aresample=16000,apad[sys]',
    `[mic][sys]join=inputs=2:channel_layout=stereo:map=0.0-FL|1.0-FR,atrim=duration=${duration.toFixed(3)}[merged]`,
    `[merged]${SILENCE_REMOVE_FILTER}[final]`,
  ].join(';');
  await runFfmpeg(ffmpegBinaryPath, [
    '-i', micPath,
    '-i', systemPath,
    '-filter_complex', filter,
    '-map', '[final]',
    '-c:a', 'pcm_s16le',
    '-ar', '16000',
    '-ac', '2',
    '-f', 'wav',
    outputPath,
  ], { spawnImpl, label: 'stereo meeting preprocessing' });
  return outputPath;
}

/**
 * Mix the mic (left) and call audio (right) reference into one track for
 * transcription. On speakers the mic also picks up the call a moment later, which
 * transcribes every sentence twice, so the mic is ducked while the call audio is
 * loud (sidechain compression keyed by the call channel). Your own voice, on a
 * quiet call channel, passes through.
 */
const MEETING_DUCKED_MIX_FILTER = [
  '[0:a]channelsplit=channel_layout=stereo[mic][call]',
  '[call]asplit=2[callmix][callkey]',
  '[mic][callkey]sidechaincompress=threshold=0.01:ratio=20:attack=5:release=300:makeup=1[micducked]',
  '[micducked][callmix]amix=inputs=2:normalize=0[mixed]',
].join(';');

async function downmixWavToMono(inputPath, outputPath, {
  ffmpegBinaryPath,
  spawnImpl = spawn,
} = {}) {
  await runFfmpeg(ffmpegBinaryPath, [
    '-i', inputPath,
    '-filter_complex', MEETING_DUCKED_MIX_FILTER,
    '-map', '[mixed]',
    '-c:a', 'pcm_s16le',
    '-ar', '16000',
    '-ac', '1',
    '-f', 'wav',
    outputPath,
  ], { spawnImpl, label: 'mono downmix' });
  return outputPath;
}

/**
 * Encode speech for upload as mono Ogg/Opus. 32 kbps is transparent for
 * speech recognition and ~8x smaller than 16 kHz PCM WAV, which keeps long
 * meetings under the server's upload limit.
 */
async function encodeAudioToOpus(inputPath, outputPath, {
  ffmpegBinaryPath,
  spawnImpl = spawn,
  bitrate = '32k',
} = {}) {
  await runFfmpeg(ffmpegBinaryPath, [
    '-i', inputPath,
    '-c:a', 'libopus',
    '-b:a', bitrate,
    '-application', 'voip',
    '-ac', '1',
    '-ar', '16000',
    '-f', 'ogg',
    outputPath,
  ], { spawnImpl, label: 'opus encoding' });
  return outputPath;
}

async function readWavLayout(filePath) {
  const handle = await fs.promises.open(filePath, 'r');
  try {
    const header = Buffer.alloc(65536);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    if (bytesRead < 12 || header.toString('ascii', 0, 4) !== 'RIFF' || header.toString('ascii', 8, 12) !== 'WAVE') {
      throw new Error('Not a RIFF/WAVE file');
    }
    let offset = 12;
    let format = null;
    while (offset + 8 <= bytesRead) {
      const chunkId = header.toString('ascii', offset, offset + 4);
      const chunkSize = header.readUInt32LE(offset + 4);
      const bodyOffset = offset + 8;
      if (chunkId === 'fmt ') {
        format = {
          audioFormat: header.readUInt16LE(bodyOffset),
          channels: header.readUInt16LE(bodyOffset + 2),
          sampleRate: header.readUInt32LE(bodyOffset + 4),
          bitsPerSample: header.readUInt16LE(bodyOffset + 14),
        };
      } else if (chunkId === 'data') {
        if (!format) throw new Error('WAV data chunk appears before fmt chunk');
        return { ...format, dataOffset: bodyOffset };
      }
      offset = bodyOffset + chunkSize + (chunkSize % 2);
    }
    throw new Error('WAV data chunk not found');
  } finally {
    await handle.close();
  }
}

/**
 * Per-window mean energy for each channel of a 16-bit stereo WAV.
 * @returns {Promise<{windowSeconds: number, left: number[], right: number[]}>}
 */
async function computeStereoChannelActivity(filePath, { windowMs = 100 } = {}) {
  const layout = await readWavLayout(filePath);
  if (layout.channels !== 2 || layout.bitsPerSample !== 16) {
    throw new Error(`Expected 16-bit stereo WAV, got ${layout.channels}ch/${layout.bitsPerSample}bit`);
  }
  const framesPerWindow = Math.max(1, Math.round(layout.sampleRate * windowMs / 1000));
  const frameBytes = 4;
  const left = [];
  const right = [];
  let leftSum = 0;
  let rightSum = 0;
  let framesInWindow = 0;
  let leftover = Buffer.alloc(0);

  const flushWindow = () => {
    if (!framesInWindow) return;
    left.push(leftSum / framesInWindow);
    right.push(rightSum / framesInWindow);
    leftSum = 0;
    rightSum = 0;
    framesInWindow = 0;
  };

  await new Promise((resolve, reject) => {
    const stream = fs.createReadStream(filePath, { start: layout.dataOffset });
    stream.on('data', (chunk) => {
      const buffer = leftover.length ? Buffer.concat([leftover, chunk]) : chunk;
      const usable = buffer.length - (buffer.length % frameBytes);
      for (let i = 0; i < usable; i += frameBytes) {
        const l = buffer.readInt16LE(i) / 32768;
        const r = buffer.readInt16LE(i + 2) / 32768;
        leftSum += l * l;
        rightSum += r * r;
        framesInWindow += 1;
        if (framesInWindow >= framesPerWindow) flushWindow();
      }
      leftover = buffer.subarray(usable);
    });
    stream.on('error', reject);
    stream.on('end', resolve);
  });
  flushWindow();

  return { windowSeconds: framesPerWindow / layout.sampleRate, left, right };
}

/**
 * Seconds of a 16-bit PCM WAV (any channel count) whose 100 ms windows are louder
 * than `threshold` (mean square, about -35 dBFS by default). Used to tell a silent
 * recording from one with speech that the transcriber missed.
 */
async function measureWavVoicedSeconds(filePath, { threshold = 3e-4, windowMs = 100 } = {}) {
  const layout = await readWavLayout(filePath);
  if (layout.bitsPerSample !== 16 || layout.channels < 1) {
    throw new Error(`Expected 16-bit PCM WAV, got ${layout.channels}ch/${layout.bitsPerSample}bit`);
  }
  const samplesPerWindow = Math.max(1, Math.round(layout.sampleRate * windowMs / 1000)) * layout.channels;
  let sum = 0;
  let count = 0;
  let voicedWindows = 0;
  let leftover = Buffer.alloc(0);
  const flushWindow = () => {
    if (count && sum / count >= threshold) voicedWindows += 1;
    sum = 0;
    count = 0;
  };
  await new Promise((resolve, reject) => {
    const stream = fs.createReadStream(filePath, { start: layout.dataOffset });
    stream.on('data', (chunk) => {
      const buffer = leftover.length ? Buffer.concat([leftover, chunk]) : chunk;
      const usable = buffer.length - (buffer.length % 2);
      for (let i = 0; i < usable; i += 2) {
        const sample = buffer.readInt16LE(i) / 32768;
        sum += sample * sample;
        count += 1;
        if (count >= samplesPerWindow) flushWindow();
      }
      leftover = buffer.subarray(usable);
    });
    stream.on('error', reject);
    stream.on('end', resolve);
  });
  flushWindow();
  return voicedWindows * (windowMs / 1000);
}

module.exports = {
  measureWavVoicedSeconds,
  computeStereoChannelActivity,
  deleteFileIfExists,
  downmixWavToMono,
  encodeAudioToOpus,
  preprocessMeetingStereoAudio,
  extractAudioDurationMsFromFfmpegLog,
  getFileSizeIfExists,
  parseClockToDurationMs,
  preprocessRecordModeAudio,
  probeAudioDurationMs,
};
