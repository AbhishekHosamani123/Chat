/**
 * Safe arithmetic evaluator for the built-in `calculate` tool (no eval / new Function, which
 * Cloudflare Workers forbid anyway). Supports + - * / % ^, parentheses, unary minus, percentages
 * like "18%" (= 0.18), thousands separators, constants pi/e, and common functions.
 */

const FUNCS: Record<string, (...a: number[]) => number> = {
  sqrt: Math.sqrt, cbrt: Math.cbrt, abs: Math.abs, round: (x, d = 0) => Math.round(x * 10 ** d) / 10 ** d,
  floor: Math.floor, ceil: Math.ceil, trunc: Math.trunc, sign: Math.sign,
  exp: Math.exp, ln: Math.log, log: (x, b) => (b === undefined ? Math.log10(x) : Math.log(x) / Math.log(b)), log10: Math.log10, log2: Math.log2,
  sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan, atan2: Math.atan2,
  sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh,
  min: Math.min, max: Math.max, pow: Math.pow, hypot: Math.hypot,
  sum: (...a) => a.reduce((s, x) => s + x, 0), avg: (...a) => a.reduce((s, x) => s + x, 0) / a.length,
  mean: (...a) => a.reduce((s, x) => s + x, 0) / a.length,
  fact: (n) => {
    if (n < 0 || n > 170 || !Number.isInteger(n)) return NaN;
    let r = 1;
    for (let i = 2; i <= n; i++) r *= i;
    return r;
  },
};
const CONSTS: Record<string, number> = { pi: Math.PI, e: Math.E, tau: 2 * Math.PI };

type Tok = { t: "num"; v: number } | { t: "id"; v: string } | { t: "op"; v: string };

function tokenize(src: string): Tok[] {
  const s = src.replace(/\*\*/g, "^").replace(/[×]/g, "*").replace(/[÷]/g, "/").replace(/[−–]/g, "-");
  const out: Tok[] = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s|₹|\$|€|£/.test(c)) {
      i++;
      continue;
    }
    const num = /^(\d{1,3}(?:,\d{3})+|\d*\.?\d+)(?:e[+-]?\d+)?/i.exec(s.slice(i));
    if (num && /[\d.]/.test(c)) {
      out.push({ t: "num", v: Number(num[0].replace(/,/g, "")) });
      i += num[0].length;
      continue;
    }
    const id = /^[a-z_][a-z0-9_]*/i.exec(s.slice(i));
    if (id) {
      const w = id[0].toLowerCase();
      out.push(w === "of" || w === "x" ? { t: "op", v: "*" } : { t: "id", v: w }); // "18% of 500", "3 x 4"
      i += id[0].length;
      continue;
    }
    if ("+-*/^%(),!".includes(c)) {
      out.push({ t: "op", v: c });
      i++;
      continue;
    }
    throw new Error(`Unexpected character "${c}"`);
  }
  return out;
}

export function evaluate(expr: string): number {
  if (expr.length > 500) throw new Error("Expression too long");
  const toks = tokenize(expr);
  let p = 0;
  const peek = () => toks[p];
  const isOp = (v: string) => peek()?.t === "op" && peek()!.v === v;
  const expect = (v: string) => {
    if (!isOp(v)) throw new Error(`Expected "${v}"`);
    p++;
  };

  // expr := term (("+"|"-") term)*
  function expression(): number {
    let v = term();
    while (isOp("+") || isOp("-")) {
      const op = toks[p++].v;
      const r = term();
      v = op === "+" ? v + r : v - r;
    }
    return v;
  }
  // term := unary (("*"|"/"|"%" as modulo) unary | implicit-multiplication)*
  function term(): number {
    let v = unary();
    for (;;) {
      if (isOp("*") || isOp("/")) {
        const op = toks[p++].v;
        const r = unary();
        v = op === "*" ? v * r : v / r;
      } else if (isOp("%") && toks[p + 1] && (toks[p + 1].t === "num" || toks[p + 1].t === "id" || (toks[p + 1].t === "op" && toks[p + 1].v === "("))) {
        p++;
        v = v % unary();
      } else if (peek() && (peek()!.t === "num" || peek()!.t === "id" || isOp("("))) {
        v = v * unary(); // 2pi, 3(4+5)
      } else return v;
    }
  }
  function unary(): number {
    if (isOp("-")) {
      p++;
      return -unary();
    }
    if (isOp("+")) {
      p++;
      return unary();
    }
    return power();
  }
  // power := postfix ("^" unary)?   (right-associative)
  function power(): number {
    const base = postfix();
    if (isOp("^")) {
      p++;
      return base ** unary();
    }
    return base;
  }
  function postfix(): number {
    let v = primary();
    for (;;) {
      if (isOp("!")) {
        p++;
        v = FUNCS.fact(v);
      } else if (isOp("%") && !(toks[p + 1] && (toks[p + 1].t === "num" || toks[p + 1].t === "id" || (toks[p + 1].t === "op" && toks[p + 1].v === "(")))) {
        p++;
        v = v / 100; // 18% → 0.18
      } else return v;
    }
  }
  function primary(): number {
    const t = peek();
    if (!t) throw new Error("Unexpected end of expression");
    if (t.t === "num") {
      p++;
      return t.v;
    }
    if (t.t === "id") {
      p++;
      if (isOp("(")) {
        const fn = FUNCS[t.v];
        if (!fn) throw new Error(`Unknown function "${t.v}"`);
        p++;
        const args: number[] = [];
        if (!isOp(")")) {
          args.push(expression());
          while (isOp(",")) {
            p++;
            args.push(expression());
          }
        }
        expect(")");
        return fn(...args);
      }
      if (t.v in CONSTS) return CONSTS[t.v];
      throw new Error(`Unknown name "${t.v}"`);
    }
    if (t.v === "(") {
      p++;
      const v = expression();
      expect(")");
      return v;
    }
    throw new Error(`Unexpected "${t.v}"`);
  }

  const v = expression();
  if (p < toks.length) throw new Error(`Unexpected "${toks[p].v}"`);
  return v;
}

export function formatResult(v: number): string {
  if (!Number.isFinite(v)) return String(v);
  if (Number.isInteger(v) && Math.abs(v) < 1e21) return v.toString();
  return Number(v.toPrecision(12)).toString();
}
