// Spreadsheet engine: cell addressing, a formula parser/evaluator and number formatting. No dependencies.

export const colName = (i) => { let s = ''; i += 1; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
export const colIndex = (s) => { let n = 0; for (const ch of s.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };
export const addr = (c, r) => colName(c) + (r + 1);
export function parseAddr(a) {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d{1,7})$/.exec(a);
  return m ? { c: colIndex(m[1]), r: +m[2] - 1 } : null;
}

export class FormulaError { constructor(code) { this.code = code; } toString() { return this.code; } }
const err = (c) => new FormulaError(c);
export const isErr = (v) => v instanceof FormulaError;

// ---------- tokenizer ----------
function tokenize(src) {
  const out = []; let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === '"') { // string, "" is an escaped quote
      let s = ''; i++;
      while (i < src.length) { if (src[i] === '"') { if (src[i + 1] === '"') { s += '"'; i += 2; continue; } break; } s += src[i++]; }
      if (src[i] !== '"') throw err('#ERROR!');
      i++; out.push({ t: 'str', v: s }); continue;
    }
    if (/[0-9.]/.test(ch)) {
      const m = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i));
      if (!m) throw err('#ERROR!');
      out.push({ t: 'num', v: parseFloat(m[0]) }); i += m[0].length;
      if (src[i] === '%') { out[out.length - 1].v /= 100; i++; }
      continue;
    }
    if (ch === "'") { // 'Sheet name'!A1
      const j = src.indexOf("'", i + 1);
      if (j < 0 || src[j + 1] !== '!') throw err('#ERROR!');
      const sheet = src.slice(i + 1, j); i = j + 2;
      const m = /^\$?[A-Za-z]{1,3}\$?\d+/.exec(src.slice(i));
      if (!m) throw err('#REF!');
      out.push({ t: 'ref', sheet, v: m[0] }); i += m[0].length; continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      const m = /^[A-Za-z_$][A-Za-z0-9_.$]*/.exec(src.slice(i));
      let w = m[0]; i += w.length;
      if (src[i] === '!') { // Sheet1!A1
        const m2 = /^\$?[A-Za-z]{1,3}\$?\d+/.exec(src.slice(i + 1));
        if (!m2) throw err('#REF!');
        out.push({ t: 'ref', sheet: w, v: m2[0] }); i += 1 + m2[0].length; continue;
      }
      if (src[i] === '(') { out.push({ t: 'fn', v: w.toUpperCase() }); continue; }
      if (/^\$?[A-Za-z]{1,3}\$?\d+$/.test(w)) { out.push({ t: 'ref', v: w }); continue; }
      const up = w.toUpperCase();
      if (up === 'TRUE' || up === 'FALSE') { out.push({ t: 'bool', v: up === 'TRUE' }); continue; }
      throw err('#NAME?');
    }
    const two = src.slice(i, i + 2);
    if (['<=', '>=', '<>'].includes(two)) { out.push({ t: 'op', v: two }); i += 2; continue; }
    if ('+-*/^&=<>(),:%'.includes(ch)) { out.push({ t: 'op', v: ch }); i++; continue; }
    throw err('#ERROR!');
  }
  return out;
}

// ---------- parser (precedence climbing) -> AST ----------
const PREC = { '=': 1, '<>': 1, '<': 1, '>': 1, '<=': 1, '>=': 1, '&': 2, '+': 3, '-': 3, '*': 4, '/': 4, '^': 5 };

