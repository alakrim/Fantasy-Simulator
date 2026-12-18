// Probability detection and plain-English readouts for tuning parameters.
// Pure display helpers: never modifies simulation rules or values.

const PROB_ID_OR_LABEL = /\b(chance|odds|rate|share|prob|probability|risk|likelihood|frequency)\b|%|permille|\bin\s+\d+\b/i;

/**
 * Returns the probability scale for a parameter if it represents a chance, rate or share,
 * or null if it is a plain count / duration / modifier.
 *
 * Recognized scales:
 *   { kind: 'percent', base: 100 }        -> unit === '%'
 *   { kind: 'permille', base: 1000 }      -> unit === 'permille' or 'in 1000' or '‰'
 *   { kind: 'ratio', base: N }            -> unit or label mentions 'in N' (e.g. 'in 20')
 *   { kind: 'multiplier', base: 100 }     -> unit === 'x100' or label contains '(x100)'
 */
export function detectProbabilityScale(id, param) {
  const unit = String(param?.unit ?? '').trim();
  const label = String(param?.label ?? '');
  const unitLower = unit.toLowerCase();

  if (unitLower === '%') {
    return { kind: 'percent', base: 100 };
  }
  if (unitLower === 'permille' || unitLower === '‰' || unitLower === 'in 1000' || unitLower === '/1000') {
    return { kind: 'permille', base: 1000 };
  }

  const unitInMatch = /^in\s+(\d+)$/i.exec(unitLower) || /^\/\s*(\d+)$/.exec(unitLower);
  if (unitInMatch) {
    const base = Number(unitInMatch[1]);
    if (base > 0) return { kind: 'ratio', base };
  }

  // Labels like "Chance of a mishap (in 20)" where value is out of N (not "per +1 in 20").
  if (!/per\s+[+-]?\d+\s+in\s+\d+/i.test(label)) {
    const labelInMatch = /\(\s*in\s+(\d+)\s*\)/i.exec(label);
    if (labelInMatch) {
      const base = Number(labelInMatch[1]);
      if (base > 0 && param.max <= base) return { kind: 'ratio', base };
    }
  }

  if (unitLower === 'x100' || /\(\s*x100\s*\)/i.test(label)) {
    return { kind: 'multiplier', base: 100 };
  }

  // Fallback: percent mentioned in label with 0..100 range.
  if (/\(percent\)|%\)/i.test(label) && param.min >= 0 && param.max <= 100) {
    return { kind: 'percent', base: 100 };
  }

  return null;
}

export function isProbabilityParam(id, param) {
  const scale = detectProbabilityScale(id, param);
  if (scale && scale.kind !== 'multiplier') return true;
  if (param?.unit && /%/.test(param.unit)) return true;
  return PROB_ID_OR_LABEL.test(`${id} ${param?.label ?? ''}`);
}

function formatOddsOneIn(fraction) {
  if (fraction <= 0) return 'never';
  if (fraction >= 1) return 'always';
  const denom = 1 / fraction;
  if (denom < 1.5) return 'almost always';
  if (denom < 10) return `~1 in ${denom.toFixed(1).replace(/\.0$/, '')}`;
  return `~1 in ${Math.round(denom).toLocaleString()}`;
}

function formatPct(pct) {
  if (pct === 0) return '0%';
  if (Math.abs(pct) >= 10) return `${Number(pct.toFixed(1))}%`;
  if (Math.abs(pct) >= 1) return `${Number(pct.toFixed(2))}%`;
  return `${Number(pct.toFixed(2))}%`;
}

/**
 * Formats a concise human-readable readout for probability and multiplier parameters,
 * e.g. "0.6% · ~1 in 167" for 6 permille, or "15% · 3 in 20" for 3 (in 20).
 * Returns null if the raw value already speaks for itself.
 */
export function formatProbabilityReadout(id, param, value) {
  const scale = detectProbabilityScale(id, param);
  if (!scale || !Number.isFinite(value)) return null;

  if (scale.kind === 'multiplier') {
    return `${(value / 100).toFixed(2)}×`;
  }

  if (scale.kind === 'permille') {
    const pct = value / 10;
    const frac = value / 1000;
    if (value < 0) return `${formatPct(pct)}`;
    if (value === 0) return '0% (never)';
    if (value >= 1000) return `${formatPct(pct)} (always)`;
    return `${formatPct(pct)} · ${formatOddsOneIn(frac)}`;
  }

  if (scale.kind === 'ratio') {
    const pct = (value / scale.base) * 100;
    if (value <= 0) return `0% (0 in ${scale.base})`;
    if (value >= scale.base) return `100% (${value} in ${scale.base})`;
    return `${formatPct(pct)} · ${value} in ${scale.base}`;
  }

  if (scale.kind === 'percent') {
    const label = String(param?.label ?? '');
    // Only show "1 in X" odds when it's actually a chance/share/rate in 0..100.
    if (value < 0 || value > 100) return `${value}%`;
    if (/\b(chance|share|risk|rate|odds|gifted)\b/i.test(`${id} ${label}`)) {
      if (value === 0) return '0% (never)';
      if (value === 100) return '100% (always)';
      return `${value}% · ${formatOddsOneIn(value / 100)}`;
    }
    return `${value}%`;
  }

  return null;
}

/**
 * Detects whether a parameter group is a percentage distribution whose saved values
 * sum to 100% (for example skill.json `gift.depth.1`..`gift.depth.5`), so the UI can show
 * a live sum badge as sliders move.
 */
export function computeShareGroupSum(file, groupIds, getEffectiveValue) {
  if (!groupIds || groupIds.length < 2) return null;
  let savedSum = 0;
  let currentSum = 0;
  for (const id of groupIds) {
    const p = file.params[id];
    if (!p || p.unit !== '%' || p.min < 0 || p.max > 100) return null;
    savedSum += p.value;
    currentSum += getEffectiveValue(id);
  }
  if (savedSum !== 100) return null;
  return {
    savedSum,
    currentSum,
    balanced: currentSum === 100,
  };
}
