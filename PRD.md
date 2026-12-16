# PRD: Saveloft

**Owner:** Ada (single user, my own Reddit account only)
**Status:** v0.1 draft, built to be improved over time
**Use:** Personal, non-commercial. No other users, no server, no data leaves my machine.

---

## 1. What I want

A simple tool that:

1. Shows **all** my saved Reddit posts and comments in one place.
2. Lets me **unsave** items (one at a time or in bulk).
3. Lets me **download** an item's content in the **highest quality available** (original images, full galleries, video with audio, text as Markdown).
4. Does all this **without getting my account flagged**.

UI should be plain and uncomplicated. Function first, polish later.

---

## 2. Important context (read before building)

### 2.1 The official API is not a realistic path

Since November 2025 Reddit closed self-service API access (Responsible Builder Policy). New OAuth apps, including personal "script" apps, need manual approval, and personal scripts are mostly being rejected. **Do not build this on a registered OAuth app or on keys extracted from the official Reddit app.** Extracted keys break the rules more clearly than anything else here and are the most likely thing to get flagged.

### 2.2 Chosen approach: a browser extension that uses my own logged-in session

The tool runs as a **Chrome extension (Manifest V3)** with its own full-page UI. It makes the same kind of requests my browser already makes when I browse my saved page, using my existing reddit.com login cookies.

Why this approach:
- No API key, no approval needed.
- Requests come from my real browser, my real IP, my real session, at a human pace. To Reddit it looks like me scrolling my saved page.
- Extensions can download files into folders (`chrome.downloads`), which a web page or Claude artifact can't do properly.

Honest caveat: this is still automation on a logged-in session, which Reddit's terms don't explicitly bless. At personal volume (a few hundred to a few thousand requests, spread out) the risk is low, but it is not zero. Section 6 is the main defense. If Reddit changes its internals, parts may break and need fixing, which is expected.

### 2.3 Backup source: Reddit's official data export

Reddit's listing endpoints only return the **most recent ~1000** saved items. To see everything:
- Request my data at `https://www.reddit.com/settings/data-request` (GDPR export). It includes `saved_posts.csv` and `saved_comments.csv` with the IDs and permalinks of **all** saved items.
- The extension must support **importing these CSVs**, then filling in the details for each ID in batches (see 4.2).

This is 100% sanctioned and should be treated as the source of truth for "all my saved items".

---

## 3. Phase 0: verification spike (do this first, before any UI)

Reddit's internals change. Before writing features, write a tiny test page in the extension that checks, using my session, which of these actually work today. Log results to the console and a simple results table. Do not assume.

| Need | Candidate endpoint (verify) | Notes |
|---|---|---|
| Who am I | `GET https://www.reddit.com/api/me.json` | Gives username and `modhash` (needed for write actions on old-style endpoints) |
| Saved listing | `GET https://www.reddit.com/user/{username}/saved.json?limit=100&after={cursor}&raw_json=1` | Paginate with `after`. `raw_json=1` avoids `&amp;` escaping in URLs |
| Lookup by ID | `GET https://www.reddit.com/api/info.json?id=t3_xxx,t1_yyy&raw_json=1` | Up to 100 fullnames per call. Used for CSV import |
| Unsave | `POST https://www.reddit.com/api/unsave` with `id={fullname}` and header `X-Modhash` or form field `uh` | Also try `old.reddit.com` if www refuses |
| Re-save (undo) | `POST https://www.reddit.com/api/save` same shape | For an undo button |
| Video manifest | `https://v.redd.it/{id}/DASHPlaylist.mpd` | For picking best video and audio streams |

If `.json` endpoints don't work with cookies on `www`, try `old.reddit.com`. If neither works, fall back to what the new Reddit web UI itself calls (inspect DevTools Network tab on the saved page) and document it in `ENDPOINTS.md`.

**Output of Phase 0:** an `ENDPOINTS.md` file listing exactly what works, request shape, and response sample. Everything else is built on that.

---

## 4. Features

### 4.1 Sync saved items
- Button: **Sync**. Walks the saved listing page by page (100 per page) until no `after` cursor.
- Stores each item locally in **IndexedDB** (extension storage, survives restarts).
- Incremental sync: stop early when reaching items already stored, unless "Full resync" is pressed.
- Show progress: "Page 4 / ~10, 400 items".

