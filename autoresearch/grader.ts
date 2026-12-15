/**
 * LOCKED. One autoresearch experiment: score autoresearch/model.ts on the
 * train (2021–2024) and dev (2025) seasons, compare it with the incumbent
 * (the model.ts committed at HEAD), print a KEEP or DISCARD verdict and
 * append one line to results.tsv. Never opens the holdout.
 *
 *   npm run ar:grade -- --note="what this attempt changed"
 *
 * Exit codes: 0 graded, 2 STOP (lock mismatch or lookahead), 3 crash.
 */
import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { cacheDir, DEV_SEASONS, TRAIN_SEASONS } from './build_views'
import { leakCheck } from './leak_check'
import { HERE, readLock, verifyLock } from './lockfile'
import { bootstrapWinRate, loadSplit, metrics, POSITIONS, predict, splitFiles, type GradeRecord, type Metrics, type Model } from './metrics'
import type { ScoringInfo } from './view'

/** The keep rule (program.md). All must hold. */
export const KEEP_RULE = {
  minDevImprovement: 0.005, // dev MAE down ≥ 0.5%
  minWinRate: 0.9, // paired week-block bootstrap
  maxTrainWorsening: 0.0025, // train MAE up ≤ 0.25%
  maxSpearmanDrop: 0.005,
}

export interface Verdict { keep: boolean; reasons: string[] }

export function verdict(c: { dev: Metrics; train: Metrics }, inc: { dev: Metrics; train: Metrics }, winRate: number): Verdict {
  const reasons: string[] = []
  const devGain = (inc.dev.mae - c.dev.mae) / inc.dev.mae
  if (!(devGain >= KEEP_RULE.minDevImprovement)) reasons.push(`dev MAE gain ${(devGain * 100).toFixed(2)}% < ${KEEP_RULE.minDevImprovement * 100}%`)
  if (!(winRate >= KEEP_RULE.minWinRate)) reasons.push(`bootstrap win rate ${(winRate * 100).toFixed(1)}% < ${KEEP_RULE.minWinRate * 100}%`)
  if (c.dev.coverage < inc.dev.coverage) reasons.push(`dev coverage fell ${(inc.dev.coverage * 100).toFixed(2)}% → ${(c.dev.coverage * 100).toFixed(2)}%`)
  const trainLoss = (c.train.mae - inc.train.mae) / inc.train.mae
  if (trainLoss > KEEP_RULE.maxTrainWorsening) reasons.push(`train MAE worse by ${(trainLoss * 100).toFixed(2)}%`)
  if (inc.dev.spearman - c.dev.spearman > KEEP_RULE.maxSpearmanDrop) reasons.push(`dev Spearman fell ${inc.dev.spearman.toFixed(4)} → ${c.dev.spearman.toFixed(4)}`)
  return { keep: reasons.length === 0, reasons }
}

