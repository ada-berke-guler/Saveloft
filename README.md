<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/saveloft-horizontal-dark.svg">
    <img alt="Saveloft" src="brand/saveloft-horizontal-light.svg" height="64">
  </picture>
</h1>

A Chrome extension (Manifest V3) for your saved Reddit posts and comments. It shows them all, lets you tag,
unsave and re-save them, and downloads them in original quality. It uses your own logged-in reddit.com
session: no API key, no server, and nothing leaves your machine. The spec is in `PRD.md`.

Saveloft is an independent project and is not affiliated with or endorsed by Reddit.

## Build and install

```sh
npm install
npm run build        # typecheck + build into dist/
npm test             # unit and job tests (fake Reddit, fake IndexedDB)
```

Then in Chrome:
1. Open `chrome://extensions` and turn on **Developer mode** (top right).
2. Click **Load unpacked** and pick the `dist/` folder.
3. Pin the extension. Clicking its icon opens the app in a tab.

After changing code, run `npm run build` again and click the reload ↻ icon on the extension card.
`npm run dev` rebuilds on every save.

## First run

1. Log in to reddit.com in the same Chrome profile.
2. Click **Endpoint check** (top right of the app). Run **1. Run read checks**, then optionally
   **2. Test unsave + re-save**. If anything fails, switch `readBase`/`writeBase` in `src/config.ts`
   (for example to `https://old.reddit.com`) and rebuild. Paste the report into `ENDPOINTS.md`.
3. Press **Sync**. The first sync walks the whole listing, about 10 pages for 1000 items, which takes ~30 s.
4. For anything older than the newest ~1000 items, request your data at
   https://www.reddit.com/settings/data-request. When it arrives, use **Import data-export CSV…** and pick both
   `saved_posts.csv` and `saved_comments.csv`. Details are then fetched 100 items per request.

## Using it

- **Sync** walks your whole saved list (the newest ~1000, Reddit's limit): adds new items, updates known
  ones, fixes the order and removes items you unsaved elsewhere. An interrupted sync resumes from its last page.
- **Unsave**: one item at a time or in bulk. Writes are spaced 3–5 s apart, so 20 items take
  about 1–2 minutes. An unsaved item leaves the library. **History** has an undo (re-save) button for
  every unsave; the next Sync brings the item back.
- **Download** always downloads again; the library does not remember what was already downloaded.
  Toggles above the list: **Comments** adds each post's comments to its post.md (one extra request per
  post); **Unsave after download** unsaves every item that downloaded successfully (failed or skipped
  ones stay saved).
- **Tags**: add your own tags in the detail window or to a selection (**Tag** in the bottom bar), then
  filter by tag. Tags survive Sync and are part of the library export.
- **Whole subreddit**: pick a subreddit in the filter and a bar offers Download all / Unsave all / Tag all.
- **Comments**: opening any post loads its comments (one Reddit request, through the
  same rate-limited queue). Each top-level comment and its replies is one slide: swipe sideways or use
  ‹ › to move between them, and scroll inside a slide for long threads.
- **Download** saves to `Downloads/Saveloft/{subreddit}/{date}_{id}_{slug}/` as `post.md`, `post.json`
  and the media:
  - images: the `i.redd.it` original
  - galleries: `01.jpg`, `02.png`… in gallery order
  - `v.redd.it` videos: best video and audio muxed into `video.mp4` with ffmpeg.wasm (no re-encode)
  - imgur, redgifs and streamable: the original file from that site
  - other external videos: Reddit's own copy, if it kept one (may be lower quality, shown with a ⚠ warning)
  - YouTube and imgur albums: link only, in `post.md`
- **Media only** (button next to the bulk actions): while it is ON, every download saves only the photo or
  video, with no `post.md` or `post.json`. Posts without media (text, comments, YouTube links) are skipped. The
  setting is remembered.
- **Post folders** (next to Media only): ON (default) gives every post its own folder as above. OFF saves
  straight into `Downloads/Saveloft/{subreddit}/`, and each file is named after the post instead:
  `{date}_{id}_{slug}.jpg` / `.mp4` / `.md` / `.json`, gallery images `{date}_{id}_{slug}_01.jpg`. Remembered too.
- **Bulk download inside a folder** (more than one post, while viewing f/name) saves to
  `Downloads/Saveloft/{folder name}/` instead, with no subreddit level: `{folder name}/{date}_{id}_{slug}/`, or the
  files themselves when Post folders is off. Characters Windows forbids are removed. If the name would clash with
  a subreddit in the library, Windows device names (`con`, `nul`…) or the app's own folders (names starting
  with `_`), ` (folder)` is added: `pics (folder)`. A single post downloaded from a folder still goes to its
  subreddit folder.
- **Export library** writes JSON and CSV to `Downloads/Saveloft/_library/`. **Import library** restores
  from that JSON.
- Set Chrome's "Ask where to save each file" to **off**, or Chrome asks about every file.

## Safety (PRD section 6)

Everything goes through one queue (`src/reddit/queue.ts`): one read every 2.5–3.5 s, one write every 3–5 s,
and at most 600 requests per hour. 429s back off, and session problems stop the queue until you press
Resume. There is no background syncing, the user agent is never changed, and no password is ever stored.
All limits are in `src/config.ts`.

## Layout

```
src/config.ts            all tunable limits
src/reddit/queue.ts      the one rate-limited request queue
src/reddit/api.ts        the only Reddit endpoints used
src/reddit/parse.ts      Reddit JSON -> Item, original-quality media URLs
src/reddit/dash.ts       DASH manifest reader
src/jobs/*.ts            sync, unsave, download, CSV import, library export
src/download/*.ts        file naming, chrome.downloads, ffmpeg muxing, post.md
src/app/                 Vue 3 + Pinia UI (app.html)
src/spike/spike.ts       Phase 0 endpoint check (spike.html)
tests/                   vitest
```