function parse(tokens) {
  let p = 0;
  const peek = () => tokens[p];
  const eat = () => tokens[p++];
  const isOp = (v) => peek() && peek().t === 'op' && peek().v === v;

  function primary() {
    const t = eat();
    if (!t) throw err('#ERROR!');
    if (t.t === 'num') return { k: 'num', v: t.v };
    if (t.t === 'str') return { k: 'str', v: t.v };
    if (t.t === 'bool') return { k: 'bool', v: t.v };
    if (t.t === 'ref') {
      if (isOp(':')) { // range
        eat();
        const t2 = eat();
        if (!t2 || t2.t !== 'ref') throw err('#ERROR!');
        return { k: 'range', a: t.v, b: t2.v, sheet: t.sheet };
      }
      return { k: 'ref', a: t.v, sheet: t.sheet };
    }
    if (t.t === 'fn') {
      eat(); // (
      const args = [];
      if (!isOp(')')) {
        for (;;) { args.push(expr(0)); if (isOp(',')) { eat(); continue; } break; }
      }
      if (!isOp(')')) throw err('#ERROR!');
      eat();
      return { k: 'fn', name: t.v, args };
    }
    if (t.t === 'op' && t.v === '(') { const e = expr(0); if (!isOp(')')) throw err('#ERROR!'); eat(); return e; }
    if (t.t === 'op' && (t.v === '-' || t.v === '+')) { const e = expr(5); return t.v === '-' ? { k: 'neg', e } : e; }
    throw err('#ERROR!');
  }
  function expr(minPrec) {
    let left = primary();
    while (isOp('%')) { eat(); left = { k: 'bin', op: '/', l: left, r: { k: 'num', v: 100 } }; }
    for (;;) {
      const t = peek();
      if (!t || t.t !== 'op' || !(t.v in PREC) || PREC[t.v] < minPrec || PREC[t.v] === 0) break;
      const prec = PREC[t.v];
      eat();
      const right = expr(t.v === '^' ? prec : prec + 1);
      left = { k: 'bin', op: t.v, l: left, r: right };
    }
    return left;
  }
  const ast = expr(0);
  if (p < tokens.length) throw err('#ERROR!');
  return ast;
}

// ---------- values ----------
const toNum = (v) => {
  if (isErr(v)) return v;
  if (v == null || v === '') return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const n = Number(String(v).trim());
  return Number.isFinite(n) ? n : err('#VALUE!');
};
const toStr = (v) => (v == null ? '' : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : String(v));
const toBool = (v) => (isErr(v) ? v : typeof v === 'string' ? v.toUpperCase() === 'TRUE' : !!toNum(v));

function compare(a, b) {
  const an = typeof a === 'number' || a == null || a === '', bn = typeof b === 'number' || b == null || b === '';
  if (an && bn) return (a || 0) - (b || 0);
  if (typeof a === 'string' && typeof b === 'string') return a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0;
  return typeof a === 'string' ? 1 : -1; // text sorts after numbers
}

// Flatten arguments (ranges become arrays) for aggregate functions
function* flat(args, ev) {
  for (const a of args) {
    if (a.k === 'range') for (const v of ev.range(a)) yield { v, fromRange: true };
    else yield { v: ev.value(a), fromRange: false };
  }
}
function nums(args, ev) {
  const out = [];
  for (const { v, fromRange } of flat(args, ev)) {
    if (isErr(v)) return v;
    if (typeof v === 'number') out.push(v);
    else if (!fromRange && typeof v === 'boolean') out.push(v ? 1 : 0);
    else if (!fromRange && typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) out.push(Number(v));
    else if (!fromRange && typeof v === 'string' && v !== '') return err('#VALUE!');
  }
  return out;
}

