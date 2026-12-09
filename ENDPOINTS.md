# ENDPOINTS.md

> **Status: NOT YET VERIFIED against a real session.** The shapes below are the expected ones from the PRD.
> Run **Endpoint check** (`spike.html`) while logged in to reddit.com, then replace the "Verified" column
> and paste the generated report at the bottom. Code uses `CONFIG.readBase` / `CONFIG.writeBase` in `src/config.ts`.

These are the **only** Reddit endpoints the extension calls (PRD 6.1). All API calls go through the one
queue in `src/reddit/queue.ts`; CDN media goes through a 2-wide limiter.

| Need | Request | Used in | Verified |
|---|---|---|---|
| Who am I | `GET {readBase}/api/me.json?raw_json=1` → `data.name`, `data.modhash` | `api.getMe` | ☐ |
| Saved listing | `GET {readBase}/user/{username}/saved.json?limit=100&after={cursor}&raw_json=1` → `Listing` of `t3`/`t1`, `data.after` | `jobs/sync.ts` | ☐ |
| Lookup by ID | `GET {readBase}/api/info.json?id=t3_x,t1_y&raw_json=1` (≤100 ids) → `Listing`; missing ids = deleted/inaccessible; `data.saved` flag | `jobs/csvImport.ts` | ☐ |
| Comments | `GET {readBase}{permalink}.json?raw_json=1&limit=200` → `[postListing, commentListing]`; `t1` with nested `replies`, `more` stubs counted only | `api.commentThread` (detail window, text posts) | ☐ |
| Unsave | `POST {writeBase}/api/unsave`, form `id={fullname}&uh={modhash}`, header `X-Modhash` → `{}` | `api.setSaved` | ☐ |
| Re-save | `POST {writeBase}/api/save`, same shape → `{}` | `api.setSaved` | ☐ |
| Video manifest | `GET https://v.redd.it/{id}/DASHPlaylist.mpd` (from `reddit_video.dash_url`) → `<BaseURL>` per `Representation` | `jobs/download.ts` | ☐ |
| Media originals | `GET https://i.redd.it/{media_id}.{ext}`; fallback `preview.redd.it` URL from the JSON | `jobs/download.ts` | ☐ |

## External media hosts (downloads only)

These are called only when downloading a post that links to them. Calls are spaced 1.5 s apart per site, with no account and no cookies.

| Site | Request | Notes | Verified |
|---|---|---|---|
| imgur | `GET https://i.imgur.com/{id}.mp4` (gifv/video) or `.{ext}` (image) | a missing file redirects to imgur.com (HTML), which is treated as deleted | partly: missing-file behaviour checked |
| redgifs | `GET https://api.redgifs.com/v2/auth/temporary` → `token`; `GET /v2/gifs/{id}` with `Authorization: Bearer` → `gif.urls.hd` | the public guest flow redgifs.com itself uses | **no**: blocked on the dev machine's connection |
| streamable | `GET https://api.streamable.com/videos/{code}` → `files.mp4.url` | real replies contain `https:https://cdn…`; the code fixes this | yes: reply and CDN file checked |
| youtube | — | can't be downloaded from an extension; the link is kept in post.md | n/a |
| anything else | Reddit's own copy: `preview.reddit_video_preview` on v.redd.it | used as the fallback when a host fails; may be lower quality | no |

## Response handling (all endpoints)

| Signal | What the queue does |
|---|---|
| `x-ratelimit-remaining` < 5 | waits `x-ratelimit-reset` seconds before the next request |
| HTTP 429 | waits max(60 s doubling, reset), retries that one request; 3 in a row → stops for you |
| HTTP 401/403, redirect to login, HTML instead of JSON | stops: "Session problem, log in to reddit.com and Resume" |
| HTTP 5xx / network error | stops; Resume retries the same request |
| 600 requests in a rolling hour | waits until the hour rolls over, then continues |

## Verification report

_(paste the Markdown from "Copy report" here)_
