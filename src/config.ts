// All tunable limits live here (PRD section 6 + 10). Change values, rebuild, reload the extension.

export const CONFIG = {
  // Which host the JSON API calls go to. Phase 0 (spike.html) tells you which one works.
  // If www refuses cookies or writes, switch to 'https://old.reddit.com'.
  readBase: 'https://www.reddit.com',
  writeBase: 'https://www.reddit.com',

  // Reads: 1 request every 2 s plus random jitter of 0.5–1.5 s.
  readIntervalMs: 2000,
  readJitterMinMs: 500,
  readJitterMaxMs: 1500,

  // Writes (save/unsave): 1 every 3–5 s, randomized.
  writeIntervalMinMs: 3000,
  writeIntervalMaxMs: 5000,

  // Media downloads from Reddit CDNs (i.redd.it, v.redd.it, preview.redd.it): max in parallel.
  mediaConcurrency: 2,

  // Pause automatically after this many Reddit API requests within a rolling hour.
  hourlyRequestCap: 600,

  // On HTTP 429: wait at least this long (or x-ratelimit-reset, whichever is larger), doubling each repeat.
  backoffInitialMs: 60_000,
  // After this many 429s in a row, stop completely and wait for me to press Resume.
  max429InARow: 3,

  // If Reddit says fewer than this many requests remain, wait for the reset before the next request.
  rateLimitRemainingFloor: 5,

  // Listing page size (Reddit max is 100).
  pageSize: 100,
  // Fullnames per api/info.json call (Reddit max is 100).
  infoBatchSize: 100,

  // Bulk actions over this many items ask for confirmation.
  confirmBulkOver: 10,

  // Root folder inside the Chrome Downloads directory.
  downloadRoot: 'Saveloft',

  // UI page size for the list view.
  listPageSize: 100,
} as const

export function randBetween(min: number, max: number): number {
  return min + Math.random() * (max - min)
}