function criteriaFn(c) {
  if (typeof c === 'number') return (v) => typeof v === 'number' && v === c;
  const s = String(c);
  const m = /^(<=|>=|<>|<|>|=)?(.*)$/.exec(s);
  const op = m[1] || '=', rhs = m[2];
  const rn = rhs.trim() !== '' && Number.isFinite(Number(rhs)) ? Number(rhs) : null;
  return (v) => {
    if (rn !== null) {
      if (typeof v !== 'number') { const nv = typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN; if (!Number.isFinite(nv)) return op === '<>'; v = nv; }
      return op === '=' ? v === rn : op === '<>' ? v !== rn : op === '<' ? v < rn : op === '>' ? v > rn : op === '<=' ? v <= rn : v >= rn;
    }
    const a = String(v == null ? '' : v).toLowerCase(), b = rhs.toLowerCase();
    if (op === '=' || op === '<>') {
      const re = new RegExp('^' + b.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
      return op === '=' ? re.test(a) : !re.test(a);
    }
    return op === '<' ? a < b : op === '>' ? a > b : op === '<=' ? a <= b : a >= b;
  };
}

const roundTo = (n, d) => { const f = 10 ** d; return Math.round((n + Math.sign(n) * Number.EPSILON * Math.abs(n)) * f) / f; };

// ---------- functions ----------
// Each gets (args as AST, ev) so IF/IFERROR can evaluate lazily.
const FN = {
  SUM: (a, ev) => { const n = nums(a, ev); return isErr(n) ? n : n.reduce((x, y) => x + y, 0); },
  AVERAGE: (a, ev) => { const n = nums(a, ev); return isErr(n) ? n : n.length ? n.reduce((x, y) => x + y, 0) / n.length : err('#DIV/0!'); },
  MIN: (a, ev) => { const n = nums(a, ev); return isErr(n) ? n : n.length ? Math.min(...n) : 0; },
  MAX: (a, ev) => { const n = nums(a, ev); return isErr(n) ? n : n.length ? Math.max(...n) : 0; },
  COUNT: (a, ev) => { let c = 0; for (const { v } of flat(a, ev)) if (typeof v === 'number') c++; return c; },
  COUNTA: (a, ev) => { let c = 0; for (const { v } of flat(a, ev)) if (v !== '' && v != null) c++; return c; },
  PRODUCT: (a, ev) => { const n = nums(a, ev); return isErr(n) ? n : n.reduce((x, y) => x * y, 1); },
  MEDIAN: (a, ev) => { const n = nums(a, ev); if (isErr(n)) return n; if (!n.length) return err('#NUM!'); n.sort((x, y) => x - y); const m = n.length >> 1; return n.length % 2 ? n[m] : (n[m - 1] + n[m]) / 2; },
  ABS: (a, ev) => { const n = toNum(ev.value(a[0])); return isErr(n) ? n : Math.abs(n); },
  SQRT: (a, ev) => { const n = toNum(ev.value(a[0])); return isErr(n) ? n : n < 0 ? err('#NUM!') : Math.sqrt(n); },
  POWER: (a, ev) => { const x = toNum(ev.value(a[0])), y = toNum(ev.value(a[1])); return isErr(x) ? x : isErr(y) ? y : x ** y; },
  MOD: (a, ev) => { const x = toNum(ev.value(a[0])), y = toNum(ev.value(a[1])); return isErr(x) ? x : isErr(y) ? y : y === 0 ? err('#DIV/0!') : x - y * Math.floor(x / y); },
  INT: (a, ev) => { const n = toNum(ev.value(a[0])); return isErr(n) ? n : Math.floor(n); },
  ROUND: (a, ev) => { const n = toNum(ev.value(a[0])); const d = a[1] ? toNum(ev.value(a[1])) : 0; return isErr(n) ? n : isErr(d) ? d : roundTo(n, d); },
  ROUNDUP: (a, ev) => { const n = toNum(ev.value(a[0])); const d = a[1] ? toNum(ev.value(a[1])) : 0; if (isErr(n)) return n; const f = 10 ** d; return Math.sign(n) * Math.ceil(Math.abs(n) * f - 1e-9) / f; },
  ROUNDDOWN: (a, ev) => { const n = toNum(ev.value(a[0])); const d = a[1] ? toNum(ev.value(a[1])) : 0; if (isErr(n)) return n; const f = 10 ** d; return Math.sign(n) * Math.floor(Math.abs(n) * f + 1e-9) / f; },
  PI: () => Math.PI,
  RAND: () => Math.random(),
  IF: (a, ev) => { const c = toBool(ev.value(a[0])); if (isErr(c)) return c; return c ? (a[1] ? ev.value(a[1]) : true) : (a[2] ? ev.value(a[2]) : false); },
  IFERROR: (a, ev) => { const v = ev.value(a[0]); return isErr(v) ? ev.value(a[1]) : v; },
  AND: (a, ev) => { let r = true; for (const { v } of flat(a, ev)) { const b = toBool(v); if (isErr(b)) return b; r = r && b; } return r; },
  OR: (a, ev) => { let r = false; for (const { v } of flat(a, ev)) { const b = toBool(v); if (isErr(b)) return b; r = r || b; } return r; },
  NOT: (a, ev) => { const b = toBool(ev.value(a[0])); return isErr(b) ? b : !b; },
  CONCAT: (a, ev) => { let s = ''; for (const { v } of flat(a, ev)) { if (isErr(v)) return v; s += toStr(v); } return s; },
  CONCATENATE: (a, ev) => FN.CONCAT(a, ev),
  LEN: (a, ev) => toStr(ev.value(a[0])).length,
  UPPER: (a, ev) => toStr(ev.value(a[0])).toUpperCase(),
  LOWER: (a, ev) => toStr(ev.value(a[0])).toLowerCase(),
  TRIM: (a, ev) => toStr(ev.value(a[0])).trim().replace(/\s+/g, ' '),
  LEFT: (a, ev) => toStr(ev.value(a[0])).slice(0, a[1] ? toNum(ev.value(a[1])) : 1),
  RIGHT: (a, ev) => { const s = toStr(ev.value(a[0])); const n = a[1] ? toNum(ev.value(a[1])) : 1; return n === 0 ? '' : s.slice(-n); },
  MID: (a, ev) => { const s = toStr(ev.value(a[0])); const st = toNum(ev.value(a[1])), n = toNum(ev.value(a[2])); return s.substr(st - 1, n); },
  TEXT: (a, ev) => { const v = ev.value(a[0]); const f = toStr(ev.value(a[1])); const n = toNum(v); return isErr(n) ? toStr(v) : formatNumber(n, f.includes('%') ? 'percent' : /£|\$|€/.test(f) ? 'currency' : /\.0+/.test(f) ? 'number' : 'general', (f.split('.')[1] || '').replace(/[^0]/g, '').length); },
  VALUE: (a, ev) => toNum(ev.value(a[0])),
  TODAY: () => { const d = new Date(); return Math.floor((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000) + 25569); },
  NOW: () => Date.now() / 86400000 + 25569,
  SUMIF: (a, ev) => { const rng = ev.range(a[0]); const f = criteriaFn(ev.value(a[1])); const sr = a[2] ? ev.range(a[2]) : rng; let s = 0; rng.forEach((v, i) => { if (f(v) && typeof sr[i] === 'number') s += sr[i]; }); return s; },
  COUNTIF: (a, ev) => { const rng = ev.range(a[0]); const f = criteriaFn(ev.value(a[1])); return rng.filter((v) => f(v)).length; },
  AVERAGEIF: (a, ev) => { const rng = ev.range(a[0]); const f = criteriaFn(ev.value(a[1])); const sr = a[2] ? ev.range(a[2]) : rng; const m = []; rng.forEach((v, i) => { if (f(v) && typeof sr[i] === 'number') m.push(sr[i]); }); return m.length ? m.reduce((x, y) => x + y, 0) / m.length : err('#DIV/0!'); },
  VLOOKUP: (a, ev) => {
    const key = ev.value(a[0]); const tbl = ev.rangeBox(a[1]); const col = toNum(ev.value(a[2])); const exact = a[3] ? !toBool(ev.value(a[3])) : false;
    if (isErr(col) || col < 1 || col > tbl.w) return err('#REF!');
    for (let r = 0; r < tbl.h; r++) {
      const k = tbl.cells[r * tbl.w];
      if (exact ? (typeof key === 'string' && typeof k === 'string' ? key.toLowerCase() === k.toLowerCase() : key === k) : false) return tbl.cells[r * tbl.w + col - 1];
    }
    if (!exact) { // approximate match: last row whose key <= lookup
      let best = -1;
      for (let r = 0; r < tbl.h; r++) { const k = tbl.cells[r * tbl.w]; if (k !== '' && k != null && compare(k, key) <= 0) best = r; }
      if (best >= 0) return tbl.cells[best * tbl.w + col - 1];
    }
    return err('#N/A');
  },
  INDEX: (a, ev) => { const tbl = ev.rangeBox(a[0]); const r = toNum(ev.value(a[1])); const c = a[2] ? toNum(ev.value(a[2])) : 1; if (isErr(r) || isErr(c) || r < 1 || c < 1 || r > tbl.h || c > tbl.w) return err('#REF!'); return tbl.cells[(r - 1) * tbl.w + c - 1]; },
  MATCH: (a, ev) => { const key = ev.value(a[0]); const rng = ev.range(a[1]); const i = rng.findIndex((v) => (typeof v === 'string' && typeof key === 'string' ? v.toLowerCase() === key.toLowerCase() : v === key)); return i < 0 ? err('#N/A') : i + 1; },
  ISNUMBER: (a, ev) => typeof ev.value(a[0]) === 'number',
  ISBLANK: (a, ev) => { const v = ev.value(a[0]); return v === '' || v == null; },
  ISERROR: (a, ev) => isErr(ev.value(a[0])),
  ROW: (a) => (a[0] && a[0].k === 'ref' ? parseAddr(a[0].a).r + 1 : 0),
  COLUMN: (a) => (a[0] && a[0].k === 'ref' ? parseAddr(a[0].a).c + 1 : 0)
};
export const FUNCTION_NAMES = Object.keys(FN).sort();

// ---------- evaluator ----------
const cache = new Map(); // formula text -> AST | FormulaError
function compile(text) {
  if (cache.has(text)) return cache.get(text);
  let r;
  try { r = parse(tokenize(text)); } catch (e) { r = e instanceof FormulaError ? e : err('#ERROR!'); }
  if (cache.size > 5000) cache.clear();
  cache.set(text, r);
  return r;
}

/**
 * Sheet model used by the evaluator:
 *   book.sheets[i] = { name, cells: { 'A1': { v: raw, ... } } }
 * Raw value is a number, string, boolean, or a string starting with "=" for formulas.
 */
export class Calculator {
  constructor(book) { this.book = book; this.memo = new Map(); this.stack = new Set(); }

  invalidate() { this.memo.clear(); }

  sheetByName(n) { return this.book.sheets.find((s) => s.name.toLowerCase() === n.toLowerCase()); }

  // Value of a cell (after evaluation): number | string | boolean | FormulaError | ''
  get(sheet, c, r) {
    const key = sheet.name + '!' + addr(c, r);
    if (this.memo.has(key)) return this.memo.get(key);
    const cell = sheet.cells[addr(c, r)];
    let raw = cell ? cell.v : '';
    let val;
    if (typeof raw === 'string' && raw.length > 1 && raw[0] === '=') {
      if (this.stack.has(key)) return err('#CIRC!');
      this.stack.add(key);
      try { val = this.evalFormula(raw.slice(1), sheet); } finally { this.stack.delete(key); }
      if (val === undefined || val === null) val = '';
    } else val = raw == null ? '' : raw;
    this.memo.set(key, val);
    return val;
  }

  evalFormula(text, sheet) {
    const ast = compile(text);
    if (isErr(ast)) return ast;
    const calc = this;
    const refSheet = (n) => (n ? calc.sheetByName(n) : sheet);
    const ev = {
      value(node) {
        switch (node.k) {
          case 'num': case 'str': case 'bool': return node.v;
          case 'ref': {
            const sh = refSheet(node.sheet); if (!sh) return err('#REF!');
            const a = parseAddr(node.a); return a ? calc.get(sh, a.c, a.r) : err('#REF!');
          }
          case 'range': return err('#VALUE!');
          case 'neg': { const n = toNum(ev.value(node.e)); return isErr(n) ? n : -n; }
          case 'bin': return calc.binary(node, ev);
          case 'fn': {
            const f = FN[node.name]; if (!f) return err('#NAME?');
            try { return f(node.args, ev); } catch (e) { return e instanceof FormulaError ? e : err('#ERROR!'); }
          }
          default: return err('#ERROR!');
        }
      },
      range(node) {
        if (node.k !== 'range' && node.k !== 'ref') return [ev.value(node)];
        return ev.rangeBox(node).cells;
      },
      rangeBox(node) {
        if (node.k === 'ref') { const v = ev.value(node); return { w: 1, h: 1, cells: [v] }; }
        if (node.k !== 'range') throw err('#VALUE!');
        const sh = refSheet(node.sheet); if (!sh) throw err('#REF!');
        const a = parseAddr(node.a), b = parseAddr(node.b);
        if (!a || !b) throw err('#REF!');
        const c1 = Math.min(a.c, b.c), c2 = Math.max(a.c, b.c), r1 = Math.min(a.r, b.r), r2 = Math.max(a.r, b.r);
        if ((c2 - c1 + 1) * (r2 - r1 + 1) > 200000) throw err('#REF!');
        const cells = [];
        for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) cells.push(calc.get(sh, c, r));
        return { w: c2 - c1 + 1, h: r2 - r1 + 1, cells };
      }
    };
    return ev.value(ast);
  }

  binary(node, ev) {
    const l = ev.value(node.l), r = ev.value(node.r);
    if (isErr(l)) return l;
    if (isErr(r)) return r;
    switch (node.op) {
      case '&': return toStr(l) + toStr(r);
      case '=': return compare(l, r) === 0 && (typeof l === typeof r || l === '' || r === '' || typeof l === 'number' || typeof r === 'number');
      case '<>': return !(compare(l, r) === 0 && (typeof l === typeof r || l === '' || r === ''));
      case '<': return compare(l, r) < 0;
      case '>': return compare(l, r) > 0;
      case '<=': return compare(l, r) <= 0;
      case '>=': return compare(l, r) >= 0;
      default: {
        const a = toNum(l), b = toNum(r);
        if (isErr(a)) return a;
        if (isErr(b)) return b;
        if (node.op === '+') return a + b;
        if (node.op === '-') return a - b;
        if (node.op === '*') return a * b;
        if (node.op === '/') return b === 0 ? err('#DIV/0!') : a / b;
        const p = a ** b; return Number.isFinite(p) ? p : err('#NUM!');
      }
    }
  }
}

