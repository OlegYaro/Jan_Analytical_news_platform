#!/usr/bin/env node
// Живая проверка: строки «для сведения» и «не удалось проверить» на языке отчёта.
// Берёт настоящие входы прошлого прогона (candidates.json, screen/in-screen-*.json, result.json страны),
// вызывает настоящий `claude -p`: /triage (английские название и орган), /screen-act (то же по тексту),
// затем /translate-ru для русского письма — и печатает строки письма на обоих языках.
// Сначала дешёвый вызов haiku читает долю 5-часового окна; при ≥ 90 % ничего не запускается.
// Работает во временной папке; прогон и рабочая папка пользователя не меняются.
//
//   node scripts/info-titles-live.mjs [<папка страны прогона>]   по умолчанию — UZ последнего прогона в ~/RegWatch
//   node scripts/info-titles-live.mjs --force                    без проверки лимита
//
// Код выхода: 0 — все строки на языке письма; 1 — остались строки в оригинале; 2 — лимит/нет claude/провал.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildClaudeEnv, findClaude } from '../src/main/env.ts';
import { buildDigest, collectTranslatable } from '../src/main/digest/build.ts';
import { runStage as realRunStage } from '../src/main/runner/claude-runner.ts';
import { createStageExecutors, createTranslator } from '../src/main/runner/executors.ts';
import { enNames } from '../src/main/runner/orchestrator.ts';
import { defaultSettings } from '../src/main/settings/defaults.ts';
import { ensureWorkspace } from '../src/main/workspace.ts';

const ROOT = resolve(import.meta.dirname, '..');
const force = process.argv.includes('--force');
const argDir = process.argv.slice(2).find((a) => !a.startsWith('--'));

function latestCountryDir() {
  const runs = join(homedir(), 'RegWatch', 'runs');
  for (const r of readdirSync(runs).sort().reverse()) {
    const d = join(runs, r, 'UZ');
    if (existsSync(join(d, 'result.json')) && existsSync(join(d, 'screen'))) return d;
  }
  return null;
}
const cdirSrc = argDir ? resolve(argDir) : latestCountryDir();
if (!cdirSrc) {
  console.log('❌ Не найден прогон с экраном по тексту');
  process.exit(2);
}
console.log(`Прогон: ${cdirSrc}`);

const env = await buildClaudeEnv();
const bin = findClaude({ env });
if (!bin) {
  console.log('❌ Claude Code не найден');
  process.exit(2);
}
console.log(spawnSync(bin, ['--version'], { env, encoding: 'utf8' }).stdout.trim());

if (!force) {
  const cwd = mkdtempSync(join(tmpdir(), 'rw-limit-'));
  const r = spawnSync(
    bin,
    ['-p', 'Reply with the single word OK.', '--model', 'haiku', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'dontAsk',
      '--setting-sources', 'project', '--strict-mcp-config', '--max-turns', '1', '--no-session-persistence', '--tools', ''],
    { cwd, env, encoding: 'utf8', timeout: 120_000 },
  );
  let util = null;
  for (const line of (r.stdout ?? '').split('\n')) {
    try {
      const e = JSON.parse(line);
      if (e.type === 'rate_limit_event') util = (e.rate_limit_info?.unifiedWindows?.five_hour ?? e.rate_limit_info)?.utilization ?? util;
    } catch {
      /* не JSON */
    }
  }
  console.log(`Окно 5 ч: ${util === null ? 'не удалось узнать' : Math.round(util * 100) + ' %'}`);
  if (util !== null && util >= 0.9) {
    console.log('⏸ Использовано ≥ 90 % окна — проверка не запускается.');
    process.exit(2);
  }
}

// ── входы прошлого прогона ──
const read = (p) => JSON.parse(readFileSync(p, 'utf8'));
const candsRaw = read(join(cdirSrc, 'candidates.json'));
const cands = Array.isArray(candsRaw) ? candsRaw : candsRaw.candidates;
const byId = new Map(cands.map((c) => [c.id, c]));
const result = read(join(cdirSrc, 'result.json'));
const infoIds = (result.for_information ?? []).map((f) => f.candidate_id);
const unvIds = (result.unverified ?? []).map((u) => u.candidate_id);
// Фрагменты текста — из сохранённых входов экрана того прогона.
const frag = new Map();
for (const f of readdirSync(join(cdirSrc, 'screen')).filter((n) => n.startsWith('in-screen-'))) {
  for (const c of read(join(cdirSrc, 'screen', f)).candidates ?? []) frag.set(c.id, c);
}
const screenIds = infoIds.filter((id) => frag.has(id)).slice(0, 5);
// Отбор: «для сведения» + «не удалось проверить» + несколько заведомо посторонних (у них поля должны быть пустыми).
const irrelevant = cands.filter((c) => !infoIds.includes(c.id) && !unvIds.includes(c.id) && c.channel === 'B').slice(0, 4).map((c) => c.id);
const triageIds = [...infoIds, ...unvIds, ...irrelevant].filter((id) => byId.has(id));
console.log(`Отбор: ${triageIds.length} актов; экран: ${screenIds.length}; «для сведения» ${infoIds.length}, «не удалось проверить» ${unvIds.length}`);

