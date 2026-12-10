/**
 * Safe, zero-eval row expression evaluator for computed columns in heavy Excel/Sheet operations.
 * Supports:
 *  - Column references: [Column Name], col("Column Name"), or bare identifiers matching a column name
 *  - Literals: numbers (incl. 18%), "strings", 'strings', TRUE, FALSE, NULL
 *  - Operators: + - * / % ^ &, comparisons (= == != <> < <= > >=), logical (AND OR NOT)
 *  - Functions: IF, IFERROR, COALESCE, ROUND, ABS, FLOOR, CEIL, SQRT, MIN, MAX,
 *               LOWER, UPPER, TRIM, LEN, LEFT, RIGHT, MID, CONCAT, CONTAINS, REPLACE, NUMBER, TEXT
 */

export type CellVal = string | number | boolean | null;

type Tok =
  | { t: "num"; v: number }
  | { t: "str"; v: string }
  | { t: "bool"; v: boolean }
  | { t: "null"; v: null }
  | { t: "col"; v: string }
  | { t: "id"; v: string }
  | { t: "op"; v: string }
  | { t: "p"; v: "(" | ")" | "," };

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
    if (ch === "[") {
      const end = src.indexOf("]", i + 1);
      if (end < 0) throw new Error("Unclosed [column] reference.");
      out.push({ t: "col", v: src.slice(i + 1, end).trim() });
      i = end + 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      let s = "";
      while (j < src.length) {
        if (src[j] === "\\" && j + 1 < src.length) {
          s += src[j + 1];
          j += 2;
        } else if (src[j] === ch && src[j + 1] === ch) {
          s += ch;
          j += 2;
        } else if (src[j] === ch) {
          break;
        } else {
          s += src[j++];
        }
      }
      if (j >= src.length) throw new Error("Unclosed string literal.");
      out.push({ t: "str", v: s });
      i = j + 1;
      continue;
    }
    let m: RegExpMatchArray | null;
    if ((m = rest.match(/^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?%?/))) {
      const raw = m[0];
      out.push({ t: "num", v: raw.endsWith("%") ? Number(raw.slice(0, -1)) / 100 : Number(raw) });
      i += raw.length;
      continue;
    }
    if ((m = rest.match(/^(?:<=|>=|<>|!=|==|&&|\|\||[-+*/%^&=<>!])/))) {
      out.push({ t: "op", v: m[0] });
      i += m[0].length;
      continue;
    }
    if ("(),".includes(ch)) {
      out.push({ t: "p", v: ch as "(" | ")" | "," });
      i++;
      continue;
    }
    if ((m = rest.match(/^[A-Za-z_][A-Za-z0-9_ ]*(?=\s*\()/))) {
      out.push({ t: "id", v: m[0].trim() });
      i += m[0].length;
      continue;
    }
    if ((m = rest.match(/^[A-Za-z_][A-Za-z0-9_.]*/))) {
      const w = m[0];
      const up = w.toUpperCase();
      if (up === "TRUE") out.push({ t: "bool", v: true });
      else if (up === "FALSE") out.push({ t: "bool", v: false });
      else if (up === "NULL" || up === "EMPTY") out.push({ t: "null", v: null });
      else if (up === "AND" || up === "OR" || up === "NOT") out.push({ t: "op", v: up });
      else out.push({ t: "id", v: w });
      i += w.length;
      continue;
    }
    throw new Error(`Unexpected character "${ch}" in expression.`);
  }
  return out;
}

export function parseNum(v: CellVal | undefined): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v === null || v === undefined) return null;
  let s = String(v).trim();
  if (!s) return null;
  let neg = false;
  if (s.startsWith("(") && s.endsWith(")")) {
    neg = true;
    s = s.slice(1, -1).trim();
  }
  const pct = s.endsWith("%");
  if (pct) s = s.slice(0, -1).trim();
  s = s.replace(/[₹$€£,\s]/g, "");
  if (!/^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/.test(s)) return null;
  let n = Number(s);
  if (!Number.isFinite(n)) return null;
  if (neg) n = -n;
  if (pct) n /= 100;
  return n;
}

const numOrZero = (v: CellVal) => parseNum(v) ?? 0;