### 4.2 Import from Reddit data export
- Drop in `saved_posts.csv` and `saved_comments.csv`.
- Build fullnames (`t3_` for posts, `t1_` for comments), skip ones already stored.
- Fetch details via `api/info.json` in batches of 100, rate limited (section 6).
- Items Reddit returns as deleted or removed: keep them with a "deleted" badge, so I know they existed.

### 4.3 Browse
Simple list view, one row per item:
- Thumbnail (if any), title or comment snippet, subreddit, author, date saved order, score, type badge (text / image / gallery / video / link / comment).
- Click row: expands to show full text (rendered Markdown), media preview, link to open on Reddit.

Filters and tools (keep simple):
- Search box (title, body, subreddit, author).
- Filter by subreddit (dropdown with counts), by type, by NSFW yes/no.
- Sort: saved order (default), post date, score, comment count, subreddit; each in both directions.
- Checkbox per row + "select all visible" for bulk actions.

### 4.4 Unsave
- Per item "Unsave" button, plus bulk "Unsave selected".
- Bulk unsave runs through the same rate limiter, one request at a time, with a visible queue and a **Cancel** button.
- After unsave: item stays in local DB marked `unsaved_at` (hidden by default, toggle "show unsaved"). Gives me an **Undo / Re-save** option and a history.
- Confirmation before bulk actions over 10 items.

### 4.5 Download (highest quality)
Per item "Download", bulk "Download selected". Save via `chrome.downloads` into:

```
Downloads/Saveloft/{subreddit}/{YYYY-MM-DD}_{id}_{short-title-slug}/
    post.md          # title, author, subreddit, date, permalink, score, body
    post.json        # raw Reddit JSON for the item, untouched
    media files...   # see rules below
```

Quality rules by type (always pick the original, never a resized preview):

- **Text post:** `selftext` as `post.md`. Also save `selftext_html` rendered version only if cheap. Inline image links in the body are downloaded too.
- **Comment:** comment body as Markdown plus a header with the parent post title and permalink. Optional later: fetch the parent post too.
- **Single image (`i.redd.it`):** download the URL in `url` directly. That is the original upload. Do not use `preview.images[].resolutions`; if `url` is missing, use `preview.images[0].source.url`.
- **Gallery:** read `gallery_data.items` for order, then `media_metadata[media_id].s.u` (or `.s.gif` / `.s.mp4` for animated) for the original. Name files `01.jpg`, `02.png`... in gallery order. Fix extension from `m` (mime type).
- **Reddit video (`v.redd.it`):** video and audio are separate streams.
  - Parse `DASHPlaylist.mpd`, pick the highest-bandwidth video representation and the best audio representation.
  - Mux with **ffmpeg.wasm** inside the extension (stream copy, no re-encode: `-c copy`) into `video.mp4`.
  - If muxing fails, save video and audio as separate files and show a warning rather than failing silently.
  - Animated GIF posts on Reddit are usually silent MP4s; save the MP4.
