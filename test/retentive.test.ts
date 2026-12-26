import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { compare, retentionMoments, rows } from '../src/analyze.ts';
import { checkpointFor, collect, type Collector } from '../src/collect.ts';
import { importPosts, importRetention, number, parseCsv } from '../src/csv.ts';
import { Store, type Video } from '../src/db.ts';
import { ingest } from '../src/ingest.ts';
import { matchVideo } from '../src/match.ts';
import { report } from '../src/report.ts';

const video = (id: string, features: Video['features'] = {}): Video => ({
  id, title: `How ${id} works`, description: `About ${id}.`, duration: 40, features,
  words: [{ w: 'boring', s: 19, e: 20 }, { w: 'explanation', s: 20, e: 21 }], cuts: [0, 10, 18, 30],
});

test('checkpoints are recorded once and never from a late reading', () => {
  assert.equal(checkpointFor(0.5, []), null);
  assert.equal(checkpointFor(1.2, []), 1);
  assert.equal(checkpointFor(7, []), 6);
  assert.equal(checkpointFor(7, [6]), null);
  assert.equal(checkpointFor(170, []), 168);
  assert.equal(checkpointFor(500, []), null);
});

test('posts match by title or caption, and ambiguity matches nothing', () => {
  const videos = [video('a'), video('b')];
  assert.equal(matchVideo(videos, 'how A works!'), 'a');
  assert.equal(matchVideo(videos, 'x', 'About b.\n#tag'), 'b');
  assert.equal(matchVideo([video('a'), { ...video('c'), title: 'How a works' }], 'How a works'), null);
});

test('CSV handles quotes and dashboard number formats', () => {
  assert.deepEqual(parseCsv('\uFEFFTitle,Views\r\n"A, ""B""",5\r\n'), [{ Title: 'A, "B"', Views: '5' }]);
  assert.equal(number('1,234'), 1234);
  assert.equal(number('12.5%'), 12.5);
  assert.equal(number('1:02'), 62);
  assert.equal(number(''), undefined);
});

test('a retention drop is tied to the words and shot on screen', () => {
  const curve = Array.from({ length: 100 }, (_, i) => {
    const seconds = ((i + 1) / 100) * 40;
    return { position: (i + 1) / 100, ratio: seconds < 19 ? 0.8 : 0.5, relative: null };
  });
  const found = retentionMoments(curve, video('a'))!;
  assert.match(found.drops[0].spoken, /boring/);
  assert.equal(found.drops[0].shot, 3);
  assert.equal(found.spikes.length, 0);
});

test('collect stores snapshots and keeps going when analytics fail', async () => {
  const store = new Store(':memory:');
  store.saveVideo(video('a'));
  const source: Collector = {
    platform: 'youtube',
    list: async () => [{ id: 'x', title: 'How a works', caption: '', url: 'u', publishedAt: '2026-01-01T00:00:00Z', metrics: { views: 10, comments: 0 } }],
    analytics: async () => { throw new Error('quota'); },
    comments: async () => [],
  };
  const warnings = await collect(store, source, new Date('2026-01-02T01:00:00Z'));
  await collect(store, source, new Date('2026-01-02T01:15:00Z'));
  const [post] = store.posts();
  assert.equal(post.video_id, 'a');
  assert.deepEqual(store.snapshots(post.id).map((s) => s.checkpoint), [24]);
  assert.match(warnings[0], /quota/);
});

test('imports feed a report that compares only large enough groups', () => {
  const store = new Store(':memory:');
  const ids = Array.from({ length: 10 }, (_, i) => `v${i}`);
  ids.forEach((id, i) => store.saveVideo(video(id, { hookType: i < 5 ? 'question' : 'number' })));
  const csv = ['Video title,Views,Average percentage viewed', ...ids.map((id, i) => `How ${id} works,100,${i < 5 ? 40 : 70}`)].join('\n');
  assert.equal(importPosts(store, 'tiktok', csv), 10);
  const [finding] = compare(rows(store, 'tiktok'));
  assert.equal(finding.feature, 'hookType');
  assert.equal(finding.groups[0].label, 'number');
  assert.equal(compare(rows(store, 'tiktok').slice(1)).length, 0);
  assert.equal(importRetention(store, 'tiktok', 'How v0 works', 'seconds,retention\n0,100\n20,50'), 2);
  assert.match(report(store), /hookType/);
});

test('ingest reads a film folder and labels its hook', () => {
  const root = mkdtempSync(join(tmpdir(), 'retentive-'));
  mkdirSync(join(root, 'films', 'demo', 'src'), { recursive: true });
  writeFileSync(join(root, 'films', 'demo', 'publish.json'), JSON.stringify({ title: 'How Demos Work', description: 'd', tags: ['a'] }));
  writeFileSync(join(root, 'films', 'demo', 'src', 'words.json'), JSON.stringify([{ w: 'Why?', s: 0, e: 1 }]));
  const store = new Store(':memory:');
  assert.equal(ingest(store, root), 1);
  assert.equal(store.videos()[0].features.hookType, 'question');
});
