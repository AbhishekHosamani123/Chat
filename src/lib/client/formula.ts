/**
 * A small spreadsheet formula calculator for previews (the downloaded .xlsx keeps the real formulas
 * and Excel recalculates them). Supports cell and range references (also Sheet!A1 and 'My sheet'!A1),
 * + - * / ^ &, comparisons, and SUM AVERAGE MIN MAX COUNT COUNTA ROUND ABS IF IFERROR.
 * Anything else shows as an error value, never throws.
 */

export type Value = string | number | boolean | null;
export type ErrorValue = { error: string };
type V = Value | ErrorValue | V[];

const isErr = (v: unknown): v is ErrorValue => !!v && typeof v === "object" && !Array.isArray(v) && "error" in v;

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
      v = Array.isArray(res) ? (flat(res)[0] ?? null) : res;
    } catch {
      v = { error: "#ERROR!" };
    }
    visiting.delete(key);
    memo.set(key, v);
    return v;
  };

  const flat = (v: V): (Value | ErrorValue)[] => (Array.isArray(v) ? v.flatMap(flat) : [v]);
  const num = (v: V): number | ErrorValue => {
    if (isErr(v)) return v;
    if (Array.isArray(v)) return num(flat(v)[0] ?? null);
    if (typeof v === "number") return v;
    if (typeof v === "boolean") return v ? 1 : 0;
    if (v === null || v === "") return 0;
    const n = Number(String(v).replace(/,/g, ""));
    return Number.isFinite(n) ? n : { error: "#VALUE!" };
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
        if (isErr(a)) return a;
        if (isErr(b)) return b;
        const x = typeof a === "number" || typeof b === "number" ? num(a) : String(a ?? "");
        const y = typeof a === "number" || typeof b === "number" ? num(b) : String(b ?? "");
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
        a = isErr(a) ? a : isErr(b) ? b : `${flat(a)[0] ?? ""}${flat(b)[0] ?? ""}`;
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
          const out: V[] = [];
          for (let r = Math.min(a.r, b.r); r <= Math.max(a.r, b.r); r++) for (let c = Math.min(a.c, b.c); c <= Math.max(a.c, b.c); c++) out.push(cell(s, r, c));
          return out;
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
        case "AVERAGE":
          return firstErr ?? (nums.length ? nums.reduce((s, n) => s + n, 0) / nums.length : { error: "#DIV/0!" });
        case "MIN":
          return firstErr ?? (nums.length ? Math.min(...nums) : 0);
        case "MAX":
          return firstErr ?? (nums.length ? Math.max(...nums) : 0);
        case "COUNT":
          return nums.length;
        case "COUNTA":
          return all.filter((v) => v !== null && v !== "").length;
        case "ABS": {
          const x = num(args[0] ?? null);
          return isErr(x) ? x : Math.abs(x);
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
          const c = flat(args[0] ?? null)[0];
          if (isErr(c)) return c;
          return c ? (args[1] ?? true) : (args[2] ?? false);
        }
        case "IFERROR": {
          const v = flat(args[0] ?? null)[0];
          return isErr(v) ? (args[1] ?? "") : (v ?? null);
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
