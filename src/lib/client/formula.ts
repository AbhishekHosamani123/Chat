/**
 * Spreadsheet formula calculator for previews (downloaded .xlsx keeps real formulas
 * and Excel/Google Sheets recalculate them). Supports cell & range references (including
 * Sheet!A1 and 'My sheet'!A1), + - * / ^ &, comparisons, and common Excel functions:
 * SUM, AVERAGE, MIN, MAX, MEDIAN, COUNT, COUNTA, COUNTBLANK, SUMIF, SUMIFS, COUNTIF, COUNTIFS,
 * AVERAGEIF, SUMPRODUCT, PRODUCT, ROUND, ABS, INT, MOD, SQRT, POWER, IF, IFS, IFERROR, IFNA,
 * AND, OR, NOT, ISBLANK, ISNUMBER, ISERROR, VLOOKUP, INDEX, MATCH, LEN, TRIM, UPPER, LOWER,
 * PROPER, LEFT, RIGHT, MID, CONCAT, CONCATENATE, SUBSTITUTE, FIND, SEARCH, VALUE, TEXT,
 * TODAY, NOW, DATE, YEAR, MONTH, DAY.
 * Anything else shows as an error value, never throws.
 */

export type Value = string | number | boolean | null;
export type ErrorValue = { error: string };
type GridRange = { __grid: (Value | ErrorValue)[][] };
type V = Value | ErrorValue | GridRange | V[];

const isErr = (v: unknown): v is ErrorValue => !!v && typeof v === "object" && !Array.isArray(v) && "error" in v;
const isGrid = (v: unknown): v is GridRange => !!v && typeof v === "object" && !Array.isArray(v) && "__grid" in v;

export function colIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}
export function colLetter(i: number): string {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

type Tok = { t: "num" | "str" | "ref" | "fn" | "op" | "(" | ")" | "," | ":"; v: string };

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    const rest = src.slice(i);
    let m: RegExpMatchArray | null;
    if ((m = rest.match(/^\d+(\.\d+)?([eE][+-]?\d+)?%?/))) {
      out.push({ t: "num", v: m[0] });
    } else if (ch === '"') {
      let j = i + 1;
      let s = "";
      while (j < src.length) {
        if (src[j] === '"' && src[j + 1] === '"') {
          s += '"';
          j += 2;
        } else if (src[j] === '"') break;
        else s += src[j++];
      }
      out.push({ t: "str", v: s });
      i = j + 1;
      continue;
    } else if ((m = rest.match(/^(?:'((?:[^']|'')+)'|([A-Za-z_][\w .]*?))!\$?[A-Za-z]{1,3}\$?\d+/))) {
      out.push({ t: "ref", v: m[0] });
    } else if ((m = rest.match(/^\$?[A-Za-z]{1,3}\$?\d+(?![\w(])/))) {
      out.push({ t: "ref", v: m[0] });
    } else if ((m = rest.match(/^[A-Za-z][A-Za-z0-9.]*(?=\s*\()/))) {
      out.push({ t: "fn", v: m[0].toUpperCase() });
    } else if ((m = rest.match(/^(TRUE|FALSE)\b/i))) {
      out.push({ t: "str", v: `\u0000${m[0].toUpperCase()}` });
    } else if ((m = rest.match(/^(<=|>=|<>|[-+*/^&=<>])/))) {
      out.push({ t: "op", v: m[0] });
    } else if ("(),:".includes(ch)) {
      out.push({ t: ch as Tok["t"], v: ch });
      i++;
      continue;
    } else throw new Error("bad token");
    i += m[0].length;
  }
  return out;
}

type Ref = { sheet: string | null; r: number; c: number };
function parseRef(s: string): Ref {
  const m = s.match(/^(?:'((?:[^']|'')+)'|([^!]+))?!?\$?([A-Za-z]{1,3})\$?(\d+)$/)!;
  const sheet = m[1]?.replace(/''/g, "'") ?? m[2] ?? null;
  return { sheet: s.includes("!") ? sheet : null, r: Number(m[4]) - 1, c: colIndex(m[3]) };
}

export type Workbook = { name: string; cells: Value[][] }[];

