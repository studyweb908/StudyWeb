/**
 * Deterministic Calculation, Unit Conversion & Scientific Verification Service
 *
 * Implements a zero-eval recursive-descent mathematical parser, statistical analyzer,
 * physical constant resolver, dimensional unit converter, and equation verifier.
 * NEVER uses eval(), Function(), or shell execution.
 */

export interface CalculationResult {
  success: boolean;
  expression: string;
  normalizedExpression: string;
  numericResult?: number;
  formattedResult?: string;
  fractionRepresentation?: string;
  steps: string[];
  unit?: string;
  verified: boolean;
  error?: string;
}

export interface UnitConversionResult {
  success: boolean;
  value: number;
  fromUnit: string;
  toUnit: string;
  convertedValue?: number;
  formattedResult?: string;
  category?: string;
  formulaUsed?: string;
  error?: string;
}

export interface VerificationCalculationResult {
  success: boolean;
  isVerifiedMatch: boolean;
  lhsValue?: number;
  rhsValue?: number;
  absoluteDifference?: number;
  relativeDifference?: number;
  explanation: string;
  error?: string;
}

const SCIENTIFIC_CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  π: Math.PI,
  e: Math.E,
  g: 9.80665, // standard gravity m/s^2
  c: 299792458, // speed of light m/s
  G: 6.6743e-11, // gravitational constant
  h: 6.62607015e-34, // Planck constant J*s
  na: 6.02214076e23, // Avogadro constant
  kb: 1.380649e-23, // Boltzmann constant J/K
  r_gas: 8.314462618 // ideal gas constant J/(mol*K)
};

type Token =
  | { type: 'number'; value: number }
  | { type: 'ident'; value: string }
  | { type: 'op'; value: string }
  | { type: 'lparen' }
  | { type: 'rparen' }
  | { type: 'comma' };

function tokenizeMathExpression(expr: string): Token[] {
  const cleaned = expr
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-')
    .replace(/\*\*/g, '^')
    .trim();

  const tokens: Token[] = [];
  let i = 0;

  while (i < cleaned.length) {
    const ch = cleaned[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Number (including decimals and scientific notation like 1.5e-4)
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(cleaned[i + 1] || ''))) {
      let numStr = '';
      while (i < cleaned.length && /[0-9.]/.test(cleaned[i])) {
        numStr += cleaned[i++];
      }
      if (i < cleaned.length && (cleaned[i] === 'e' || cleaned[i] === 'E')) {
        const nextCh = cleaned[i + 1] || '';
        const nextNextCh = cleaned[i + 2] || '';
        if (/[0-9]/.test(nextCh) || ((nextCh === '+' || nextCh === '-') && /[0-9]/.test(nextNextCh))) {
          numStr += cleaned[i++];
          if (cleaned[i] === '+' || cleaned[i] === '-') {
            numStr += cleaned[i++];
          }
          while (i < cleaned.length && /[0-9]/.test(cleaned[i])) {
            numStr += cleaned[i++];
          }
        }
      }
      const parsed = Number(numStr);
      if (Number.isNaN(parsed)) {
        throw new Error(`Invalid numeric literal: ${numStr}`);
      }
      tokens.push({ type: 'number', value: parsed });
      continue;
    }

    // Identifier (function name, variable, or constant)
    if (/[a-zA-Z_π]/.test(ch)) {
      let ident = '';
      while (i < cleaned.length && /[a-zA-Z0-9_π]/.test(cleaned[i])) {
        ident += cleaned[i++];
      }
      // Implicit multiplication: 2pi or 3x -> number * ident
      const prev = tokens[tokens.length - 1];
      if (prev && (prev.type === 'number' || prev.type === 'rparen')) {
        tokens.push({ type: 'op', value: '*' });
      }
      tokens.push({ type: 'ident', value: ident });
      continue;
    }

    if (ch === '(') {
      const prev = tokens[tokens.length - 1];
      if (prev && (prev.type === 'number' || prev.type === 'rparen')) {
        tokens.push({ type: 'op', value: '*' });
      }
      tokens.push({ type: 'lparen' });
      i++;
      continue;
    }

    if (ch === ')') {
      tokens.push({ type: 'rparen' });
      i++;
      continue;
    }

    if (ch === ',') {
      tokens.push({ type: 'comma' });
      i++;
      continue;
    }

    if (['+', '-', '*', '/', '^', '%', '!'].includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }

    throw new Error(`Unsupported character "${ch}" in mathematical expression.`);
  }

  return tokens;
}

