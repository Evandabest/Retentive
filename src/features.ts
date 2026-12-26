import type { Video, Word } from './db.ts';

const join = (words: Word[]) => words.map((w) => w.w).join(' ');

export function hookType(hook: string): string {
  if (hook.includes('?') || /^(what|why|how|who|where|when|can|could|do|does|did|is|are)\b/i.test(hook)) return 'question';
  if (/\d|\b(hundred|thousand|million|billion|trillion)\b/i.test(hook)) return 'number';
  if (/\b(you|your)\b/i.test(hook)) return 'direct-address';
  return 'statement';
}

export function titleStyle(title: string): string {
  if (/:\s*how\b/i.test(title)) return 'teaser-colon-how';
  if (/^how\b/i.test(title)) return 'how';
  if (/^(why|what)\b/i.test(title)) return 'why-what';
  return 'teaser';
}

export function extractFeatures(video: Omit<Video, 'features'>, hook?: string): Video['features'] {
  const { words, cuts, title, duration } = video;
  const features: Video['features'] = { titleStyle: titleStyle(title) };
  if (duration) features.durationSeconds = Math.round(duration * 10) / 10;
  if (words.length) {
    const first = hook ?? join(words).split(/(?<=[.?!])\s/)[0];
    const spoken = words.at(-1)!.e - words[0].s;
    features.hook = first;
    features.hookType = hookType(first);
    features.hookWords = first.split(/\s+/).length;
    features.wordCount = words.length;
    if (spoken > 0) features.wordsPerMinute = Math.round((words.length / spoken) * 60);
  }
  if (cuts.length && duration) {
    features.shotCount = cuts.length;
    features.secondsPerShot = Math.round((duration / cuts.length) * 100) / 100;
    features.cutsInFirst3s = cuts.filter((c) => c > 0 && c <= 3).length;
  }
  return features;
}
