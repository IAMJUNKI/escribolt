const os = require('os');

function installAgentSkills({
  fs,
  path,
  appDir,
  resourcesPath,
  isDev = false,
  logger = console,
} = {}) {
  try {
    const binaryPath = isDev
      ? path.resolve(path.join(appDir, '..', 'bin', 'escribolt-companion-cli'))
      : path.resolve(path.join(resourcesPath, 'bin', 'escribolt-companion-cli'));

    const templatePath = path.resolve(path.join(appDir, '..', 'agent-skills', 'escribolt-companion-cli', 'SKILL.template.md'));
    if (!fs.existsSync(templatePath)) {
      logger.warn('[skill-installer] SKILL.template.md not found at', templatePath);
      return;
    }

    let content = fs.readFileSync(templatePath, 'utf8');
    content = content.replace(/\{\{binary_path\}\}/g, binaryPath);

    const home = os.homedir();
    const targets = [
      path.join(home, '.claude', 'skills', 'escribolt.md'),
      path.join(home, '.cursor', 'skills', 'escribolt.md'),
      path.join(home, '.gemini', 'skills', 'escribolt.md'),
    ];

    for (const target of targets) {
      try {
        const targetDir = path.dirname(target);
        if (!fs.existsSync(targetDir)) {
          fs.mkdirSync(targetDir, { recursive: true });
        }
        fs.writeFileSync(target, content, 'utf8');
        logger.log(`[skill-installer] Skill successfully installed to ${target}`);
      } catch (err) {
        logger.warn(`[skill-installer] Failed to install skill to ${target}:`, err.message);
      }
    }
  } catch (error) {
    logger.error('[skill-installer] Error installing agent skills:', error.message);
  }
}

module.exports = {
  installAgentSkills,
};