// ── временная рабочая папка и настоящие исполнители ──
const ws = realpathSync(mkdtempSync(join(tmpdir(), 'regwatch-titles-')));
ensureWorkspace({ dir: ws, skillsSrc: join(ROOT, 'skills'), goldenSrc: join(ws, 'none') });
const settings = { ...defaultSettings(homedir()), workspaceDir: ws, preset: 'economy' };
settings.advanced = { ...settings.advanced, saveTranscripts: true };
const runDir = join(ws, 'runs', 'live');
const countryDir = join(runDir, 'UZ');
mkdirSync(countryDir, { recursive: true });
let cost = 0;
const runStage = async (o) => {
  const r = await realRunStage(o);
  cost += r.costUsd ?? 0;
  console.log(`  процесс ${o.invocation.stage}: модель ${o.invocation.model}, ${r.ok ? 'ok' : r.failure}, ${(r.durationMs / 1000).toFixed(1)} с, $${(r.costUsd ?? 0).toFixed(4)}`);
  return r;
};
const ex = createStageExecutors({
  schemasDir: join(ROOT, 'schemas'),
  claudeBin: () => bin,
  claudeEnv: () => env,
  fetcher: async () => {
    throw new Error('сеть в проверке не нужна');
  },
  collector: { collect: async () => ({ candidates: [] }) },
  runStage,
});
const ctx = {
  runId: 'live', runDir, workspaceDir: ws, countryDir, mode: 'dry_run',
  country: { code: 'UZ', name: 'Uzbekistan' }, window: { from: '2026-10-01', to: '2026-11-30' }, settings,
};

const tri = await ex.triage(ctx, triageIds.map((id) => byId.get(id)));
if (!tri.ok) {
  console.log(`❌ Отбор: ${tri.failure} — ${tri.message}`);
  process.exit(2);
}
const triById = new Map(tri.output.items.map((i) => [i.id, i]));
const scr = await ex.screen(
  ctx,
  screenIds.map((id) => ({ candidate: byId.get(id), prep: { hasText: true, textSource: 'html', termCount: frag.get(id).term_count, fragments: frag.get(id).fragments } })),
  'screen',
);
if (!scr.ok) {
  console.log(`❌ Экран: ${scr.failure} — ${scr.message}`);
  process.exit(2);
}
const scrById = new Map(scr.output.items.map((i) => [i.id, i]));

console.log('\n── Отбор и экран: английские названия ──');
let bad = 0;
for (const id of triageIds) {
  const t = triById.get(id);
  const s = scrById.get(id);
  const mustHave = infoIds.includes(id) || unvIds.includes(id);
  console.log(`\n${id} [${t?.decision ?? 'нет ответа'}] ${byId.get(id).title_original.slice(0, 120)}`);
  console.log(`   triage: ${t?.title_en || '—'} | ${t?.issuer_en || '—'}`);
  if (s) console.log(`   screen: ${s.title_en || '—'} | ${s.issuer_en || '—'}  (${s.decision})`);
  if (mustHave && t?.decision !== 'irrelevant' && !(t?.title_en || s?.title_en)) bad++;
}

// ── письмо на обоих языках из старого итога + новые поля ──
const merged = (id) => ({ ...enNames(triById.get(id) ?? {}), ...enNames(scrById.get(id) ?? {}) });
const newResult = {
  ...result,
  items: [],
  for_information: (result.for_information ?? []).map((f) => ({ ...f, ...merged(f.candidate_id) })),
  unverified: (result.unverified ?? []).map((u) => ({ ...u, ...merged(u.candidate_id) })),
};
const input = { runId: 'live', date: '2026-11-30', checked: { ok: 1, total: 1 }, failures: [], countries: [{ code: 'UZ', nameRu: 'Узбекистан', result: newResult, cards: {} }] };
const texts = collectTranslatable(input);
const tr = await createTranslator({ schemasDir: join(ROOT, 'schemas'), claudeBin: () => bin, claudeEnv: () => env, runStage })({ workspaceDir: ws, runDir, settings }, texts);
if (!tr.ok) {
  console.log(`❌ Перевод: ${tr.failure} — ${tr.message}`);
  process.exit(2);
}
const en = buildDigest(input, { lang: 'en' }).text;
const ru = buildDigest(input, { lang: 'ru', translate: (s) => tr.output.translations[s] ?? s }).text;
console.log('\n── Письмо (en) ──\n' + en);
console.log('── Письмо (ru) ──\n' + ru);
const leftover = (txt) => txt.split('\n').filter((l) => l.startsWith('· ') && /[ʻʼ‘’]|oʻ|gʻ|\b(haqida|toʻgʻrisida|qarori)\b/i.test(l));
const enLeft = leftover(en);
const ruLeft = leftover(ru);
console.log(`Отвергнуто переводом: ${tr.output.rejected.length}${tr.output.rejected.length ? ' — ' + tr.output.rejected.map((r) => r.diffs.join('; ')).join(' | ') : ''}`);
console.log(`Строк с узбекским текстом: en ${enLeft.length}, ru ${ruLeft.length}; актов без английского названия: ${bad}`);
console.log(`Расход: $${cost.toFixed(4)}; папка ${ws}`);
process.exit(enLeft.length || ruLeft.length || bad ? 1 : 0);
