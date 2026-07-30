const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

function resolveMacIdentity(context) {
  if (process.env.CSC_IDENTITY_AUTO_DISCOVERY === 'false') {
    return null;
  }
  return process.env.CSC_NAME
    || (context.packager.platformSpecificBuildOptions && context.packager.platformSpecificBuildOptions.identity)
    || (context.packager.config.mac && context.packager.config.mac.identity)
    || null;
}

exports.default = async function afterSignMac(context) {
  if (context.electronPlatformName !== 'darwin') {
    return;
  }

  const identity = resolveMacIdentity(context);
  if (!identity) {
    return;
  }

  const appName = `${context.packager.appInfo.productFilename}.app`;
  const appPath = path.join(context.appOutDir, appName);
  const entitlementsPath = path.resolve(
    context.packager.projectDir,
    (context.packager.platformSpecificBuildOptions && context.packager.platformSpecificBuildOptions.entitlements)
      || 'assets/entitlements.mac.plist',
  );

  const signArgs = [
    '--force',
    '--deep',
    '--sign',
    identity,
    '--timestamp',
    '--options',
    'runtime',
  ];
  if (fs.existsSync(entitlementsPath)) {
    signArgs.push('--entitlements', entitlementsPath);
  }
  signArgs.push(appPath);

  console.log(`[after-sign-mac] Re-signing ${appPath} with ${identity}`);
  execFileSync('codesign', signArgs, { stdio: 'inherit' });
  execFileSync('codesign', ['--verify', '--deep', '--strict', '--verbose=2', appPath], { stdio: 'inherit' });
};