function matchCriteria(cellVal: Value | ErrorValue, criteria: V): boolean {
  if (isErr(cellVal)) return false;
  const critStr = String(Array.isArray(criteria) || isGrid(criteria) ? "" : (criteria ?? ""));
  const m = critStr.match(/^(<=|>=|<>|<|>|=)(.*)$/);
  if (m) {
    const op = m[1];
    const rhsRaw = m[2];
    const rNum = Number(rhsRaw);
    const lNum = typeof cellVal === "number" ? cellVal : cellVal !== null && cellVal !== "" && Number.isFinite(Number(cellVal)) ? Number(cellVal) : NaN;
    if (rhsRaw !== "" && Number.isFinite(rNum) && Number.isFinite(lNum)) {
      if (op === "=") return lNum === rNum;
      if (op === "<>") return lNum !== rNum;
      if (op === "<") return lNum < rNum;
      if (op === "<=") return lNum <= rNum;
      if (op === ">") return lNum > rNum;
      return lNum >= rNum;
    }
    const ls = String(cellVal ?? "").toLowerCase();
    const rs = rhsRaw.toLowerCase();
    if (op === "=") return ls === rs;
    if (op === "<>") return ls !== rs;
    if (op === "<") return ls < rs;
    if (op === "<=") return ls <= rs;
    if (op === ">") return ls > rs;
    return ls >= rs;
  }
  if (typeof criteria === "number" && typeof cellVal === "number") return cellVal === criteria;
  if (typeof criteria === "boolean" && typeof cellVal === "boolean") return cellVal === criteria;
  if (critStr.includes("*") || critStr.includes("?")) {
    const esc = critStr.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
    return new RegExp(`^${esc}$`, "i").test(String(cellVal ?? ""));
  }
  return String(cellVal ?? "").toLowerCase() === critStr.toLowerCase();
}

