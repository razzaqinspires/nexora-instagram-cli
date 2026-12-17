const HASHTAG_PATTERN = /#[\p{L}\p{N}_]+/gu;

export function normalizeHashtags(input) {
  const values = Array.isArray(input) ? input : String(input || '').match(HASHTAG_PATTERN) || [];
  const normalized = [...new Set(values.map(value => String(value).trim().replace(/^#/, '').toLowerCase())
    .filter(value => /^[\p{L}\p{N}_]{2,50}$/u.test(value)))];
  return normalized.map(value => `#${value}`);
}

export function isInstagramReelUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);
    return ['instagram.com', 'www.instagram.com', 'm.instagram.com'].includes(url.hostname.toLowerCase())
      && /^\/reel\/([A-Za-z0-9_-]+)\/?$/i.test(url.pathname);
  } catch { return false; }
}

export function rankVideoCandidates(items, { now = Date.now(), maxAgeDays = 30, includeOlder = false } = {}) {
  const minTimestamp = includeOlder ? Number.NEGATIVE_INFINITY : Math.floor((now - maxAgeDays * 86400000) / 1000);
  return items.filter(item => item.isVideo === true && item.url && Number.isFinite(Number(item.timestamp)) && Number(item.timestamp) >= minTimestamp)
    .map(item => {
      const ageHours = Math.max(1, (now / 1000 - Number(item.timestamp)) / 3600);
      const views = Math.max(0, Number(item.viewCount) || 0);
      const likes = Math.max(0, Number(item.likeCount) || 0);
      const comments = Math.max(0, Number(item.commentCount) || 0);
      const engagement = views > 0 ? (likes + comments * 2) / views : 0;
      const velocity = (views + likes * 4 + comments * 8) / ageHours;
      const freshness = 1 / Math.sqrt(ageHours);
      return { ...item, ageHours, engagement, trendScore: Math.log1p(velocity) * (1 + engagement * 5) * (1 + freshness) };
    })
    .sort((a, b) => b.trendScore - a.trendScore || b.timestamp - a.timestamp);
}