- **Crossposts:** resolve to `crosspost_parent_list[0]` and download from there.
- **External links (imgur, redgifs, YouTube, articles):** v1 just saves the link in `post.md` and marks it "external". Later phases can add handlers (imgur direct `i.imgur.com` originals first, it's easy).

Track download status per item (`not downloaded` / `downloaded` / `failed` + error) and show it in the list. Never re-download an already downloaded item unless I press "Re-download".

### 4.6 Export / backup of the index
- "Export library" button: dumps all stored item metadata as one JSON file, plus a CSV (title, subreddit, permalink, type, saved status).
- "Import library" to restore it, so a reinstall doesn't lose anything.

---

## 5. Non-goals (for now)
- No accounts, no multiple users, no cloud, no server.
- No posting, voting, commenting, or touching anyone else's content.
- No scraping of subreddits or other users. Only my own saved list.
- No mobile app.
- No pretty design system. Clean default styling is enough.

---

## 6. Not getting flagged (hard requirements)

These are rules, not suggestions:

1. **Only my session, only my saved list.** Never touch other endpoints beyond the ones in `ENDPOINTS.md`.
2. **Rate limit everything** through one shared queue:
   - Reads: max **1 request every 2 seconds**, with random jitter of 0.5 to 1.5 s.
   - Writes (unsave/save): max **1 every 3 to 5 seconds**, randomized.
   - Media downloads from `i.redd.it` / `v.redd.it` CDNs: max 2 in parallel.
   - One queue only, so syncing and unsaving never stack up into bursts.
3. **Respect Reddit's signals.** Read `x-ratelimit-remaining` / `x-ratelimit-reset` headers if present. On HTTP **429**: stop the queue, wait at least the reset time (or 60 s, doubling each repeat), then resume. On **403** or a login page: stop everything and show "Session problem, log in to reddit.com and retry". Never auto-retry in a tight loop.
4. **Session cap:** pause automatically after ~600 requests in one hour and show a message. Bulk jobs over that just continue next hour.
5. **No fake headers.** Don't spoof user agents or forge anything. Requests should look exactly like my normal browser because they are.
6. **No background or scheduled syncing in v1.** Everything runs only when I press a button.
7. **Never store my password.** The extension never asks for credentials; it relies on me being logged in on reddit.com.

---

## 7. Tech stack

- **Chrome extension, Manifest V3.**
  - `host_permissions`: `https://www.reddit.com/*`, `https://old.reddit.com/*`, `https://i.redd.it/*`, `https://v.redd.it/*`, `https://preview.redd.it/*`, `https://external-preview.redd.it/*`.
  - `permissions`: `downloads`, `storage`, `unlimitedStorage`.
- **UI:** a full-tab extension page (`app.html`), opened by clicking the extension icon. Vue 3 + TypeScript via Vite (or plain TS if it stays small). I know Vue 3 / TS / Pinia, keep it in that world.
- **Storage:** IndexedDB via `idb` or Dexie. Tables: `items`, `downloads`, `actions_log`, `settings`.
- **Video muxing:** `@ffmpeg/ffmpeg` (ffmpeg.wasm), loaded only when a video is downloaded.
- **Markdown rendering in UI:** `marked` + `DOMPurify` (Reddit content is untrusted, always sanitize).
- **No backend.** If the extension approach ever dies, plan B is a local Python (FastAPI) app driving my real browser, but not in v1.

### Data model (item)
```
id            fullname, e.g. t3_abc123 (primary key)
kind          post | comment
type          text | image | gallery | video | link | comment
subreddit, author, title, body_md, permalink, url
created_utc, score, num_comments, over_18
media         { originals: [{url, mime, w, h}], video: {mpd, fallback_url} }
raw           full Reddit JSON
source        listing | export_csv
saved_index   position in saved order (0 = most recent)
status        saved | unsaved | deleted_on_reddit
unsaved_at, last_synced_at
download      { state, path, error, at }
```

---

## 8. Build order

1. **Phase 0:** endpoint spike and `ENDPOINTS.md` (section 3).
2. **Phase 1:** rate-limited request queue + sync + IndexedDB + plain list view with search.
3. **Phase 2:** unsave / re-save with queue, cancel, undo, history.
4. **Phase 3:** downloads: text, single image, gallery, then `v.redd.it` with ffmpeg.wasm.
5. **Phase 4:** CSV import from the data export, library export/import.
6. **Later ideas:** imgur/redgifs handlers, my own tags and notes per item, "open random saved item", duplicate detection, dark mode, keyboard shortcuts.

Each phase must be usable on its own before moving to the next.

---

## 9. Acceptance checks

- Sync of my saved list finishes with no 429s and no errors, and item count matches what I see on Reddit (up to the 1000 limit).
- CSV import brings the count up to the full total from the export.
- Unsaving 20 items in bulk works, takes roughly a minute or more (that's the point), and they disappear from my saved page on reddit.com.
- Re-save restores an item.
- A gallery downloads every image at original resolution in the right order.
- A `v.redd.it` video downloads as one MP4 with audio, same resolution as the highest option Reddit offers.
- Closing and reopening Chrome keeps the whole library.
- Pulling the network cable mid-sync stops cleanly and resumes from where it left off.

---

## 10. Notes for Claude when building this
- Keep code simple and readable; I'll extend it myself.
- Verify endpoints, don't trust this doc's guesses over real responses.
- Put the rate limits in one `config.ts` so I can tune them.
- When something about Reddit's behavior is uncertain, log it and fail safe (stop, tell me) instead of retrying.