// ---------- display formatting ----------
export function formatNumber(n, fmt = 'general', dp = 2) {
  if (!Number.isFinite(n)) return String(n);
  switch (fmt) {
    case 'number': return n.toLocaleString('en-GB', { minimumFractionDigits: dp, maximumFractionDigits: dp });
    case 'currency': return (n < 0 ? '-' : '') + '£' + Math.abs(n).toLocaleString('en-GB', { minimumFractionDigits: dp, maximumFractionDigits: dp });
    case 'percent': return (n * 100).toLocaleString('en-GB', { minimumFractionDigits: Math.min(dp, 2), maximumFractionDigits: Math.min(dp, 2) }) + '%';
    case 'date': return serialToDate(n).toLocaleDateString('en-GB', { timeZone: 'UTC' });
    default: {
      if (Number.isInteger(n)) return n.toLocaleString('en-GB', { useGrouping: false, maximumFractionDigits: 0 });
      let s = String(+n.toPrecision(12));
      if (/e/i.test(s)) s = n.toExponential(6);
      return s;
    }
  }
}
export const serialToDate = (n) => new Date(Math.round((n - 25569) * 86400000));
export const dateToSerial = (d) => Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000) + 25569;

export function displayValue(v, cell) {
  if (isErr(v)) return v.code;
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') return formatNumber(v, (cell && cell.fmt) || 'general', cell && cell.dp != null ? cell.dp : 2);
  return v == null ? '' : String(v);
}

