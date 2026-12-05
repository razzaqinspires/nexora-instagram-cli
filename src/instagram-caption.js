/** Extract the original Instagram caption without rewriting its text or hashtags. */
export function extractSourceCaption(metadata) {
  if (!metadata || typeof metadata !== 'object') return '';

  const candidates = [
    metadata.caption?.text,
    metadata.caption_text,
    metadata.edge_media_to_caption?.edges?.[0]?.node?.text,
    metadata.description,
    metadata.title
  ];
  const caption = candidates.find(value => typeof value === 'string' && value.trim().length > 0)?.trim() || '';
  if (caption) return caption;

  const tags = Array.isArray(metadata.hashtags)
    ? metadata.hashtags
    : Array.isArray(metadata.tags) ? metadata.tags : [];
  const normalized = tags
    .map(tag => String(typeof tag === 'object' ? tag.name || tag.tag || '' : tag).trim().replace(/^#/, ''))
    .filter(tag => /^[\p{L}\p{N}_]+$/u.test(tag));
  return [...new Set(normalized)].map(tag => `#${tag}`).join(' ');
}

export function chooseUploadCaption({ sourceCaption = '', overrideCaption, defaultCaption = '', preserveSourceCaption = true } = {}) {
  if (typeof overrideCaption === 'string') return overrideCaption;
  if (preserveSourceCaption && typeof sourceCaption === 'string' && sourceCaption.trim()) return sourceCaption;
  return String(defaultCaption || '');
}
