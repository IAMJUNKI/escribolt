const fs = require('fs');
const path = require('path');
const { parseProBrandedLlmModels } = require('../utils/format');

function loadRootEnv() {
  try {
    const envPath = path.join(__dirname, '..', '..', '..', '.env');
    if (fs.existsSync(envPath)) {
      const lines = fs.readFileSync(envPath, 'utf8').split('\n');
      for (const line of lines) {
        const t = line.trim();
        if (!t || t.startsWith('#')) continue;
        const i = t.indexOf('=');
        if (i === -1) continue;
        const k = t.slice(0, i).trim();
        const v = t.slice(i + 1).trim();
        if (k && !process.env[k]) process.env[k] = v;
      }
    }
  } catch (_e) {}
}

loadRootEnv();

const APP_PROTOCOL = process.env.ESCRIBOLT_APP_PROTOCOL || 'escribolt';
const APP_AUTH_REDIRECT_URI = `${APP_PROTOCOL}://auth/callback`;
const BACKEND_BASE_URL = process.env.ESCRIBOLT_BACKEND_URL || 'https://api.escribolt.com';
const TEMP_DEEPGRAM_KEY_URL = process.env.ESCRIBOLT_TEMP_DEEPGRAM_KEY_URL || `${BACKEND_BASE_URL}/api/stt/ws-token`;
const CAPABILITY_ISSUE_URL = process.env.ESCRIBOLT_CAPABILITY_ISSUE_URL || `${BACKEND_BASE_URL}/api/capabilities/issue`;
const RELAY_LLM_TRANSFORM_URL = process.env.ESCRIBOLT_RELAY_LLM_TRANSFORM_URL || `${BACKEND_BASE_URL}/api/relay/llm/transform`;
const BILLING_CHECKOUT_URL = process.env.ESCRIBOLT_BILLING_CHECKOUT_URL || `${BACKEND_BASE_URL}/api/billing/checkout-session`;
const BILLING_PORTAL_URL = process.env.ESCRIBOLT_BILLING_PORTAL_URL || `${BACKEND_BASE_URL}/api/billing/portal-session`;
const OPENAI_AGENT_MODEL = process.env.ESCRIBOLT_OPENAI_AGENT_MODEL || 'gpt-5-nano';
const GROQ_AGENT_MODEL = process.env.ESCRIBOLT_GROQ_AGENT_MODEL || 'llama-3.1-8b-instant';
const ANTHROPIC_AGENT_MODEL = process.env.ESCRIBOLT_ANTHROPIC_AGENT_MODEL || 'claude-sonnet-4-20250514';
const GEMINI_AGENT_MODEL = process.env.ESCRIBOLT_GEMINI_AGENT_MODEL || 'gemini-2.0-flash';
const PRO_LLM_PROVIDER_ID = process.env.ESCRIBOLT_PRO_LLM_PROVIDER_ID || 'escribolt';
const PRO_SUMMARY_MAX_TOKENS = 3072;
const PRO_ASK_MAX_TOKENS = 2048;
const PRO_MEMORY_SUMMARY_MAX_TOKENS = 2048;
const LOOPBACK_FEATURE_FLAGS = 'MacLoopbackAudioForScreenShare,MacSckSystemAudioLoopbackOverride';
const USE_SYSTEM_SCREEN_PICKER = process.env.ESCRIBOLT_USE_SYSTEM_SCREEN_PICKER === '1';
const ENABLE_EXPERIMENTAL_ELECTRON_MAC_LOOPBACK = process.env.ESCRIBOLT_EXPERIMENTAL_ELECTRON_MAC_LOOPBACK === '1';
const NATIVE_MAC_LOOPBACK_HELPER_PATH = process.env.ESCRIBOLT_MAC_LOOPBACK_HELPER_PATH || '';
const NATIVE_MAC_FN_KEY_HELPER_PATH = process.env.ESCRIBOLT_MAC_FN_KEY_HELPER_PATH || '';
const DEVICE_ID_HASH_SALT = process.env.ESCRIBOLT_DEVICE_HASH_SALT || 'escribolt-device-v1';

const PRO_MODEL_ALIASES_ENV = process.env.ESCRIBOLT_PRO_MODEL_ALIASES_JSON || process.env.PRO_LLM_MODEL_ALIASES_JSON || '';
const PRO_DEFAULT_ALIAS_ENV = process.env.ESCRIBOLT_PRO_DEFAULT_MODEL_ALIAS || process.env.PRO_LLM_DEFAULT_MODEL_ID || '';
const PRO_BRANDED_LLM_MODELS = parseProBrandedLlmModels(PRO_MODEL_ALIASES_ENV, PRO_DEFAULT_ALIAS_ENV);
const PRO_DEFAULT_LLM_MODEL_ALIAS = PRO_BRANDED_LLM_MODELS[0].id;
const PRO_BRANDED_LLM_MODEL_LOOKUP = new Map();
PRO_BRANDED_LLM_MODELS.forEach((entry) => {
  PRO_BRANDED_LLM_MODEL_LOOKUP.set(entry.id, entry);
});

console.log(`[config] BACKEND_BASE_URL = ${BACKEND_BASE_URL}`);

module.exports = {
  ANTHROPIC_AGENT_MODEL,
  APP_AUTH_REDIRECT_URI,
  APP_PROTOCOL,
  BACKEND_BASE_URL,
  BILLING_CHECKOUT_URL,
  BILLING_PORTAL_URL,
  CAPABILITY_ISSUE_URL,
  DEVICE_ID_HASH_SALT,
  ENABLE_EXPERIMENTAL_ELECTRON_MAC_LOOPBACK,
  GEMINI_AGENT_MODEL,
  GROQ_AGENT_MODEL,
  LOOPBACK_FEATURE_FLAGS,
  NATIVE_MAC_FN_KEY_HELPER_PATH,
  NATIVE_MAC_LOOPBACK_HELPER_PATH,
  OPENAI_AGENT_MODEL,
  PRO_ASK_MAX_TOKENS,
  PRO_BRANDED_LLM_MODEL_LOOKUP,
  PRO_BRANDED_LLM_MODELS,
  PRO_DEFAULT_LLM_MODEL_ALIAS,
  PRO_LLM_PROVIDER_ID,
  PRO_MEMORY_SUMMARY_MAX_TOKENS,
  PRO_SUMMARY_MAX_TOKENS,
  RELAY_LLM_TRANSFORM_URL,
  TEMP_DEEPGRAM_KEY_URL,
  USE_SYSTEM_SCREEN_PICKER,
  loadRootEnv,
};