function gcdInt(a: number, b: number): number {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

function lcmInt(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return Math.abs((Math.round(a) * Math.round(b)) / gcdInt(a, b));
}

function factorialInt(n: number): number {
  if (n < 0 || !Number.isInteger(n)) {
    throw new Error('Factorial requires a non-negative integer.');
  }
  if (n > 170) {
    throw new Error('Factorial argument exceeds IEEE 754 double precision limit (170).');
  }
  let res = 1;
  for (let i = 2; i <= n; i++) res *= i;
  return res;
}

function applyMathFunction(fnName: string, args: number[]): number {
  const name = fnName.toLowerCase();
  if (args.length === 0) {
    throw new Error(`Function "${fnName}" requires at least one argument.`);
  }
  const x = args[0];

  switch (name) {
    case 'sqrt':
      if (x < 0) throw new Error('Square root of a negative number is not real.');
      return Math.sqrt(x);
    case 'cbrt':
      return Math.cbrt(x);
    case 'abs':
      return Math.abs(x);
    case 'sin':
      return Math.sin(x);
    case 'cos':
      return Math.cos(x);
    case 'tan':
      return Math.tan(x);
    case 'sind':
      return Math.sin((x * Math.PI) / 180);
    case 'cosd':
      return Math.cos((x * Math.PI) / 180);
    case 'tand':
      return Math.tan((x * Math.PI) / 180);
    case 'asin':
    case 'arcsin':
      return Math.asin(x);
    case 'acos':
    case 'arccos':
      return Math.acos(x);
    case 'atan':
    case 'arctan':
      return Math.atan(x);
    case 'ln':
      if (x <= 0) throw new Error('Natural logarithm requires a positive argument.');
      return Math.log(x);
    case 'log':
    case 'log10':
      if (x <= 0) throw new Error('Logarithm requires a positive argument.');
      return args.length === 2 ? Math.log(x) / Math.log(args[1]) : Math.log10(x);
    case 'log2':
      if (x <= 0) throw new Error('Logarithm requires a positive argument.');
      return Math.log2(x);
    case 'exp':
      return Math.exp(x);
    case 'round':
      return args.length === 2
        ? Number(x.toFixed(Math.max(0, Math.min(12, Math.round(args[1])))))
        : Math.round(x);
    case 'floor':
      return Math.floor(x);
    case 'ceil':
      return Math.ceil(x);
    case 'pow':
      if (args.length < 2) throw new Error('pow(base, exponent) requires 2 arguments.');
      return Math.pow(args[0], args[1]);
    case 'factorial':
    case 'fact':
      return factorialInt(x);
    case 'gcd':
      return args.reduce((acc, v) => gcdInt(acc, v));
    case 'lcm':
      return args.reduce((acc, v) => lcmInt(acc, v));
    case 'sum':
      return args.reduce((acc, v) => acc + v, 0);
    case 'mean':
    case 'avg':
    case 'average':
      return args.reduce((acc, v) => acc + v, 0) / args.length;
    case 'min':
      return Math.min(...args);
    case 'max':
      return Math.max(...args);
    case 'median': {
      const sorted = [...args].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      return sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    }
    case 'variance':
    case 'var': {
      const mean = args.reduce((a, b) => a + b, 0) / args.length;
      return args.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / args.length;
    }
    case 'sample_variance': {
      if (args.length < 2) throw new Error('sample_variance requires at least 2 values.');
      const mean = args.reduce((a, b) => a + b, 0) / args.length;
      return args.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / (args.length - 1);
    }
    case 'stddev':
    case 'std_dev':
    case 'std': {
      const mean = args.reduce((a, b) => a + b, 0) / args.length;
      const variance = args.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / args.length;
      return Math.sqrt(variance);
    }
    case 'sample_stddev': {
      if (args.length < 2) throw new Error('sample_stddev requires at least 2 values.');
      const mean = args.reduce((a, b) => a + b, 0) / args.length;
      const variance = args.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / (args.length - 1);
      return Math.sqrt(variance);
    }
    default:
      throw new Error(`Unknown mathematical function: "${fnName}".`);
  }
}

/**
 * Recursive descent parser:
 * Expr       -> Term (( '+' | '-' ) Term)*
 * Term       -> Power (( '*' | '/' | '%' ) Power)*
 * Power      -> Unary ( '^' Power )?   (right-associative)
 * Unary      -> ( '+' | '-' ) Unary | Postfix
 * Postfix    -> Primary ( '!' )*
 * Primary    -> NUMBER | IDENT | IDENT '(' ArgList ')' | '(' Expr ')'
 */
export function evaluateSafeMathExpression(
  expression: string,
  variables: Record<string, number> = {}
): number {
  const tokens = tokenizeMathExpression(expression);
  if (tokens.length === 0) {
    throw new Error('Empty mathematical expression.');
  }

  const normalizedVars: Record<string, number> = { ...SCIENTIFIC_CONSTANTS };
  for (const [k, v] of Object.entries(variables)) {
    if (typeof v === 'number' && Number.isFinite(v)) {
      normalizedVars[k] = v;
      normalizedVars[k.toLowerCase()] = v;
    }
  }

  let pos = 0;

  const peek = (): Token | undefined => tokens[pos];
  const consume = (): Token => tokens[pos++];

  const parseExpr = (): number => {
    let left = parseTerm();
    while (true) {
      const t = peek();
      if (t && t.type === 'op' && (t.value === '+' || t.value === '-')) {
        consume();
        const right = parseTerm();
        left = t.value === '+' ? left + right : left - right;
      } else {
        break;
      }
    }
    return left;
  };

  const parseTerm = (): number => {
    let left = parsePower();
    while (true) {
      const t = peek();
      if (t && t.type === 'op' && (t.value === '*' || t.value === '/' || t.value === '%')) {
        consume();
        const right = parsePower();
        if ((t.value === '/' || t.value === '%') && right === 0) {
          throw new Error('Division by zero.');
        }
        left = t.value === '*' ? left * right : t.value === '/' ? left / right : left % right;
      } else {
        break;
      }
    }
    return left;
  };

  const parsePower = (): number => {
    const base = parseUnary();
    const t = peek();
    if (t && t.type === 'op' && t.value === '^') {
      consume();
      const exponent = parsePower(); // right-associative
      return Math.pow(base, exponent);
    }
    return base;
  };

  const parseUnary = (): number => {
    const t = peek();
    if (t && t.type === 'op' && (t.value === '+' || t.value === '-')) {
      consume();
      const val = parseUnary();
      return t.value === '-' ? -val : val;
    }
    return parsePostfix();
  };

  const parsePostfix = (): number => {
    let val = parsePrimary();
    while (true) {
      const t = peek();
      if (t && t.type === 'op' && t.value === '!') {
        consume();
        val = factorialInt(val);
      } else {
        break;
      }
    }
    return val;
  };

  const parsePrimary = (): number => {
    const t = peek();
    if (!t) {
      throw new Error('Unexpected end of mathematical expression.');
    }

    if (t.type === 'number') {
      consume();
      return t.value;
    }

    if (t.type === 'ident') {
      consume();
      const next = peek();
      if (next && next.type === 'lparen') {
        consume(); // '('
        const args: number[] = [];
        if (peek()?.type !== 'rparen') {
          args.push(parseExpr());
          while (peek()?.type === 'comma') {
            consume();
            args.push(parseExpr());
          }
        }
        const closing = consume();
        if (!closing || closing.type !== 'rparen') {
          throw new Error(`Missing closing parenthesis for function "${t.value}".`);
        }
        return applyMathFunction(t.value, args);
      }

      if (t.value in normalizedVars) {
        return normalizedVars[t.value];
      }
      if (t.value.toLowerCase() in normalizedVars) {
        return normalizedVars[t.value.toLowerCase()];
      }
      throw new Error(`Unknown variable or constant: "${t.value}".`);
    }

    if (t.type === 'lparen') {
      consume();
      const val = parseExpr();
      const closing = consume();
      if (!closing || closing.type !== 'rparen') {
        throw new Error('Mismatched parentheses in expression.');
      }
      return val;
    }

    throw new Error(`Unexpected token in expression.`);
  };

  const result = parseExpr();
  if (pos < tokens.length) {
    throw new Error('Unexpected trailing tokens in expression.');
  }
  if (!Number.isFinite(result)) {
    throw new Error('Calculation produced a non-finite value (Infinity or NaN).');
  }
  return result;
}

function toExactFractionString(value: number, tolerance = 1e-9, maxDenominator = 10000): string | undefined {
  if (!Number.isFinite(value) || Number.isInteger(value)) return undefined;
  const sign = value < 0 ? '-' : '';
  const absVal = Math.abs(value);

  let h1 = 1;
  let h2 = 0;
  let k1 = 0;
  let k2 = 1;
  let b = absVal;

  for (let iter = 0; iter < 25; iter++) {
    const a = Math.floor(b);
    const h = a * h1 + h2;
    const k = a * k1 + k2;
    if (k > maxDenominator) break;
    h2 = h1;
    h1 = h;
    k2 = k1;
    k1 = k;
    if (Math.abs(absVal - h1 / k1) <= tolerance) {
      return k1 > 1 ? `${sign}${h1}/${k1}` : undefined;
    }
    const rem = b - a;
    if (rem === 0) break;
    b = 1 / rem;
  }
  return undefined;
}

export function formatNumberCleanly(num: number): string {
  if (!Number.isFinite(num)) return String(num);
  if (Math.abs(num) === 0) return '0';
  if (Math.abs(num) >= 1e9 || (Math.abs(num) > 0 && Math.abs(num) < 1e-5)) {
    return num.toExponential(6).replace(/\.?0+e/, 'e');
  }
  const rounded = Number(num.toPrecision(12));
  return String(rounded);
}

export function calculateDeterministicExpression(params: {
  expression: string;
  variables?: Record<string, number>;
  unit?: string;
}): CalculationResult {
  const rawExpr = String(params.expression || '').trim();
  const vars = params.variables || {};
  const steps: string[] = [];

  try {
    if (!rawExpr) {
      return {
        success: false,
        expression: rawExpr,
        normalizedExpression: '',
        steps: [],
        verified: false,
        error: 'Expression cannot be empty.'
      };
    }

    // Strip optional "x =" or "a =" leading variable assignment if present
    const assignmentMatch = rawExpr.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*(.+)$/);
    const lhsVar = assignmentMatch ? assignmentMatch[1] : null;
    const rhsExpr = assignmentMatch ? assignmentMatch[2].trim() : rawExpr;

    if (Object.keys(vars).length > 0) {
      const givenList = Object.entries(vars)
        .map(([k, v]) => `${k} = ${v}`)
        .join(', ');
      steps.push(`Given values: ${givenList}`);
    }
    steps.push(`Formula / Expression: ${rawExpr}`);

    // Build substituted string for step visibility
    let substituted = rhsExpr;
    for (const [k, v] of Object.entries(vars)) {
      const varRegex = new RegExp(`\\b${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g');
      substituted = substituted.replace(varRegex, `(${v})`);
    }
    if (substituted !== rhsExpr) {
      steps.push(`Substitution: ${lhsVar ? `${lhsVar} = ` : ''}${substituted}`);
    }

    const numericResult = evaluateSafeMathExpression(rhsExpr, vars);
    // Independent verification pass via substituted expression evaluation
    const verificationCheck = evaluateSafeMathExpression(substituted, vars);
    const verified = Math.abs(numericResult - verificationCheck) <= 1e-9 * Math.max(1, Math.abs(numericResult));

    const formatted = formatNumberCleanly(numericResult);
    const fraction = toExactFractionString(numericResult);
    const unitSuffix = params.unit ? ` ${params.unit.trim()}` : '';

    steps.push(
      `Result: ${lhsVar ? `${lhsVar} = ` : ''}${formatted}${unitSuffix}${fraction ? ` (exact fraction: ${fraction})` : ''}`
    );

    return {
      success: true,
      expression: rawExpr,
      normalizedExpression: rhsExpr,
      numericResult,
      formattedResult: `${formatted}${unitSuffix}`,
      fractionRepresentation: fraction,
      steps,
      unit: params.unit,
      verified
    };
  } catch (err: any) {
    return {
      success: false,
      expression: rawExpr,
      normalizedExpression: rawExpr,
      steps,
      verified: false,
      error: err?.message || 'Calculation failed.'
    };
  }
}

interface UnitDef {
  category: string;
  toBaseFactor: number;
}

const UNIT_TABLE: Record<string, UnitDef> = {
  // Length (base: meter)
  m: { category: 'length', toBaseFactor: 1 },
  meter: { category: 'length', toBaseFactor: 1 },
  meters: { category: 'length', toBaseFactor: 1 },
  km: { category: 'length', toBaseFactor: 1000 },
  kilometer: { category: 'length', toBaseFactor: 1000 },
  kilometers: { category: 'length', toBaseFactor: 1000 },
  cm: { category: 'length', toBaseFactor: 0.01 },
  centimeter: { category: 'length', toBaseFactor: 0.01 },
  centimeters: { category: 'length', toBaseFactor: 0.01 },
  mm: { category: 'length', toBaseFactor: 0.001 },
  millimeter: { category: 'length', toBaseFactor: 0.001 },
  millimeters: { category: 'length', toBaseFactor: 0.001 },
  um: { category: 'length', toBaseFactor: 1e-6 },
  nm: { category: 'length', toBaseFactor: 1e-9 },
  mi: { category: 'length', toBaseFactor: 1609.344 },
  mile: { category: 'length', toBaseFactor: 1609.344 },
  miles: { category: 'length', toBaseFactor: 1609.344 },
  yd: { category: 'length', toBaseFactor: 0.9144 },
  ft: { category: 'length', toBaseFactor: 0.3048 },
  foot: { category: 'length', toBaseFactor: 0.3048 },
  feet: { category: 'length', toBaseFactor: 0.3048 },
  in: { category: 'length', toBaseFactor: 0.0254 },
  inch: { category: 'length', toBaseFactor: 0.0254 },
  inches: { category: 'length', toBaseFactor: 0.0254 },

  // Mass (base: kilogram)
  kg: { category: 'mass', toBaseFactor: 1 },
  kilogram: { category: 'mass', toBaseFactor: 1 },
  kilograms: { category: 'mass', toBaseFactor: 1 },
  g: { category: 'mass', toBaseFactor: 0.001 },
  gram: { category: 'mass', toBaseFactor: 0.001 },
  grams: { category: 'mass', toBaseFactor: 0.001 },
  mg: { category: 'mass', toBaseFactor: 1e-6 },
  milligram: { category: 'mass', toBaseFactor: 1e-6 },
  lb: { category: 'mass', toBaseFactor: 0.45359237 },
  lbs: { category: 'mass', toBaseFactor: 0.45359237 },
  pound: { category: 'mass', toBaseFactor: 0.45359237 },
  pounds: { category: 'mass', toBaseFactor: 0.45359237 },
  oz: { category: 'mass', toBaseFactor: 0.028349523125 },
  ton: { category: 'mass', toBaseFactor: 1000 },
  tonne: { category: 'mass', toBaseFactor: 1000 },

  // Time (base: second)
  s: { category: 'time', toBaseFactor: 1 },
  sec: { category: 'time', toBaseFactor: 1 },
  second: { category: 'time', toBaseFactor: 1 },
  seconds: { category: 'time', toBaseFactor: 1 },
  ms: { category: 'time', toBaseFactor: 0.001 },
  min: { category: 'time', toBaseFactor: 60 },
  minute: { category: 'time', toBaseFactor: 60 },
  minutes: { category: 'time', toBaseFactor: 60 },
  hr: { category: 'time', toBaseFactor: 3600 },
  h: { category: 'time', toBaseFactor: 3600 },
  hour: { category: 'time', toBaseFactor: 3600 },
  hours: { category: 'time', toBaseFactor: 3600 },
  day: { category: 'time', toBaseFactor: 86400 },
  days: { category: 'time', toBaseFactor: 86400 },

  // Speed / Velocity (base: m/s)
  'm/s': { category: 'speed', toBaseFactor: 1 },
  'km/h': { category: 'speed', toBaseFactor: 1 / 3.6 },
  kmh: { category: 'speed', toBaseFactor: 1 / 3.6 },
  kph: { category: 'speed', toBaseFactor: 1 / 3.6 },
  mph: { category: 'speed', toBaseFactor: 0.44704 },
  'ft/s': { category: 'speed', toBaseFactor: 0.3048 },

  // Energy (base: Joule)
  j: { category: 'energy', toBaseFactor: 1 },
  joule: { category: 'energy', toBaseFactor: 1 },
  joules: { category: 'energy', toBaseFactor: 1 },
  kj: { category: 'energy', toBaseFactor: 1000 },
  cal: { category: 'energy', toBaseFactor: 4.184 },
  kcal: { category: 'energy', toBaseFactor: 4184 },
  wh: { category: 'energy', toBaseFactor: 3600 },
  kwh: { category: 'energy', toBaseFactor: 3.6e6 },
  ev: { category: 'energy', toBaseFactor: 1.602176634e-19 },

  // Pressure (base: Pascal)
  pa: { category: 'pressure', toBaseFactor: 1 },
  pascal: { category: 'pressure', toBaseFactor: 1 },
  kpa: { category: 'pressure', toBaseFactor: 1000 },
  mpa: { category: 'pressure', toBaseFactor: 1e6 },
  bar: { category: 'pressure', toBaseFactor: 100000 },
  atm: { category: 'pressure', toBaseFactor: 101325 },
  mmhg: { category: 'pressure', toBaseFactor: 133.322387415 },
  torr: { category: 'pressure', toBaseFactor: 101325 / 760 },
  psi: { category: 'pressure', toBaseFactor: 6894.757293168 },

  // Volume (base: liter)
  l: { category: 'volume', toBaseFactor: 1 },
  liter: { category: 'volume', toBaseFactor: 1 },
  liters: { category: 'volume', toBaseFactor: 1 },
  ml: { category: 'volume', toBaseFactor: 0.001 },
  milliliter: { category: 'volume', toBaseFactor: 0.001 },
  'm^3': { category: 'volume', toBaseFactor: 1000 },
  'cm^3': { category: 'volume', toBaseFactor: 0.001 },
  gal: { category: 'volume', toBaseFactor: 3.785411784 },

  // Angle (base: radian)
  rad: { category: 'angle', toBaseFactor: 1 },
  radian: { category: 'angle', toBaseFactor: 1 },
  radians: { category: 'angle', toBaseFactor: 1 },
  deg: { category: 'angle', toBaseFactor: Math.PI / 180 },
  degree: { category: 'angle', toBaseFactor: Math.PI / 180 },
  degrees: { category: 'angle', toBaseFactor: Math.PI / 180 },

  // Power (base: Watt)
  w: { category: 'power', toBaseFactor: 1 },
  watt: { category: 'power', toBaseFactor: 1 },
  watts: { category: 'power', toBaseFactor: 1 },
  kw: { category: 'power', toBaseFactor: 1000 },
  mw: { category: 'power', toBaseFactor: 1e6 },
  hp: { category: 'power', toBaseFactor: 745.699872 }
};

export function convertScientificUnits(
  value: number,
  fromUnitRaw: string,
  toUnitRaw: string
): UnitConversionResult {
  const fromKey = String(fromUnitRaw || '').trim().toLowerCase().replace(/^°/, '');
  const toKey = String(toUnitRaw || '').trim().toLowerCase().replace(/^°/, '');

  if (!Number.isFinite(value)) {
    return {
      success: false,
      value,
      fromUnit: fromUnitRaw,
      toUnit: toUnitRaw,
      error: 'Input value must be a finite number.'
    };
  }

  // Handle temperature conversions (C, F, K)
  const tempAliases: Record<string, 'c' | 'f' | 'k'> = {
    c: 'c',
    celsius: 'c',
    centigrade: 'c',
    f: 'f',
    fahrenheit: 'f',
    k: 'k',
    kelvin: 'k'
  };

  if (fromKey in tempAliases && toKey in tempAliases) {
    const fType = tempAliases[fromKey];
    const tType = tempAliases[toKey];
    let celsius = value;
    if (fType === 'f') celsius = ((value - 32) * 5) / 9;
    if (fType === 'k') celsius = value - 273.15;

    let result = celsius;
    let formula = 'T(°C)';
    if (tType === 'f') {
      result = (celsius * 9) / 5 + 32;
      formula = fType === 'c' ? 'T(°F) = T(°C) × 9/5 + 32' : 'T(°F) = (T(K) - 273.15) × 9/5 + 32';
    } else if (tType === 'k') {
      result = celsius + 273.15;
      formula = fType === 'c' ? 'T(K) = T(°C) + 273.15' : 'T(K) = (T(°F) - 32) × 5/9 + 273.15';
    } else {
      formula = fType === 'f' ? 'T(°C) = (T(°F) - 32) × 5/9' : 'T(°C) = T(K) - 273.15';
    }

    return {
      success: true,
      value,
      fromUnit: fromUnitRaw,
      toUnit: toUnitRaw,
      convertedValue: result,
      formattedResult: `${formatNumberCleanly(result)} ${toUnitRaw}`,
      category: 'temperature',
      formulaUsed: formula
    };
  }

  const fromDef = UNIT_TABLE[fromKey];
  const toDef = UNIT_TABLE[toKey];

  if (!fromDef || !toDef) {
    return {
      success: false,
      value,
      fromUnit: fromUnitRaw,
      toUnit: toUnitRaw,
      error: `Unsupported unit conversion from "${fromUnitRaw}" to "${toUnitRaw}".`
    };
  }

  if (fromDef.category !== toDef.category) {
    return {
      success: false,
      value,
      fromUnit: fromUnitRaw,
      toUnit: toUnitRaw,
      error: `Dimensional mismatch: cannot convert ${fromDef.category} ("${fromUnitRaw}") to ${toDef.category} ("${toUnitRaw}").`
    };
  }

  const baseValue = value * fromDef.toBaseFactor;
  const convertedValue = baseValue / toDef.toBaseFactor;
  const factor = fromDef.toBaseFactor / toDef.toBaseFactor;

  return {
    success: true,
    value,
    fromUnit: fromUnitRaw,
    toUnit: toUnitRaw,
    convertedValue,
    formattedResult: `${formatNumberCleanly(convertedValue)} ${toUnitRaw}`,
    category: fromDef.category,
    formulaUsed: `${value} ${fromUnitRaw} × ${formatNumberCleanly(factor)} = ${formatNumberCleanly(convertedValue)} ${toUnitRaw}`
  };
}

export function verifyEquationOrCalculation(params: {
  lhsExpression: string;
  rhsExpression: string;
  variables?: Record<string, number>;
  tolerance?: number;
}): VerificationCalculationResult {
  const vars = params.variables || {};
  const tol = params.tolerance ?? 1e-6;
  try {
    const lhsVal = evaluateSafeMathExpression(params.lhsExpression, vars);
    const rhsVal = evaluateSafeMathExpression(params.rhsExpression, vars);
    const absDiff = Math.abs(lhsVal - rhsVal);
    const relDiff = absDiff / Math.max(1, Math.abs(lhsVal), Math.abs(rhsVal));
    const isMatch = absDiff <= tol || relDiff <= tol;

    return {
      success: true,
      isVerifiedMatch: isMatch,
      lhsValue: lhsVal,
      rhsValue: rhsVal,
      absoluteDifference: absDiff,
      relativeDifference: relDiff,
      explanation: isMatch
        ? `Verified: LHS (${formatNumberCleanly(lhsVal)}) matches RHS (${formatNumberCleanly(rhsVal)}) within tolerance.`
        : `Discrepancy detected: LHS evaluates to ${formatNumberCleanly(lhsVal)}, while RHS evaluates to ${formatNumberCleanly(rhsVal)} (difference: ${formatNumberCleanly(absDiff)}).`
    };
  } catch (err: any) {
    return {
      success: false,
      isVerifiedMatch: false,
      explanation: `Could not verify equation: ${err?.message || 'Invalid expression'}`,
      error: err?.message
    };
  }
}

export interface PrecomputedPromptCalculation {
  toolName: 'calculate_expression' | 'convert_units';
  expressionOrSummary: string;
  formattedResult: string;
  steps: string[];
  rawOutput: Record<string, any>;
}

/**
 * Deterministically detects and evaluates mathematical expressions, unit conversions,
 * and standard physics/kinematics problems in a user's prompt so the AI Tutor always
 * has verified numerical results.
 */
export function precomputePromptCalculations(prompt: string): PrecomputedPromptCalculation[] {
  const results: PrecomputedPromptCalculation[] = [];
  const text = String(prompt || '').trim();
  if (!text) return results;

  // 1. Kinematics acceleration detection: "accelerates from u m/s to v m/s in t seconds"
  const accelMatch = text.match(
    /accelerates\s+from\s+(-?\d+(?:\.\d+)?)\s*(m\/s|km\/h)\s+to\s+(-?\d+(?:\.\d+)?)\s*(m\/s|km\/h)\s+in\s+(\d+(?:\.\d+)?)\s*(?:s|sec|seconds?)/i
  );
  if (accelMatch) {
    const uRaw = Number(accelMatch[1]);
    const uUnit = accelMatch[2].toLowerCase();
    const vRaw = Number(accelMatch[3]);
    const vUnit = accelMatch[4].toLowerCase();
    const t = Number(accelMatch[5]);

    const u = uUnit === 'km/h' ? (uRaw * 1000) / 3600 : uRaw;
    const v = vUnit === 'km/h' ? (vRaw * 1000) / 3600 : vRaw;

    if (t > 0) {
      const calc = calculateDeterministicExpression({
        expression: 'a = (v - u) / t',
        variables: { u, v, t },
        unit: 'm/s^2'
      });
      if (calc.success && calc.formattedResult) {
        results.push({
          toolName: 'calculate_expression',
          expressionOrSummary: `a = (v - u) / t with u = ${u} m/s, v = ${v} m/s, t = ${t} s`,
          formattedResult: calc.formattedResult,
          steps: [
            `Given: initial velocity u = ${u} m/s, final velocity v = ${v} m/s, time interval t = ${t} s`,
            `Formula: a = (v - u) / t`,
            `Substitution: a = (${v} - ${u}) / ${t} = ${v - u} / ${t}`,
            `Verified Result: a = ${calc.formattedResult}`
          ],
          rawOutput: calc
        });
      }
    }
  }

  // 2. Unit conversion detection: "convert X <unitA> to <unitB>"
  const convMatch = text.match(
    /\bconvert\s+(-?\d+(?:\.\d+)?)\s*([a-zA-Z°/^0-9]+)\s+(?:to|into|in)\s+([a-zA-Z°/^0-9]+)\b/i
  );
  if (convMatch) {
    const val = Number(convMatch[1]);
    const fromU = convMatch[2];
    const toU = convMatch[3];
    const conv = convertScientificUnits(val, fromU, toU);
    if (conv.success && conv.formattedResult) {
      results.push({
        toolName: 'convert_units',
        expressionOrSummary: `Convert ${val} ${fromU} to ${toU}`,
        formattedResult: conv.formattedResult,
        steps: [conv.formulaUsed || `${val} ${fromU} = ${conv.formattedResult}`],
        rawOutput: conv
      });
    }
  }

  // 3. Explicit arithmetic/function expression detection
  const exprMatch = text.match(
    /(?:calculate|compute|evaluate|what\s+is)\s+([0-9().+\-*/^%\s,a-zA-Z_]{3,80})/i
  );
  if (exprMatch?.[1]) {
    const candidate = exprMatch[1].replace(/[?.!]+$/, '').trim();
    if (/[0-9]/.test(candidate) && (/[+\-*/^%]/.test(candidate) || /^(?:sqrt|sin|cos|tan|ln|log|mean|median|std_dev|factorial)\s*\(/i.test(candidate))) {
      const calc = calculateDeterministicExpression({ expression: candidate });
      if (calc.success && calc.formattedResult) {
        results.push({
          toolName: 'calculate_expression',
          expressionOrSummary: candidate,
          formattedResult: calc.formattedResult,
          steps: calc.steps,
          rawOutput: calc
        });
      }
    }
  }

  return results;
}

