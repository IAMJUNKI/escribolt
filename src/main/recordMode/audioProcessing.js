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

module.exports = {
  deleteFileIfExists,
  extractAudioDurationMsFromFfmpegLog,
  getFileSizeIfExists,
  parseClockToDurationMs,
  preprocessRecordModeAudio,
  probeAudioDurationMs,
};