// What the user typed -> stored value (numbers become numbers, '=' stays text)
export function parseInput(text) {
  if (text === '') return '';
  if (text[0] === '=' && text.length > 1) return text;
  const t = text.trim();
  if (/^[-+]?0\d/.test(t)) return text; // 007 and phone numbers stay as typed
  if (/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t)) return parseFloat(t);
  if (/^[-+]?£?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) return parseFloat(t.replace(/[£,]/g, ''));
  if (/^£[-+]?\d+(\.\d+)?$/.test(t)) return parseFloat(t.slice(1));
  if (/^[-+]?\d+(\.\d+)?%$/.test(t)) return parseFloat(t) / 100;
  if (/^(true|false)$/i.test(t)) return t.toUpperCase() === 'TRUE';
  return text;
}

// Rewrite a formula as if copied from (dc, dr) cells away (relative refs shift, $ refs stay).
export function shiftFormula(f, dc, dr) {
  if (typeof f !== 'string' || f[0] !== '=') return f;
  return f.replace(/("[^"]*")|(?<![A-Za-z0-9_.$])('[^']+'!|[A-Za-z_][A-Za-z0-9_.]*!)?(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})(?![A-Za-z0-9_(])/g, (m, str, sh, ca, col, ra, row) => {
    if (str) return str;
    const c = ca ? colIndex(col) : colIndex(col) + dc;
    const r = ra ? +row - 1 : +row - 1 + dr;
    if (c < 0 || r < 0) return '#REF!';
    return (sh || '') + (ca || '') + colName(c) + (ra || '') + (r + 1);
  });
}

