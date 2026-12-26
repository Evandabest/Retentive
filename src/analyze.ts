import type { Metrics, Platform, Point, Post, Snapshot, Store, Video } from './db.ts';

/** Smallest group worth comparing. Below this, one lucky video decides the result. */
export const MIN_GROUP = 5;

export interface Moment { seconds: number; change: number; spoken: string; shot: number | null }
export interface Row { post: Post; video: Video | undefined; snapshot: Snapshot; metrics: Metrics }
export interface Comparison { feature: string; metric: string; groups: { label: string; n: number; median: number }[]; spread: number }

export const median = (values: number[]) => {
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

export function moment(video: Video | undefined, seconds: number, change: number): Moment {
  const spoken = video?.words.filter((w) => w.e >= seconds - 1.5 && w.s <= seconds + 0.5).map((w) => w.w).join(' ') ?? '';
  const shot = video?.cuts.length ? video.cuts.filter((c) => c <= seconds).length : null;
  return { seconds: Math.round(seconds * 10) / 10, change, spoken, shot };
}

/**
 * Finds where the curve falls fastest and where it rises (rewatching). The first three seconds are
 * excluded because every video loses viewers there; the hook figure covers them.
 */
export function retentionMoments(points: Point[], video: Video) {
  const duration = video.duration;
  if (!duration || points.length < 10) return null;
  const at = (seconds: number) => points.reduce((best, p) => (Math.abs(p.position * duration - seconds) < Math.abs(best.position * duration - seconds) ? p : best)).ratio;
  const window = Math.max(1.5, duration / 25);
  const steps: { seconds: number; change: number }[] = [];
  for (let t = 3; t + window <= duration - 1; t += 0.5) steps.push({ seconds: t + window / 2, change: at(t + window) - at(t) });
  const pick = (sorted: typeof steps, keep: (change: number) => boolean) => {
    const chosen: typeof steps = [];
    for (const s of sorted) {
      if (chosen.length < 3 && keep(s.change) && chosen.every((c) => Math.abs(c.seconds - s.seconds) > window * 1.5)) chosen.push(s);
    }
    // A window says roughly where; report the sharpest point inside it so the words line up.
    return chosen.map((s) => {
      let best = { seconds: s.seconds, step: 0 };
      for (let x = s.seconds - window / 2; x < s.seconds + window / 2; x += 0.2) {
        const step = (at(x + 0.4) - at(x)) * Math.sign(s.change);
        if (step > best.step) best = { seconds: x + 0.2, step };
      }
      return moment(video, best.seconds, s.change);
    });
  };
  const slope = steps.length ? median(steps.map((s) => s.change)) : 0;
  return {
    atThreeSeconds: at(3),
    drops: pick([...steps].sort((a, b) => a.change - b.change), (c) => c < Math.min(-0.02, slope * 1.5)),
    spikes: pick([...steps].sort((a, b) => b.change - a.change), (c) => c > 0.02),
  };
}

/** The reading to compare posts by: the 7-day checkpoint if there is one, else the newest. */
export function representative(snapshots: Snapshot[]): Snapshot | undefined {
  return snapshots.find((s) => s.checkpoint === 168) ?? snapshots.at(-1);
}

export function rows(store: Store, platform: Platform): Row[] {
  const videos = new Map(store.videos().map((v) => [v.id, v]));
  return store.posts().filter((p) => p.platform === platform).flatMap((post) => {
    const history = store.snapshots(post.id);
    const snapshot = representative(history);
    if (!snapshot) return [];
    const video = videos.get(post.video_id ?? '');
    // Analytics arrive later than counts, so fill gaps from the newest reading that has them.
    const metrics: Metrics = Object.assign({}, ...history.map((s) => s.metrics), snapshot.metrics);
    if (metrics.views) {
      const actions = (metrics.likes ?? 0) + (metrics.comments ?? 0) + (metrics.shares ?? 0) + (metrics.saved ?? 0);
      metrics.engagementRate = (actions / metrics.views) * 100;
    }
    if (metrics.averageViewPercentage === undefined && metrics.averageViewDuration !== undefined && video?.duration) {
      metrics.averageViewPercentage = (metrics.averageViewDuration / video.duration) * 100;
    }
    return [{ post, video, snapshot, metrics }];
  });
}

const NUMERIC = ['durationSeconds', 'wordsPerMinute', 'wordCount', 'hookWords', 'secondsPerShot', 'cutsInFirst3s', 'publishHour'];
const IGNORED = ['hook', 'tags', 'shotCount'];

/** Compares each content feature against each outcome. These are associations, not proof of cause. */
export function compare(data: Row[], metrics = ['averageViewPercentage', 'views', 'engagementRate']): Comparison[] {
  const results: Comparison[] = [];
  const enriched = data.filter((r) => r.video).map((r) => ({
    ...r,
    features: { ...r.video!.features, ...(r.post.published_at && { publishHour: new Date(r.post.published_at).getHours() }) } as Video['features'],
  }));
  const names = [...new Set(enriched.flatMap((r) => Object.keys(r.features)))].filter((n) => !IGNORED.includes(n));

  for (const metric of metrics) {
    const scored = enriched.filter((r) => r.metrics[metric] !== undefined);
    for (const feature of names) {
      const have = scored.filter((r) => r.features[feature] !== undefined);
      if (have.length < MIN_GROUP * 2) continue;
      let label = (value: unknown) => String(value);
      if (NUMERIC.includes(feature)) {
        const cut = median(have.map((r) => Number(r.features[feature])));
        label = (value) => (Number(value) > cut ? `over ${cut}` : `${cut} or less`);
      }
      const groups = new Map<string, number[]>();
      for (const r of have) {
        const name = label(r.features[feature]);
        groups.set(name, [...(groups.get(name) ?? []), r.metrics[metric]]);
      }
      const usable = [...groups].filter(([, v]) => v.length >= MIN_GROUP).map(([l, v]) => ({ label: l, n: v.length, median: median(v) })).sort((a, b) => b.median - a.median);
      if (usable.length < 2) continue;
      const overall = median(have.map((r) => r.metrics[metric]));
      results.push({ feature, metric, groups: usable, spread: overall ? (usable[0].median - usable.at(-1)!.median) / overall : 0 });
    }
  }
  return results.filter((r) => r.spread > 0.1).sort((a, b) => b.spread - a.spread);
}
