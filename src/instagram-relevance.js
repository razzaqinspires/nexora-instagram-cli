const normalizeTerm = value => String(value ?? '')
  .normalize('NFKC')
  .toLowerCase()
  .replace(/^#+/, '')
  .replace(/[_-]+/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

function containsWholePhrase(text, phrase) {
  const words = text.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const phraseWords = phrase.split(/\s+/).filter(Boolean);
  if (!phraseWords.length || phraseWords.length > words.length) return false;
  for (let start = 0; start <= words.length - phraseWords.length; start += 1) {
    if (phraseWords.every((word, offset) => words[start + offset] === word)) return true;
  }
  return false;
}

/**
 * Deterministic caption/title relevance gate.
 * Hashtag-discovered candidates retain the relevance signal from the query
 * that produced them. Saved Reels must match configured topic terms.
 */
export function evaluateCandidateRelevance(candidate, {
  hashtags = [],
  keywords = [],
  minMatches = 1,
  enabled = true
} = {}) {
  if (!enabled) return { status: 'relevant', reason: 'filter_disabled', matches: [] };

  const configuredHashtags = new Set(hashtags.map(normalizeTerm).filter(Boolean));
  const sourceHashtag = normalizeTerm(candidate?.hashtag);
  if (candidate?.source === 'hashtag' && sourceHashtag && configuredHashtags.has(sourceHashtag)) {
    return { status: 'relevant', reason: 'hashtag_source_match', matches: ['#' + sourceHashtag] };
  }

  const title = String(candidate?.title ?? '').trim();
  const isGenericTitle = /^(?:instagram )?(?:saved )?reel$/i.test(title)
    || /^reel by @[\\p{L}\\p{N}._]+$/u.test(title);
  const text = [isGenericTitle ? '' : title, candidate?.caption ?? '']
    .join(' ')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return { status: 'uncertain', reason: 'missing_caption_and_title', matches: [] };

  const terms = [...new Set([
    ...keywords.map(normalizeTerm),
    ...hashtags.map(normalizeTerm)
  ].filter(Boolean))];
  if (!terms.length) return { status: 'uncertain', reason: 'no_relevance_terms_configured', matches: [] };

  const matches = terms.filter(term => containsWholePhrase(text, term));
  const required = Number.isInteger(minMatches) && minMatches > 0 ? minMatches : 1;
  if (matches.length >= required) {
    return { status: 'relevant', reason: 'keyword_match', matches };
  }
  return { status: 'irrelevant', reason: 'no_keyword_match', matches };
}