// Fix a formula after rows/columns are inserted (delta > 0) or deleted (delta < 0) in `target` sheet.
const REF_RE = /("[^"]*")|(?<![A-Za-z0-9_.$])((?:'[^']+'|[A-Za-z_][A-Za-z0-9_.]*)!)?(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})(?::(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7}))?(?![A-Za-z0-9_(])/g;
export function adjustRefs(f, target, own, axis, index, delta) {
  if (typeof f !== 'string' || f[0] !== '=') return f;
  const n = -delta;
  const move = (i, isEnd) => {
    if (delta > 0) return i >= index ? i + delta : i;
    if (i < index) return i;
    if (i >= index + n) return i - n;
    return isEnd ? index - 1 : index; // inside the deleted block
  };
  return f.replace(REF_RE, (m, str, sh, ca1, col1, ra1, row1, ca2, col2, ra2, row2) => {
    if (str) return str;
    const name = sh ? sh.slice(0, -1).replace(/^'|'$/g, '') : own;
    if (name.toLowerCase() !== target.toLowerCase()) return m;
    const a = { c: colIndex(col1), r: +row1 - 1 };
    const b = col2 ? { c: colIndex(col2), r: +row2 - 1 } : null;
    const key = axis === 'row' ? 'r' : 'c';
    if (!b) {
      const i = a[key];
      if (delta < 0 && i >= index && i < index + n) return '#REF!';
      a[key] = move(i, false);
    } else {
      const lo = Math.min(a[key], b[key]), hi = Math.max(a[key], b[key]);
      const nl = move(lo, false), nh = move(hi, true);
      if (nh < nl) return '#REF!';
      if (a[key] <= b[key]) { a[key] = nl; b[key] = nh; } else { a[key] = nh; b[key] = nl; }
    }
    const one = (x, ca, ra) => (ca || '') + colName(x.c) + (ra || '') + (x.r + 1);
    return (sh || '') + one(a, ca1, ra1) + (b ? ':' + one(b, ca2, ra2) : '');
  });
}
