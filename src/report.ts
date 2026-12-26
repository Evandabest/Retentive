import { compare, retentionMoments, rows, MIN_GROUP, type Moment, type Row } from './analyze.ts';
import { PLATFORMS, type Store } from './db.ts';

const round = (n: number | undefined, digits = 1) => (n === undefined ? '–' : n.toLocaleString('en-US', { maximumFractionDigits: digits }));
const cell = (text: string) => text.replace(/[|\r\n]+/g, ' ');
const describe = (m: Moment) =>
  `${m.seconds}s${m.shot ? ` (shot ${m.shot})` : ''}: ${m.change > 0 ? '+' : ''}${Math.round(m.change * 100)} points${m.spoken ? `, during “${m.spoken}”` : ''}`;

function table(data: Row[]): string[] {
  return [
    '| Video | Age (days) | Views | Avg viewed % | Engagement % |',
    '| --- | --- | --- | --- | --- |',
    ...data.map((r) => `| ${cell(r.video?.title ?? r.post.title)} | ${round(r.snapshot.age_hours === null ? undefined : r.snapshot.age_hours / 24, 0)} | ${round(r.metrics.views, 0)} | ${round(r.metrics.averageViewPercentage)} | ${round(r.metrics.engagementRate)} |`),
  ];
}

export function report(store: Store, date = new Date()): string {
  const out = [`# Retentive report, ${date.toISOString().slice(0, 10)}`];
  for (const platform of PLATFORMS) {
    const data = rows(store, platform);
    if (!data.length) continue;
    const key = data.filter((r) => r.metrics.averageViewPercentage !== undefined).length >= data.length / 2 ? 'averageViewPercentage' : 'views';
    const ranked = [...data].sort((a, b) => (b.metrics[key] ?? -1) - (a.metrics[key] ?? -1));
    out.push('', `## ${platform}`, '', `${data.length} posts, ranked by ${key}.`, '', ...table(ranked.length > 20 ? [...ranked.slice(0, 10), ...ranked.slice(-10)] : ranked));
    const unlinked = data.filter((r) => !r.video);
    if (unlinked.length) out.push('', `${unlinked.length} posts are not linked to a local video (use \`link\`): ${unlinked.slice(0, 10).map((r) => r.post.platform_id).join(', ')}`);

    out.push('', '### What differs between stronger and weaker videos', '');
    const findings = compare(data);
    if (!findings.length) out.push(`Nothing yet. A comparison needs two groups of at least ${MIN_GROUP} videos whose medians differ by 10% or more.`);
    for (const f of findings.slice(0, 8)) {
      out.push(`- **${f.feature}** vs ${f.metric}: ${f.groups.map((g) => `${g.label} → ${round(g.median)} (n=${g.n})`).join('; ')}`);
    }
    if (findings.length) out.push('', 'These are associations across uncontrolled posts. Test one with a deliberate A/B batch before adopting it.');

    const curves = ranked.flatMap((r) => {
      const found = r.video && retentionMoments(store.retention(r.post.id), r.video);
      return found ? [{ r, found }] : [];
    });
    if (curves.length) out.push('', '### Retention moments');
    // Newest videos first: they best reflect what the next batch will look like.
    curves.sort((a, b) => (b.r.post.published_at ?? '').localeCompare(a.r.post.published_at ?? ''));
    for (const { r, found } of curves.slice(0, 15)) {
      out.push('', `#### ${cell(r.video!.title)}`, '', `Watching at 3s: ${Math.round(found.atThreeSeconds * 100)}%. Hook: “${r.video!.features.hook ?? ''}”`);
      for (const m of found.drops) out.push(`- Drop at ${describe(m)}`);
      for (const m of found.spikes) out.push(`- Rewatch at ${describe(m)}`);
    }

    const comments = data.flatMap((r) => store.comments(r.post.id).map((c) => ({ ...c, title: r.video?.title ?? r.post.title })));
    const questions = comments.filter((c) => c.text.includes('?')).sort((a, b) => b.likes - a.likes).slice(0, 10);
    if (questions.length) out.push('', '### Viewer questions (possible future videos)', '', ...questions.map((c) => `- “${cell(c.text).slice(0, 200)}” on ${cell(c.title)} (${c.likes} likes)`));
  }
  if (out.length === 1) out.push('', 'No data yet. Run `collect` or `import` first.');
  return out.join('\n') + '\n';
}
