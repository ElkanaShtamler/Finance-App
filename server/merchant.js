// Shared by the sync and the site, so that both recognise the same merchant

function normalizeDescriptionForRules(description) {
  if (!description) return '';
  let text = String(description)
    .replace(/₪/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  // Remove tokens that look like pure amounts (numbers with optional comma/decimal and optional minus)
  text = text
    .split(' ')
    .filter((token) => !/^[-−]?\d[\d,\.]*$/.test(token))
    .join(' ');
  return text.trim();
}

/** Merchant text for comparing with rules: no quotes, punctuation, amounts or "(2/3)". */
function normalizeRuleText(text) {
  return normalizeDescriptionForRules(String(text || '').replace(/\(\d+\/\d+\)\s*$/, ''))
    .toLowerCase()
    .replace(/["'״׳]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

module.exports = { normalizeDescriptionForRules, normalizeRuleText };
