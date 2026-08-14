// Structure lint: file length, function length, functions per file.
//
// WHY NOT ESLINT. Most of what ESLint would catch here, tsc already does -
// unused locals and imports are compile errors in this project (noUnusedLocals),
// and undefined names are type errors. What it would add over that is mainly
// max-lines / max-lines-per-function, which is exactly this file, minus three
// packages of install and a config to maintain. If you later want the rest of
// ESLint's rules, replace this - the CI step is the same shape either way.
//
// EXEMPTIONS ARE THE POINT. The limits below are targets, not law: cohesive
// linear code reads better whole than chopped into helpers that pass state
// around. A file opts out by containing
//
//     lint-exempt:size <one line saying why>
//
// which is a WARNING, not silence - it prints, so exemptions stay visible and
// have to keep justifying themselves. What this catches is the thing nobody
// decides: a file drifting past the limit because nobody was watching.
//
//   npm run lint
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

// File length is the rule that gets ENFORCED, because a file crossing 200 lines
// is almost always two jobs that drifted together, and the fix is a real one.
const MAX_FILE_LINES = 200;

// Function length only WARNS, and the hard limit is far higher. Calibrated by
// running it: at 30 lines this flagged 31 functions, nearly all of them cohesive
// constructors - createWorld, createGhost, createSpray, bakeTerrainTexture - that
// nobody intends to split and that read worse chopped into helpers passing state
// around. A linter that fails on 31 things nobody will fix is one that gets
// disabled in a week, and then it catches nothing at all.
//
// So 30 is advice you see, and 250 is the line where a function has stopped
// being long and started being unreviewable.
const WARN_FN_LINES = 30;
const MAX_FN_LINES = 250;
const MAX_FNS_PER_FILE = 12; // top-level only; the "5" of the 42 norm is for C

// dev/ ships to nobody - it is tooling, and holding a metrics dashboard to the
// same shape as the game buys nothing.
const SKIP_DIRS = new Set(['dev']);

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (!SKIP_DIRS.has(name)) walk(p, out);
    } else if (name.endsWith('.ts')) {
      out.push(p);
    }
  }
  return out;
}

// Brace-depth scan from a declaration line to its closing brace. Deliberately
// naive: it does not parse, so a brace inside a string or a regex could fool it.
// That is acceptable for a length heuristic - the cost of being wrong is one
// spurious warning, and adding a parser would defeat the point of no deps.
function functionLength(lines, start) {
  let depth = 0;
  for (let i = start; i < lines.length; i++) {
    for (const ch of lines[i]) {
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
    }
    if (depth <= 0 && i > start) return i - start + 1;
    if (depth <= 0 && lines[i].includes('{')) return i - start + 1;
  }
  return lines.length - start;
}

const FN_DECL = /^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_]\w*)/;

const problems = [];
const warnings = [];
const exempt = [];

for (const file of walk('src').sort()) {
  const text = readFileSync(file, 'utf8');
  const lines = text.split('\n');
  const rel = file.replace(/\\/g, '/');

  const m = text.match(/lint-exempt:size\s*(.*)/);
  if (m) {
    exempt.push(`${rel} (${lines.length} lines) - ${m[1].trim() || 'no reason given'}`);
  } else if (lines.length > MAX_FILE_LINES) {
    problems.push(`${rel}: ${lines.length} lines (limit ${MAX_FILE_LINES})`);
  }

  let fnCount = 0;
  for (let i = 0; i < lines.length; i++) {
    const d = lines[i].match(FN_DECL);
    if (!d) continue;
    fnCount++;
    const len = functionLength(lines, i);
    // Scan a small window above, not just the previous line: a waiver worth
    // having is a sentence or two of reasoning, not a bare marker.
    const waived = lines.slice(Math.max(0, i - 6), i).some((l) => l.includes('lint-exempt:fn'));
    if (len > MAX_FN_LINES && !waived) {
      problems.push(`${rel}:${i + 1}: ${d[1]}() is ${len} lines (hard limit ${MAX_FN_LINES})`);
    } else if (len > WARN_FN_LINES && !waived) {
      warnings.push(`${rel}:${i + 1}: ${d[1]}() is ${len} lines`);
    }
  }
  if (fnCount > MAX_FNS_PER_FILE) {
    problems.push(`${rel}: ${fnCount} top-level functions (limit ${MAX_FNS_PER_FILE})`);
  }
}

if (exempt.length) {
  console.log(`\n${exempt.length} file(s) exempt from the size limit, by choice:\n`);
  for (const e of exempt) console.log(`  ~ ${e}`);
}

if (warnings.length) {
  console.log(`\n${warnings.length} function(s) over ${WARN_FN_LINES} lines (advice, not a failure):\n`);
  for (const w of warnings.slice(0, 8)) console.log(`  - ${w}`);
  if (warnings.length > 8) console.log(`  ... and ${warnings.length - 8} more`);
}

if (problems.length) {
  console.error(`\n${problems.length} structure problem(s):\n`);
  for (const p of problems) console.error(`  x ${p}`);
  console.error('');
  process.exit(1);
}

console.log(`\nstructure OK (${MAX_FILE_LINES}-line files, ${MAX_FN_LINES}-line functions)\n`);
