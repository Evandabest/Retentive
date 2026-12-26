import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Store, Video, Word } from './db.ts';
import { extractFeatures } from './features.ts';

const read = (path: string) => (existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : undefined);
const list = (path: string) => (existsSync(path) ? readdirSync(path) : []);

function probe(path: string): number | undefined {
  try {
    const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path]);
    return Number(out.toString()) || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Reads the animated-shorts layout: films/<project>/publish.json plus whatever timing data exists.
 * Writes content_metadata.json beside the newest run. A project's optional metadata.json adds
 * hand-labelled features (topic, visualStyle, experiment, ...).
 */
export function ingest(store: Store, root: string): number {
  let count = 0;
  for (const project of list(join(root, 'films'))) {
    const film = join(root, 'films', project);
    const publish = read(join(film, 'publish.json'));
    if (!publish) continue;

    const byRun = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
    const out = join(root, 'out', project);
    const run = list(out).filter((r) => existsSync(join(out, r, 'videploy.json'))).sort(byRun).at(-1);
    const request = run ? read(join(out, run, 'videploy.json')) : undefined;
    const buildRoot = join(root, 'voice', 'build', project);
    const buildRun = run && existsSync(join(buildRoot, run)) ? run : list(buildRoot).sort(byRun).at(-1);
    const build = buildRun ? join(buildRoot, buildRun) : undefined;
    const cues = build ? read(join(build, 'cues.json')) : undefined;

    // The archived words carry the script's spelling; the aligner output in the build folder may not.
    const words: Word[] =
      read(join(film, 'src', 'words.json')) ??
      read(join(film, 'mix_words.json')) ??
      (build ? read(join(build, 'voice_tight_words.json')) : undefined) ??
      [];
    const script: unknown[][] | undefined = read(join(root, 'voice', project, 'script.json'));

    const base = {
      id: project,
      title: String(publish.title),
      description: String(publish.description ?? ''),
      duration: (request && probe(request.video)) || Number(cues?.duration) || words.at(-1)?.e || null,
      words,
      cuts: (cues?.cuts as number[] | undefined) ?? [],
    };
    const video: Video = {
      ...base,
      features: {
        ...extractFeatures(base, script?.[0]?.[1] as string | undefined),
        tags: (publish.tags ?? []).join(' '),
        ...read(join(film, 'metadata.json')),
      },
    };
    store.saveVideo(video);
    if (run) {
      const { words: _, ...metadata } = video;
      writeFileSync(join(out, run, 'content_metadata.json'), JSON.stringify(metadata, null, 2) + '\n');
    }
    count++;
  }
  return count;
}
