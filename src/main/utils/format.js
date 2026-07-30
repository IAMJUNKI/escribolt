function toSlug(value, fallback = '') {
  const slug = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || fallback;
}

function formatModelAliasLabel(alias) {
  const tokens = String(alias || '')
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .split(' ')
    .filter(Boolean);
  if (!tokens.length) return 'Model';
  return tokens
    .map((token) => token.charAt(0).toUpperCase() + token.slice(1).toLowerCase())
    .join(' ');
}

function parseProBrandedLlmModels(rawValue, defaultAlias = '') {
  const normalizedDefaultAlias = toSlug(defaultAlias, '');
  const fallback = [
    {
      id: 'hercules',
      label: 'Hercules',
      helperText: 'Fast managed reasoning',
      contextWindowTokens: null,
    },
    {
      id: 'atlas',
      label: 'Atlas',
      helperText: 'Deeper managed reasoning',
      contextWindowTokens: null,
    },
    {
      id: 'zeus',
      label: 'Zeus',
      helperText: 'Maximum managed reasoning',
      contextWindowTokens: null,
    },
  ];

  if (normalizedDefaultAlias && !fallback.some((entry) => entry.id === normalizedDefaultAlias)) {
    fallback.unshift({
      id: normalizedDefaultAlias,
      label: formatModelAliasLabel(normalizedDefaultAlias),
      helperText: 'Managed alias',
      contextWindowTokens: null,
    });
  }

  if (typeof rawValue !== 'string' || !rawValue.trim()) {
    return fallback;
  }

  try {
    const parsed = JSON.parse(rawValue);
    const source = Array.isArray(parsed) ? parsed : [];
    const seen = new Set();
    const normalized = source
      .map((entry) => {
        const idCandidate = entry && (entry.id || entry.alias || entry.label)
          ? String(entry.id || entry.alias || entry.label)
          : '';
        const id = toSlug(idCandidate, '');
        if (!id || seen.has(id)) return null;
        seen.add(id);

        const label = String(entry && (entry.alias || entry.label) ? (entry.alias || entry.label) : '').trim()
          || formatModelAliasLabel(id);
        const helperText = String(entry && entry.helperText ? entry.helperText : '').trim();
        const contextWindowCandidate = Number(entry && (entry.contextWindowTokens ?? entry.contextLimitTokens));
        const contextWindowTokens = Number.isFinite(contextWindowCandidate) && contextWindowCandidate > 0
          ? Math.floor(contextWindowCandidate)
          : null;

        return {
          id,
          label,
          helperText: helperText || 'Managed alias',
          contextWindowTokens,
        };
      })
      .filter(Boolean);

    return normalized.length ? normalized : fallback;
  } catch (_error) {
    return fallback;
  }
}

module.exports = {
  formatModelAliasLabel,
  parseProBrandedLlmModels,
  toSlug,
};
