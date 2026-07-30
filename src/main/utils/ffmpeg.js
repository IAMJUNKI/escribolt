const fs = require('fs');
const path = require('path');

function isExecutableFile(candidatePath, { app } = {}) {
  if (!candidatePath || typeof candidatePath !== 'string') {
    return false;
  }
  if (app && app.isPackaged && candidatePath.includes(`${path.sep}app.asar${path.sep}`)) {
    return false;
  }
  try {
    fs.accessSync(candidatePath, fs.constants.X_OK);
    return fs.statSync(candidatePath).isFile();
  } catch (_error) {
    return false;
  }
}

function toUnpackedAsarPath(candidatePath, { app } = {}) {
  if (!candidatePath || typeof candidatePath !== 'string' || !(app && app.isPackaged)) {
    return candidatePath;
  }
  return candidatePath.replace(`${path.sep}app.asar${path.sep}`, `${path.sep}app.asar.unpacked${path.sep}`);
}

function resolveFfmpegBinaryPath({ app } = {}) {
  const candidates = [];
  try {
    const staticPath = require('ffmpeg-static');
    if (staticPath) {
      candidates.push(toUnpackedAsarPath(staticPath, { app }));
    }
  } catch (e) {
    console.warn('[record-mode] ffmpeg-static is not installed yet');
  }

  if (app && app.isPackaged) {
    candidates.push(path.join(process.resourcesPath, 'ffmpeg', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'));
    candidates.push(path.join(process.resourcesPath, 'app.asar.unpacked', 'node_modules', 'ffmpeg-static', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'));
  } else {
    candidates.push('/opt/homebrew/bin/ffmpeg');
    candidates.push('/usr/local/bin/ffmpeg');
    candidates.push('/usr/bin/ffmpeg');
  }

  const seen = new Set();
  for (const candidate of candidates) {
    if (!candidate || seen.has(candidate)) continue;
    seen.add(candidate);
    if (isExecutableFile(candidate, { app })) {
      return candidate;
    }
  }
  return null;
}

module.exports = {
  isExecutableFile,
  resolveFfmpegBinaryPath,
  toUnpackedAsarPath,
};