export function compileRowExpr(expr: string): (row: Map<string, CellVal>) => CellVal {
  if (expr.length > 1000) throw new Error("Expression too long (max 1000 characters).");
  const toks = tokenize(expr);

  return (row: Map<string, CellVal>) => {
    let p = 0;
    const peek = () => toks[p];
    const isP = (v: string) => peek()?.t === "p" && peek()!.v === v;
    const isOp = (v: string) => peek()?.t === "op" && peek()!.v === v;
    const expectP = (v: string) => {
      if (!isP(v)) throw new Error(`Expected "${v}"`);
      p++;
    };
    const lookupCol = (name: string): CellVal => {
      if (row.has(name)) return row.get(name) ?? null;
      const lower = name.toLowerCase();
      for (const [k, val] of row) if (k.toLowerCase() === lower) return val;
      return null;
    };

    const parseOr = (): CellVal => {
      let a = parseAnd();
      while (isOp("OR") || isOp("||")) {
        p++;
        const b = parseAnd();
        a = Boolean(a) || Boolean(b);
      }
      return a;
    };

    const parseAnd = (): CellVal => {
      let a = parseNot();
      while (isOp("AND") || isOp("&&")) {
        p++;
        const b = parseNot();
        a = Boolean(a) && Boolean(b);
      }
      return a;
    };

    const parseNot = (): CellVal => {
      if (isOp("NOT") || isOp("!")) {
        p++;
        return !parseNot();
      }
      return parseCmp();
    };

    const parseCmp = (): CellVal => {
      let a = parseConcat();
      while (peek()?.t === "op" && ["=", "==", "!=", "<>", "<", "<=", ">", ">="].includes(String(peek()!.v))) {
        const op = String(toks[p++].v);
        const b = parseConcat();
        const na = parseNum(a);
        const nb = parseNum(b);
        const cmp =
          na !== null && nb !== null
            ? na - nb
            : String(a ?? "").localeCompare(String(b ?? ""), undefined, { sensitivity: "base" });
        if (op === "=" || op === "==") a = cmp === 0;
        else if (op === "!=" || op === "<>") a = cmp !== 0;
        else if (op === "<") a = cmp < 0;
        else if (op === "<=") a = cmp <= 0;
        else if (op === ">") a = cmp > 0;
        else a = cmp >= 0;
      }
      return a;
    };

    const parseConcat = (): CellVal => {
      let a = parseAdd();
      while (isOp("&")) {
        p++;
        const b = parseAdd();
        a = `${a ?? ""}${b ?? ""}`;
      }
      return a;
    };

    const parseAdd = (): CellVal => {
      let a = parseMul();
      while (isOp("+") || isOp("-")) {
        const op = toks[p++].v;
        const b = parseMul();
        a = op === "+" ? numOrZero(a) + numOrZero(b) : numOrZero(a) - numOrZero(b);
      }
      return a;
    };

    const parseMul = (): CellVal => {
      let a = parseUnary();
      while (isOp("*") || isOp("/") || isOp("%")) {
        const op = toks[p++].v;
        const b = parseUnary();
        if (op === "*") a = numOrZero(a) * numOrZero(b);
        else {
          const den = numOrZero(b);
          if (den === 0) throw new Error("#DIV/0!");
          a = op === "/" ? numOrZero(a) / den : numOrZero(a) % den;
        }
      }
      return a;
    };

    const parseUnary = (): CellVal => {
      if (isOp("-")) {
        p++;
        return -numOrZero(parseUnary());
      }
      if (isOp("+")) {
        p++;
        return numOrZero(parseUnary());
      }
      const base = parsePrimary();
      if (isOp("^")) {
        p++;
        return numOrZero(base) ** numOrZero(parseUnary());
      }
      return base;
    };

    const callFn = (name: string, args: CellVal[]): CellVal => {
      const fn = name.toUpperCase();
      switch (fn) {
        case "COL":
          return lookupCol(String(args[0] ?? ""));
        case "IF":
          return args[0] ? (args[1] ?? true) : (args[2] ?? false);
        case "COALESCE":
          return args.find((x) => x !== null && x !== "") ?? null;
        case "ROUND": {
          const d = numOrZero(args[1] ?? 0);
          const f = 10 ** d;
          return Math.round(numOrZero(args[0] ?? 0) * f) / f;
        }
        case "ABS":
          return Math.abs(numOrZero(args[0] ?? 0));
        case "FLOOR":
          return Math.floor(numOrZero(args[0] ?? 0));
        case "CEIL":
          return Math.ceil(numOrZero(args[0] ?? 0));
        case "SQRT":
          return Math.sqrt(numOrZero(args[0] ?? 0));
        case "MIN": {
          const ns = args.map(parseNum).filter((n): n is number => n !== null);
          return ns.length ? Math.min(...ns) : 0;
        }
        case "MAX": {
          const ns = args.map(parseNum).filter((n): n is number => n !== null);
          return ns.length ? Math.max(...ns) : 0;
        }
        case "LOWER":
          return String(args[0] ?? "").toLowerCase();
        case "UPPER":
          return String(args[0] ?? "").toUpperCase();
        case "TRIM":
          return String(args[0] ?? "").trim();
        case "LEN":
          return String(args[0] ?? "").length;
        case "LEFT":
          return String(args[0] ?? "").slice(0, Math.max(0, numOrZero(args[1] ?? 1)));
        case "RIGHT": {
          const s = String(args[0] ?? "");
          const n = Math.max(0, numOrZero(args[1] ?? 1));
          return n === 0 ? "" : s.slice(-n);
        }
        case "MID": {
          const s = String(args[0] ?? "");
          const start = Math.max(1, numOrZero(args[1] ?? 1)) - 1;
          const len = Math.max(0, numOrZero(args[2] ?? s.length));
          return s.slice(start, start + len);
        }
        case "CONCAT":
          return args.map((x) => (x == null ? "" : String(x))).join("");
        case "CONTAINS":
          return String(args[0] ?? "").toLowerCase().includes(String(args[1] ?? "").toLowerCase());
        case "REPLACE":
          return String(args[0] ?? "").split(String(args[1] ?? "")).join(String(args[2] ?? ""));
        case "NUMBER":
          return parseNum(args[0] ?? null);
        case "TEXT":
          return args[0] == null ? "" : String(args[0]);
        default:
          throw new Error(`Unknown function "${name}".`);
      }
    };

    const parsePrimary = (): CellVal => {
      const k = peek();
      if (!k) throw new Error("Unexpected end of expression.");
      if (k.t === "num" || k.t === "str" || k.t === "bool") {
        p++;
        return k.v;
      }
      if (k.t === "null") {
        p++;
        return null;
      }
      if (k.t === "col") {
        p++;
        return lookupCol(k.v);
      }
      if (k.t === "p" && k.v === "(") {
        p++;
        const v = parseOr();
        expectP(")");
        return v;
      }
      if (k.t === "id") {
        p++;
        if (isP("(")) {
          p++;
          const skipArg = () => {
            let depth = 0;
            while (p < toks.length) {
              if (isP("(")) depth++;
              else if (isP(")")) {
                if (depth === 0) break;
                depth--;
              } else if (isP(",") && depth === 0) break;
              p++;
            }
          };
          const fnUp = k.v.toUpperCase();
          // Lazy short-circuiting for IF(cond, thenExpr, elseExpr)
          if (fnUp === "IF") {
            const cond = parseOr();
            let out: CellVal = Boolean(cond);
            if (isP(",")) {
              p++;
              if (cond) {
                out = parseOr();
                if (isP(",")) {
                  p++;
                  skipArg();
                }
              } else {
                skipArg();
                if (isP(",")) {
                  p++;
                  out = parseOr();
                } else {
                  out = false;
                }
              }
            }
            expectP(")");
            return out;
          }
          // Special lazy handling for IFERROR(expr, fallback)
          if (fnUp === "IFERROR") {
            let first: CellVal = null;
            let failed = false;
            try {
              first = parseOr();
            } catch {
              failed = true;
              skipArg();
            }
            let fallback: CellVal = "";
            if (isP(",")) {
              p++;
              if (failed) fallback = parseOr();
              else skipArg();
            }
            expectP(")");
            return failed ? fallback : first;
          }
          const args: CellVal[] = [];
          if (!isP(")")) {
            args.push(parseOr());
            while (isP(",")) {
              p++;
              args.push(parseOr());
            }
          }
          expectP(")");
          return callFn(k.v, args);
        }
        return lookupCol(k.v);
      }
      throw new Error(`Unexpected token "${String((k as { v?: unknown }).v ?? k.t)}"`);
    };

    const res = parseOr();
    if (p !== toks.length) throw new Error("Unexpected trailing tokens in expression.");
    return res;
  };
}
