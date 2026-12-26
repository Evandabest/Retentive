# Retentive

Reads the analytics of published short videos, lines them up with what was on screen and being said, and writes a report for improving the next batch. Runs locally, on your own accounts.

> **Status:** early. The tests use made-up data; the YouTube and Instagram connectors have not yet been run against a real account.

## Where the data comes from

| Platform | Method | What you get |
| --- | --- | --- |
| YouTube | Data API and Analytics API (OAuth, read-only scopes) | Counts, watch time, average percentage viewed, retention curve, comments |
| Instagram | Instagram API with Instagram Login (professional account) | Reel views, reach, watch time, skip rate where offered, comments |
| TikTok | CSV import | Whatever the export or your sheet holds |

Retentive does not sign in by browser automation, unlike [Videploy](https://github.com/Evandabest/Videploy), which needs it to publish. TikTok's Display API has no watch time or retention, so it is not connected.

## Setup

Needs Node 22.13+.

```sh
npm install
cp .env.example .env
```

**YouTube.** In Google Cloud Console, enable *YouTube Data API v3* and *YouTube Analytics API*, create an OAuth client of type *Desktop app*, and put its ID and secret in `.env`. Set the consent screen's publishing status to *In production*: in *Testing*, the sign-in expires after 7 days. Then run `npm run retentive -- login youtube`. If comments are refused with this read-only sign-in, set `YOUTUBE_API_KEY`.

**Instagram.** In the Meta app dashboard, add the Instagram product, add your professional account, and generate a long-lived token with `instagram_business_basic`, `instagram_business_manage_insights` and, for comment text, `instagram_business_manage_comments`. Run `npm run retentive -- login instagram` and paste it.

## Use

```sh
npm run retentive -- ingest ../animated-shorts   # scripts, word timings, shot cuts, titles
npm run retentive -- collect                     # fetch posts and due snapshots
npm run retentive -- report                      # writes data/reports/<date>.md
npm run retentive -- report --advise             # adds a next-batch brief from Claude Code
```

`--advise` sends the report, including viewer comments, to Claude through your local `claude` CLI, with its tools turned off.

### Snapshots

`collect` records a reading at 1, 6, 24 and 48 hours and at 7 and 30 days, then refreshes daily. A checkpoint is only filled if `collect` runs close enough to it, so schedule it, for example with `crontab -e`:

```
*/30 * * * * cd /path/to/Retentive && /path/to/npm run retentive -- collect >> data/collect.log 2>&1
```

The machine has to be awake. YouTube's analytics and retention lag by two to three days, so early checkpoints hold view, like and comment counts only.

### Dashboard imports

```sh
npm run retentive -- import tiktok export.csv
npm run retentive -- import-retention tiktok <post-id> curve.csv
```

The first file needs a title column (`Title`, `Video title` or `Video description`) and at least one metric, such as `Views`, `Likes` or `Average watch time`; `Date` and `id` are optional. A retention file has the columns `seconds,retention` (percent still watching).

### Matching and labels

Posts are matched to local videos by title, or by a caption that starts with the description. Fix the rest with `link <platform> <post-id> <video-id>`.

`ingest` reads `films/<project>/publish.json`, then derives features (hook type, speaking speed, shot length and so on) and writes `content_metadata.json` beside the latest run. Add your own labels in `films/<project>/metadata.json`, for example `{"topic": "space", "visualStyle": "3d-cutaway", "experiment": "hook-question"}`; they are compared like any other feature.

## Reading the report

Comparisons need at least 5 videos in each group, and they are associations: organic posting is not a controlled test. Change one thing on purpose across a batch before trusting a pattern.

Posts are compared at their 7-day reading, or their latest one if that was missed, so older videos can look stronger on raw views.

## Not built yet

A web dashboard, tracking of A/B experiments as such, bandit-style topic selection, and feeding results back into the generation skills.