/** Calculates every formula cell. Returns grids of the same shape with formulas replaced by results. */
export function evaluate(book: Workbook): (Value | ErrorValue)[][][] {
  const memo = new Map<string, Value | ErrorValue>();
  const visiting = new Set<string>();
  const byName = new Map(book.map((s, i) => [s.name.toLowerCase(), i]));

  const cell = (si: number, r: number, c: number): Value | ErrorValue => {
    const key = `${si}:${r}:${c}`;
    if (memo.has(key)) return memo.get(key)!;
    const raw = book[si]?.cells[r]?.[c] ?? null;
    if (!(typeof raw === "string" && raw.startsWith("="))) return raw;
    if (visiting.has(key)) return { error: "#CIRC!" };
    visiting.add(key);
    let v: Value | ErrorValue;
    try {
      const res = run(si, raw.slice(1));
      v = isGrid(res) ? (res.__grid[0]?.[0] ?? null) : Array.isArray(res) ? (flat(res)[0] ?? null) : res;
    } catch {
      v = { error: "#ERROR!" };
    }
    visiting.delete(key);
    memo.set(key, v);
    return v;
  };

  const flat = (v: V): (Value | ErrorValue)[] => {
    if (isGrid(v)) return v.__grid.flat();
    return Array.isArray(v) ? v.flatMap(flat) : [v];
  };
  const toGrid = (v: V): (Value | ErrorValue)[][] => {
    if (isGrid(v)) return v.__grid;
    if (Array.isArray(v)) return [flat(v)];
    return [[v]];
  };
  const num = (v: V): number | ErrorValue => {
    if (isErr(v)) return v;
    if (isGrid(v)) return num(v.__grid[0]?.[0] ?? null);
    if (Array.isArray(v)) return num(flat(v)[0] ?? null);
    if (typeof v === "number") return v;
    if (typeof v === "boolean") return v ? 1 : 0;
    if (v === null || v === "") return 0;
    const n = Number(String(v).replace(/,/g, ""));
    return Number.isFinite(n) ? n : { error: "#VALUE!" };
  };
  const scalar = (v: V | undefined): Value | ErrorValue => {
    if (v === undefined) return null;
    if (isGrid(v)) return v.__grid[0]?.[0] ?? null;
    if (Array.isArray(v)) return flat(v)[0] ?? null;
    return v;
  };

  function run(si: number, src: string): V {
    const toks = tokenize(src);
    let p = 0;
    const peek = () => toks[p];
    const eat = (t?: string) => {
      const k = toks[p++];
      if (!k || (t && k.t !== t && k.v !== t)) throw new Error("syntax");
      return k;
    };
    const sheetOf = (ref: Ref) => {
      if (ref.sheet === null) return si;
      const i = byName.get(ref.sheet.toLowerCase());
      if (i === undefined) throw new Error("sheet");
      return i;
    };

    const compare = (): V => {
      let a = concat();
      while (peek()?.t === "op" && ["=", "<>", "<", ">", "<=", ">="].includes(peek().v)) {
        const op = eat().v;
        const b = concat();
        const sa = scalar(a);
        const sb = scalar(b);
        if (isErr(sa)) return sa;
        if (isErr(sb)) return sb;
        const x = typeof sa === "number" || typeof sb === "number" ? num(sa) : String(sa ?? "");
        const y = typeof sa === "number" || typeof sb === "number" ? num(sb) : String(sb ?? "");
        if (isErr(x)) return x;
        if (isErr(y)) return y;
        a = op === "=" ? x === y : op === "<>" ? x !== y : op === "<" ? x < y : op === ">" ? x > y : op === "<=" ? x <= y : x >= y;
      }
      return a;
    };
    const concat = (): V => {
      let a = additive();
      while (peek()?.v === "&") {
        eat();
        const b = additive();
        const sa = scalar(a);
        const sb = scalar(b);
        a = isErr(sa) ? sa : isErr(sb) ? sb : `${sa ?? ""}${sb ?? ""}`;
      }
      return a;
    };
    const arith = (a: V, op: string, b: V): V => {
      const x = num(a);
      const y = num(b);
      if (isErr(x)) return x;
      if (isErr(y)) return y;
      if (op === "+") return x + y;
      if (op === "-") return x - y;
      if (op === "*") return x * y;
      if (op === "^") return x ** y;
      return y === 0 ? { error: "#DIV/0!" } : x / y;
    };
    const additive = (): V => {
      let a = term();
      while (peek()?.t === "op" && (peek().v === "+" || peek().v === "-")) {
        const op = eat().v;
        a = arith(a, op, term());
      }
      return a;
    };
    const term = (): V => {
      let a = unary();
      while (peek()?.t === "op" && (peek().v === "*" || peek().v === "/")) {
        const op = eat().v;
        a = arith(a, op, unary());
      }
      return a;
    };
    const unary = (): V => {
      if (peek()?.v === "-") {
        eat();
        return arith(0, "-", unary());
      }
      if (peek()?.v === "+") {
        eat();
        return unary();
      }
      const a = primary();
      if (peek()?.v === "^") {
        eat();
        return arith(a, "^", unary());
      }
      return a;
    };
    const primary = (): V => {
      const k = eat();
      if (k.t === "num") return k.v.endsWith("%") ? Number(k.v.slice(0, -1)) / 100 : Number(k.v);
      if (k.t === "str") return k.v.startsWith("\u0000") ? k.v === "\u0000TRUE" : k.v;
      if (k.t === "(") {
        const v = compare();
        eat(")");
        return v;
      }
      if (k.t === "ref") {
        const a = parseRef(k.v);
        const s = sheetOf(a);
        if (peek()?.t === ":") {
          eat();
          const b = parseRef(eat("ref").v);
          const grid: (Value | ErrorValue)[][] = [];
          const r1 = Math.min(a.r, b.r);
          const r2 = Math.max(a.r, b.r);
          const c1 = Math.min(a.c, b.c);
          const c2 = Math.max(a.c, b.c);
          for (let r = r1; r <= r2; r++) {
            const row: (Value | ErrorValue)[] = [];
            for (let c = c1; c <= c2; c++) row.push(cell(s, r, c));
            grid.push(row);
          }
          return { __grid: grid };
        }
        return cell(s, a.r, a.c);
      }
      if (k.t === "fn") {
        eat("(");
        const args: V[] = [];
        if (peek()?.t !== ")") {
          args.push(compare());
          while (peek()?.t === ",") {
            eat();
            args.push(compare());
          }
        }
        eat(")");
        return call(k.v, args);
      }
      throw new Error("syntax");
    };

    const call = (fn: string, args: V[]): V => {
      const all = args.flatMap(flat);
      const firstErr = all.find(isErr);
      const nums = all.filter((v): v is number => typeof v === "number");
      switch (fn) {
        case "SUM":
          return firstErr ?? nums.reduce((s, n) => s + n, 0);
        case "PRODUCT":
          return firstErr ?? (nums.length ? nums.reduce((s, n) => s * n, 1) : 0);
        case "SUMPRODUCT": {
          if (!args.length) return 0;
          const grids = args.map(flat);
          const len = grids[0].length;
          let sum = 0;
          for (let i = 0; i < len; i++) {
            let p = 1;
            for (const g of grids) {
              const nv = num(g[i] ?? 0);
              if (isErr(nv)) return nv;
              p *= nv;
            }
            sum += p;
          }
          return sum;
        }
        case "AVERAGE":
          return firstErr ?? (nums.length ? nums.reduce((s, n) => s + n, 0) / nums.length : { error: "#DIV/0!" });
        case "MEDIAN": {
          if (firstErr) return firstErr;
          if (!nums.length) return { error: "#NUM!" };
          const s = [...nums].sort((a, b) => a - b);
          const m = Math.floor(s.length / 2);
          return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
        }
        case "MIN":
          return firstErr ?? (nums.length ? Math.min(...nums) : 0);
        case "MAX":
          return firstErr ?? (nums.length ? Math.max(...nums) : 0);
        case "COUNT":
          return nums.length;
        case "COUNTA":
          return all.filter((v) => v !== null && v !== "").length;
        case "COUNTBLANK":
          return all.filter((v) => v === null || v === "").length;
        case "COUNTIF": {
          const range = flat(args[0] ?? []);
          const crit = scalar(args[1]);
          return range.filter((v) => matchCriteria(v, crit)).length;
        }
        case "COUNTIFS": {
          if (args.length < 2) return 0;
          const base = flat(args[0]);
          let count = 0;
          for (let i = 0; i < base.length; i++) {
            let ok = true;
            for (let p = 0; p + 1 < args.length; p += 2) {
              if (!matchCriteria(flat(args[p])[i] ?? null, scalar(args[p + 1]))) {
                ok = false;
                break;
              }
            }
            if (ok) count++;
          }
          return count;
        }
        case "SUMIF": {
          const critRange = flat(args[0] ?? []);
          const crit = scalar(args[1]);
          const sumRange = args[2] !== undefined ? flat(args[2]) : critRange;
          let sum = 0;
          for (let i = 0; i < critRange.length; i++) {
            if (matchCriteria(critRange[i], crit)) {
              const v = sumRange[i];
              if (typeof v === "number") sum += v;
            }
          }
          return sum;
        }
        case "SUMIFS": {
          if (args.length < 3) return 0;
          const sumRange = flat(args[0]);
          let sum = 0;
          for (let i = 0; i < sumRange.length; i++) {
            let ok = true;
            for (let p = 1; p + 1 < args.length; p += 2) {
              if (!matchCriteria(flat(args[p])[i] ?? null, scalar(args[p + 1]))) {
                ok = false;
                break;
              }
            }
            if (ok && typeof sumRange[i] === "number") sum += sumRange[i] as number;
          }
          return sum;
        }
        case "AVERAGEIF": {
          const critRange = flat(args[0] ?? []);
          const crit = scalar(args[1]);
          const avgRange = args[2] !== undefined ? flat(args[2]) : critRange;
          let sum = 0;
          let cnt = 0;
          for (let i = 0; i < critRange.length; i++) {
            if (matchCriteria(critRange[i], crit)) {
              const v = avgRange[i];
              if (typeof v === "number") {
                sum += v;
                cnt++;
              }
            }
          }
          return cnt ? sum / cnt : { error: "#DIV/0!" };
        }
        case "VLOOKUP": {
          const needle = scalar(args[0]);
          if (isErr(needle)) return needle;
          const grid = toGrid(args[1] ?? []);
          const colIdx = num(args[2] ?? 1);
          if (isErr(colIdx)) return colIdx;
          const c = Math.trunc(colIdx) - 1;
          if (c < 0 || !grid[0] || c >= grid[0].length) return { error: "#REF!" };
          const approx = args[3] === undefined ? true : Boolean(scalar(args[3]));
          const nNeedle = typeof needle === "number" ? needle : null;
          const sNeedle = String(needle ?? "").toLowerCase();
          for (const row of grid) {
            const k = row[0];
            if (isErr(k)) continue;
            if (nNeedle !== null && typeof k === "number" ? k === nNeedle : String(k ?? "").toLowerCase() === sNeedle) {
              return row[c] ?? null;
            }
          }
          if (approx && nNeedle !== null) {
            let best: (Value | ErrorValue)[] | null = null;
            for (const row of grid) {
              if (typeof row[0] === "number" && row[0] <= nNeedle) best = row;
            }
            if (best) return best[c] ?? null;
          }
          return { error: "#N/A" };
        }
        case "INDEX": {
          const grid = toGrid(args[0] ?? []);
          const r = num(args[1] ?? 1);
          const c = args[2] !== undefined ? num(args[2]) : 1;
          if (isErr(r)) return r;
          if (isErr(c)) return c;
          const ri = Math.trunc(r) - 1;
          const ci = Math.trunc(c) - 1;
          if (ri < 0 || ri >= grid.length || ci < 0 || ci >= (grid[ri]?.length ?? 0)) return { error: "#REF!" };
          return grid[ri][ci] ?? null;
        }
        case "MATCH": {
          const needle = scalar(args[0]);
          const arr = flat(args[1] ?? []);
          const sNeedle = String(needle ?? "").toLowerCase();
          for (let i = 0; i < arr.length; i++) {
            const v = arr[i];
            if (typeof needle === "number" && typeof v === "number" ? v === needle : String(v ?? "").toLowerCase() === sNeedle) {
              return i + 1;
            }
          }
          return { error: "#N/A" };
        }
        case "ABS": {
          const x = num(args[0] ?? null);
          return isErr(x) ? x : Math.abs(x);
        }
        case "INT": {
          const x = num(args[0] ?? null);
          return isErr(x) ? x : Math.floor(x);
        }
        case "SQRT": {
          const x = num(args[0] ?? null);
          return isErr(x) ? x : x < 0 ? { error: "#NUM!" } : Math.sqrt(x);
        }
        case "POWER": {
          const x = num(args[0] ?? null);
          const y = num(args[1] ?? 1);
          if (isErr(x)) return x;
          if (isErr(y)) return y;
          return x ** y;
        }
        case "MOD": {
          const x = num(args[0] ?? null);
          const y = num(args[1] ?? 1);
          if (isErr(x)) return x;
          if (isErr(y)) return y;
          return y === 0 ? { error: "#DIV/0!" } : ((x % y) + y) % y;
        }
        case "ROUND": {
          const x = num(args[0] ?? null);
          const d = num(args[1] ?? 0);
          if (isErr(x)) return x;
          if (isErr(d)) return d;
          const f = 10 ** d;
          return Math.round(x * f) / f;
        }
        case "IF": {
          const c = scalar(args[0]);
          if (isErr(c)) return c;
          return c ? scalar(args[1] ?? true) : scalar(args[2] ?? false);
        }
        case "IFS": {
          for (let i = 0; i + 1 < args.length; i += 2) {
            const c = scalar(args[i]);
            if (isErr(c)) return c;
            if (c) return scalar(args[i + 1]);
          }
          return { error: "#N/A" };
        }
        case "IFERROR": {
          const v = scalar(args[0]);
          return isErr(v) ? scalar(args[1] ?? "") : v;
        }
        case "IFNA": {
          const v = scalar(args[0]);
          return isErr(v) && v.error === "#N/A" ? scalar(args[1] ?? "") : v;
        }
        case "AND":
          return firstErr ?? all.every((v) => Boolean(v));
        case "OR":
          return firstErr ?? all.some((v) => Boolean(v));
        case "NOT": {
          const v = scalar(args[0]);
          return isErr(v) ? v : !v;
        }
        case "ISBLANK": {
          const v = scalar(args[0]);
          return v === null || v === "";
        }
        case "ISNUMBER":
          return typeof scalar(args[0]) === "number";
        case "ISERROR":
          return isErr(scalar(args[0]));
        case "LEN":
          return String(scalar(args[0]) ?? "").length;
        case "TRIM":
          return String(scalar(args[0]) ?? "").trim().replace(/\s+/g, " ");
        case "UPPER":
          return String(scalar(args[0]) ?? "").toUpperCase();
        case "LOWER":
          return String(scalar(args[0]) ?? "").toLowerCase();
        case "PROPER":
          return String(scalar(args[0]) ?? "").replace(/\b\w+/g, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase());
        case "LEFT": {
          const s = String(scalar(args[0]) ?? "");
          const n = num(args[1] ?? 1);
          return isErr(n) ? n : s.slice(0, Math.max(0, Math.trunc(n)));
        }
        case "RIGHT": {
          const s = String(scalar(args[0]) ?? "");
          const n = num(args[1] ?? 1);
          if (isErr(n)) return n;
          const k = Math.max(0, Math.trunc(n));
          return k === 0 ? "" : s.slice(-k);
        }
        case "MID": {
          const s = String(scalar(args[0]) ?? "");
          const st = num(args[1] ?? 1);
          const ln = num(args[2] ?? s.length);
          if (isErr(st)) return st;
          if (isErr(ln)) return ln;
          return s.slice(Math.max(1, Math.trunc(st)) - 1, Math.max(1, Math.trunc(st)) - 1 + Math.max(0, Math.trunc(ln)));
        }
        case "CONCAT":
        case "CONCATENATE":
          return firstErr ?? all.map((v) => (v == null ? "" : String(v))).join("");
        case "SUBSTITUTE": {
          const s = String(scalar(args[0]) ?? "");
          const oldS = String(scalar(args[1]) ?? "");
          const newS = String(scalar(args[2]) ?? "");
          return oldS ? s.split(oldS).join(newS) : s;
        }
        case "FIND":
        case "SEARCH": {
          const needle = String(scalar(args[0]) ?? "");
          const hay = String(scalar(args[1]) ?? "");
          const idx = fn === "FIND" ? hay.indexOf(needle) : hay.toLowerCase().indexOf(needle.toLowerCase());
          return idx >= 0 ? idx + 1 : { error: "#VALUE!" };
        }
        case "VALUE": {
          const n = Number(String(scalar(args[0]) ?? "").replace(/[₹$€£,\s]/g, ""));
          return Number.isFinite(n) ? n : { error: "#VALUE!" };
        }
        case "TEXT": {
          const v = scalar(args[0]);
          if (typeof v !== "number") return String(v ?? "");
          const fmt = String(scalar(args[1]) ?? "");
          if (fmt.includes("%")) return `${(v * 100).toFixed((fmt.split(".")[1] ?? "").replace(/[^0#]/g, "").length)}%`;
          return v.toLocaleString(undefined, { maximumFractionDigits: 4 });
        }
        case "TODAY":
          return new Date().toISOString().slice(0, 10);
        case "NOW":
          return new Date().toISOString().replace("T", " ").slice(0, 16);
        case "DATE": {
          const y = num(args[0] ?? 2026);
          const m = num(args[1] ?? 1);
          const d = num(args[2] ?? 1);
          if (isErr(y) || isErr(m) || isErr(d)) return { error: "#VALUE!" };
          return new Date(Date.UTC(Math.trunc(y), Math.trunc(m) - 1, Math.trunc(d))).toISOString().slice(0, 10);
        }
        case "YEAR": {
          const dt = new Date(String(scalar(args[0]) ?? ""));
          return Number.isNaN(dt.getTime()) ? { error: "#VALUE!" } : dt.getUTCFullYear();
        }
        case "MONTH": {
          const dt = new Date(String(scalar(args[0]) ?? ""));
          return Number.isNaN(dt.getTime()) ? { error: "#VALUE!" } : dt.getUTCMonth() + 1;
        }
        case "DAY": {
          const dt = new Date(String(scalar(args[0]) ?? ""));
          return Number.isNaN(dt.getTime()) ? { error: "#VALUE!" } : dt.getUTCDate();
        }
        default:
          return { error: "#NAME?" };
      }
    };

    const v = compare();
    if (p !== toks.length) throw new Error("syntax");
    return v;
  }

  return book.map((s, si) => s.cells.map((row, r) => row.map((_, c) => cell(si, r, c))));
}

export function isError(v: unknown): v is ErrorValue {
  return isErr(v);
}
