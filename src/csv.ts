import type { Metrics, Platform, Store } from './db.ts';
import { matchVideo } from './match.ts';

export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [[]];
  let cell = '';
  let quoted = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') cell += src[++i];
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') rows.at(-1)!.push(cell), (cell = '');
    else if (ch === '\n') rows.at(-1)!.push(cell), rows.push([]), (cell = '');
    else if (ch !== '\r') cell += ch;
  }
  rows.at(-1)!.push(cell);
  const [header, ...body] = rows.filter((r) => r.some((c) => c.trim()));
  return body.map((r) => Object.fromEntries(header.map((h, i) => [h.trim(), (r[i] ?? '').trim()])));
}

// Dashboard column names, compared without case, spaces or punctuation.
const COLUMNS: Record<string, string> = {
  views: 'views', videoviews: 'views', totalviews: 'views',
  likes: 'likes', totallikes: 'likes', comments: 'comments', totalcomments: 'comments',
  shares: 'shares', totalshares: 'shares', saves: 'saved', saved: 'saved', reach: 'reach',
  averagewatchtime: 'averageViewDuration', averageviewduration: 'averageViewDuration',
  averagepercentageviewed: 'averageViewPercentage', watchedfullvideo: 'fullWatchRate', skiprate: 'skipRate',
};
const key = (name: string) => name.toLowerCase().replace(/[^a-z]/g, '');

/** Accepts 1234, "1,234", "12.5%", "1:02" or "8.4s". */
export function number(value: string): number | undefined {
  const text = value.replace(/[,%\s]/g, '').replace(/s$/i, '');
  if (/^\d+(:\d+)+$/.test(text)) return text.split(':').reduce((total, part) => total * 60 + Number(part), 0);
  return text && Number.isFinite(Number(text)) ? Number(text) : undefined;
}

/** Imports a per-video dashboard export. Needs a title column; `id` and `date` (published) are optional. */
export function importPosts(store: Store, platform: Platform, csv: string, now = new Date()): number {
  const videos = store.videos();
  let count = 0;
  for (const row of parseCsv(csv)) {
    const cells = Object.fromEntries(Object.entries(row).map(([k, v]) => [key(k), v]));
    const title = cells.videotitle ?? cells.title ?? cells.videodescription ?? cells.description;
    if (!title) continue;
    const metrics: Metrics = {};
    for (const [column, value] of Object.entries(cells)) {
      const n = number(value);
      if (COLUMNS[column] && n !== undefined) metrics[COLUMNS[column]] = n;
    }
    if (!Object.keys(metrics).length) continue;
    const date = new Date(cells.date ?? cells.publishtime ?? cells.videopublishtime ?? cells.posttime ?? '');
    const published = Number.isNaN(date.getTime()) ? null : date.toISOString();
    const post = store.savePost({
      video_id: matchVideo(videos, title, title), platform,
      platform_id: cells.id || cells.videoid || cells.content || cells.videolink || title,
      title, url: cells.videolink || null, published_at: published,
    });
    const age = published ? (now.getTime() - date.getTime()) / 3600_000 : null;
    store.addSnapshot({ post_id: post.id, taken_at: now.toISOString(), age_hours: age, checkpoint: null, source: 'csv', metrics });
    count++;
  }
  return count;
}

/** Imports a retention curve with columns `seconds` and `retention` (percent still watching). */
export function importRetention(store: Store, platform: Platform, platformId: string, csv: string): number {
  const post = store.posts().find((p) => p.platform === platform && p.platform_id === platformId);
  if (!post) throw new Error(`unknown ${platform} post: ${platformId}`);
  const duration = store.videos().find((v) => v.id === post.video_id)?.duration;
  if (!duration) throw new Error('link this post to a video with a known duration first');
  const points = parseCsv(csv).flatMap((row) => {
    const seconds = number(row.seconds ?? '');
    const percent = number(row.retention ?? '');
    return seconds === undefined || percent === undefined ? [] : [{ position: Math.min(1, seconds / duration), ratio: percent / 100, relative: null }];
  });
  store.setRetention(post.id, points);
  return points.length;
}
