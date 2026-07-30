const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const {
  buildPythonBackendEnv,
  startPythonBackend,
} = require('./backendProcess');
const packageJson = require('../../../package.json');

test('packaged backend enables direct cached Whisper loading by default', () => {
  const env = buildPythonBackendEnv({
    baseEnv: {},
    backendPort: 8123,
    backendAuthToken: 'token',
  });

  assert.equal(env.PORT, '8123');
  assert.equal(env.ESCRIBOLT_BACKEND_AUTH_TOKEN, 'token');
  assert.equal(env.ESCRIBOLT_USE_DIRECT_WHISPER_CACHE, '1');
});

test('packaged backend preserves explicit direct Whisper cache override', () => {
  const env = buildPythonBackendEnv({
    baseEnv: {
      ESCRIBOLT_USE_DIRECT_WHISPER_CACHE: '0',
    },
  });

  assert.equal(env.ESCRIBOLT_USE_DIRECT_WHISPER_CACHE, '0');
});

test('electron-builder copies onedir backend contents to stable resource directory', () => {
  const backendResource = packageJson.build.extraResources.find((entry) => (
    entry.from === 'dist/escribolt-backend/escribolt-backend'
  ));

  assert.ok(backendResource);
  assert.equal(backendResource.to, 'escribolt-backend');
  assert.ok(packageJson.build.mac.binaries.includes('Contents/Resources/escribolt-backend/escribolt-backend'));
});

test('electron-builder has a mac afterSign verification hook', () => {
  const hookPath = path.join(__dirname, '../../../', packageJson.build.afterSign);
  const hook = require(hookPath);

  assert.equal(packageJson.build.afterSign, 'scripts/after-sign-mac.js');
  assert.equal(typeof hook.default, 'function');
});

test('electron-builder skips backend data files during mac signing', () => {
  assert.ok(packageJson.build.mac.signIgnore.includes(
    'Contents/Resources/escribolt-backend/_internal/.*\\.(dat|gz|jpg|metallib|msgpack|py|zip)$',
  ));
});

test('packaged app declares the minimum macOS version required by MLX', () => {
  assert.equal(packageJson.build.mac.minimumSystemVersion, '13.5');
});

test('PyInstaller backend spec builds onedir artifact', () => {
  const spec = fs.readFileSync(path.join(__dirname, '../../../escribolt-backend.spec'), 'utf8');

  assert.match(spec, /exclude_binaries=True/);
  assert.match(spec, /coll\s*=\s*COLLECT\(/);
  assert.doesNotMatch(spec, /EXE\(\s*pyz,\s*a\.scripts,\s*a\.binaries,\s*a\.datas/s);
});

test('packaged backend spawn path remains stable for onedir layout', () => {
  let spawnCall = null;
  let initialized = false;
  let storedProcess = null;
  const fakeChild = new EventEmitter();
  fakeChild.stdout = new EventEmitter();
  fakeChild.stderr = new EventEmitter();

  const child = startPythonBackend({
    app: {
      isPackaged: true,
      resourcesPath: '/Applications/Escribolt.app/Contents/Resources',
    },
    backendPort: 8123,
    spawn: (...args) => {
      spawnCall = args;
      return fakeChild;
    },
    initializeBackendAuthToken: () => {
      initialized = true;
    },
    buildPythonBackendEnv: () => ({ TEST_ENV: '1' }),
    setProcess: (nextProcess) => {
      storedProcess = nextProcess;
    },
    logger: {
      log: () => {},
      warn: () => {},
      error: () => {},
    },
  });

  assert.equal(child, fakeChild);
  assert.equal(storedProcess, fakeChild);
  assert.equal(initialized, true);
  assert.equal(spawnCall[0], '/Applications/Escribolt.app/Contents/Resources/escribolt-backend/escribolt-backend');
  assert.deepEqual(spawnCall[1], ['--port=8123']);
  assert.equal(spawnCall[2].cwd, '/Applications/Escribolt.app/Contents/Resources/escribolt-backend');
  assert.deepEqual(spawnCall[2].env, { TEST_ENV: '1' });
});