const ALLOWED_IMPORT = /^\s*import\s+type\s+\{[^}]*\}\s+from\s+'\.\/view'\s*;?\s*$/
const FORBIDDEN = [/\brequire\s*\(/, /\bprocess\b/, /\bglobalThis\b/, /\bfetch\s*\(/, /\beval\s*\(/, /\bnew\s+Function\b/, /\bDate\b/, /Math\.random/, /\bimport\s*\(/]

/** The model contract: pure, imports only view types. Returns problems. */
export function checkModelSource(src: string): string[] {
  const problems: string[] = []
  for (const line of src.split('\n')) {
    if (/^\s*(import|export\s+\*\s+from|export\s+\{[^}]*\}\s+from)\b/.test(line) && !ALLOWED_IMPORT.test(line)) problems.push(`forbidden import: ${line.trim()}`)
  }
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
  for (const re of FORBIDDEN) if (re.test(code)) problems.push(`forbidden token ${re}`)
  return problems
}

const f = (x: number, d = 4) => (Number.isFinite(x) ? x.toFixed(d) : 'NaN')

function summary(label: string, m: Metrics): string {
  const pos = POSITIONS.map((p) => `${p} ${f(m.byPosition[p].mae, 3)}`).join('  ')
  return `${label.padEnd(10)} MAE ${f(m.mae)}  bias ${f(m.bias, 3)}  coverage ${(m.coverage * 100).toFixed(2)}% (${m.covered}/${m.eligible})  spearman ${f(m.spearman)}  after-big-game ${f(m.afterBigGame.mae, 3)} (n=${m.afterBigGame.n})\n${''.padEnd(10)} ${pos}`
}

async function loadModel(path: string): Promise<Model> {
  const mod = await import(/* @vite-ignore */ `${path}?t=${Date.now()}`)
  return mod.project as Model
}

export async function gradeMain() {
  const t0 = Date.now()
  const note = (process.argv.find((a) => a.startsWith('--note='))?.slice(7) ?? '').replace(/[\t\n]/g, ' ')

  // 1. The lock.
  const lock = readLock()
  const problems = verifyLock(lock)
  if (problems.length) {
    console.error(`STOP: lock mismatch — ${problems.join('; ')}`)
    process.exit(2)
  }

  // 2. The model contract.
  const modelPath = join(HERE, 'model.ts')
  const src = readFileSync(modelPath, 'utf8')
  const contract = checkModelSource(src)
  if (contract.length) {
    console.error(`STOP: model.ts breaks the contract — ${contract.join('; ')}`)
    process.exit(2)
  }

  let candidate: Model
  let incumbent: Model
  let baseline: Model
  try {
    candidate = await loadModel(modelPath)
    baseline = await loadModel(join(HERE, 'model.baseline.ts'))
    // The incumbent is model.ts as committed at HEAD (the best kept so far).
    let headSrc: string | undefined
    try { headSrc = execFileSync('git', ['show', 'HEAD:autoresearch/model.ts'], { cwd: HERE, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }) } catch { headSrc = undefined }
    if (headSrc !== undefined) {
      mkdirSync(join(HERE, '.incumbent'), { recursive: true })
      const p = join(HERE, '.incumbent/model.ts')
      writeFileSync(p, headSrc.replace("from './view'", "from '../view'"))
      incumbent = await loadModel(p)
    } else {
      incumbent = baseline
    }
  } catch (e) {
    console.error(`CRASH: model failed to load — ${(e as Error).message}`)
    process.exit(3)
  }

  // 3. Lookahead.
  const leak = leakCheck(candidate)
  if (leak) {
    console.error(`STOP: lookahead — ${leak}`)
    process.exit(2)
  }

  // 4. Score.
  const dir = cacheDir(lock.scoringKey)
  const scoring = JSON.parse(readFileSync(join(dir, 'scoring.json'), 'utf8')) as { key: string; settings: Record<string, number> }
  const info: ScoringInfo = { id: scoring.key, pointsPerReception: scoring.settings.rec ?? 0 }
  const train = loadSplit(dir, splitFiles(dir, 'views', TRAIN_SEASONS))
  const dev = loadSplit(dir, splitFiles(dir, 'views', DEV_SEASONS))
  let rec: { train: GradeRecord[]; dev: GradeRecord[] }
  try {
    rec = { train: predict(train, candidate, info), dev: predict(dev, candidate, info) }
  } catch (e) {
    console.error(`CRASH: model threw — ${(e as Error).stack}`)
    process.exit(3)
  }
  const incRec = { train: predict(train, incumbent, info), dev: predict(dev, incumbent, info) }
  const baseRec = { dev: predict(dev, baseline, info), train: predict(train, baseline, info) }
  const c = { train: metrics(rec.train), dev: metrics(rec.dev) }
  const inc = { train: metrics(incRec.train), dev: metrics(incRec.dev) }
  const base = { train: metrics(baseRec.train), dev: metrics(baseRec.dev) }
  const same = rec.dev.every((r, i) => r.pred === incRec.dev[i]!.pred) && rec.train.every((r, i) => r.pred === incRec.train[i]!.pred)
  const winRate = bootstrapWinRate(rec.dev, incRec.dev)
  const v = same ? { keep: false, reasons: ['predictions identical to the incumbent'] } : verdict(c, inc, winRate)

  // 5. Report.
  const commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: HERE, encoding: 'utf8' }).trim()
  const devGain = (inc.dev.mae - c.dev.mae) / inc.dev.mae
  console.log(summary('candidate', c.dev))
  console.log(summary('incumbent', inc.dev))
  console.log(summary('baseline', base.dev))
  console.log(`train      candidate ${f(c.train.mae)}  incumbent ${f(inc.train.mae)}  baseline ${f(base.train.mae)}`)
  console.log(`dev change vs incumbent ${(devGain * 100).toFixed(2)}%  bootstrap win rate ${(winRate * 100).toFixed(1)}%  vs baseline ${(((base.dev.mae - c.dev.mae) / base.dev.mae) * 100).toFixed(2)}%`)
  console.log(`VERDICT: ${v.keep ? 'KEEP' : 'DISCARD'}${v.reasons.length ? ` (${v.reasons.join('; ')})` : ''}`)
  console.log(`graded in ${((Date.now() - t0) / 1000).toFixed(1)}s`)

  const runID = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '')
  mkdirSync(join(HERE, 'runs'), { recursive: true })
  writeFileSync(join(HERE, 'runs', `${runID}.json`), JSON.stringify({ runID, commit, note, verdict: v, winRate, candidate: c, incumbent: inc, baseline: base }, null, 2))
  const tsv = join(HERE, 'results.tsv')
  if (!existsSync(tsv)) appendFileSync(tsv, 'run\tcommit\tverdict\tdev_mae\tdev_change_pct\twin_rate\ttrain_mae\tdev_coverage\tdev_spearman\tdev_after_big_mae\tnote\n')
  appendFileSync(tsv, [runID, commit, v.keep ? 'keep' : 'discard', f(c.dev.mae), (devGain * 100).toFixed(2), winRate.toFixed(3), f(c.train.mae),
    c.dev.coverage.toFixed(4), f(c.dev.spearman), f(c.dev.afterBigGame.mae, 3), note].join('\t') + '\n')
}

