// 模擬テストを実行する（npm test）。
// tests/*.test.ts を esbuild（vite・wrangler が使うもの。依存は増やさない）で Node 向けに 1 ファイルへまとめ、順に実行する。
// 本物の Anthropic・ElevenLabs には接続しない（fetch とプロバイダーは模擬）。
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, '..', 'node_modules', '.cache', 'tests');
mkdirSync(outDir, { recursive: true });

const files = readdirSync(here).filter((f) => f.endsWith('.test.ts')).sort();
const failed = [];
for (const f of files) {
  const outfile = join(outDir, f.replace(/\.ts$/, '.mjs'));
  await build({ entryPoints: [join(here, f)], bundle: true, platform: 'node', format: 'esm', outfile, logLevel: 'error' });
  console.log(`\n===== ${f}`);
  const r = spawnSync(process.execPath, [outfile], { stdio: 'inherit' });
  if (r.status !== 0) failed.push(f);
}
console.log(failed.length ? `\nFAILED: ${failed.join(', ')}` : `\n${files.length} files ALL PASS`);
process.exitCode = failed.length ? 1 : 0;
