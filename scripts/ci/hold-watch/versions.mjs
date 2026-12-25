// Version and range reading for the hold watchers. Only stable versions and
// the range forms listed here are understood; anything else throws, so a
// watcher that meets a form it cannot read fails instead of guessing.

const STABLE = /^\d+(\.\d+){0,2}$/;
const PART = String.raw`(?:\d+|[xX*])`;
const COMPARATOR = new RegExp(String.raw`^(\^|~|>=|<=|>|<|=)?v?(${PART}(?:\.${PART}){0,2})$`);

/** The numeric parts of a stable version, or null for a prerelease or anything else. */
export function parseVersion(text) {
  const name = String(text ?? "").trim();
  if (!STABLE.test(name)) return null;
  const parts = name.split(".").map(Number);
  while (parts.length < 3) parts.push(0);
  return parts;
}

function mustParse(text) {
  const parts = parseVersion(text);
  if (!parts) throw new Error(`"${text}" is not a stable version.`);
  return parts;
}

function compareParts(a, b) {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  return 0;
}

/** Compares two stable versions: -1, 0 or 1. Throws when either is not one. */
export function compareVersions(a, b) {
  return compareParts(mustParse(a), mustParse(b));
}

/** The newest of the stable versions among `names`, or null when none is stable. */
export function newestStable(names) {
  let newest = null;
  for (const name of names) {
    if (parseVersion(name) && (newest === null || compareVersions(name, newest) > 0)) {
      newest = name;
    }
  }
  return newest;
}

// A comparator as a half-open interval [min, max) over version parts.
const NONE = [Infinity, 0, 0];

function interval(operator, partial, bareMeansCaret) {
  const given = partial.split(".").map((part) => (/^\d+$/.test(part) ? Number(part) : null));
  const cut = given.indexOf(null);
  const known = cut === -1 ? given : given.slice(0, cut);
  const floor = [known[0] ?? 0, known[1] ?? 0, known[2] ?? 0];
  // The first version past everything the partial version covers.
  const past = (() => {
    if (known.length === 0) return NONE;
    if (known.length === 1) return [floor[0] + 1, 0, 0];
    if (known.length === 2) return [floor[0], floor[1] + 1, 0];
    return [floor[0], floor[1], floor[2] + 1];
  })();
  const op = operator ?? (bareMeansCaret ? "^" : "=");

  switch (op) {
    case "=":
      return [floor, past];
    case ">=":
      return [floor, NONE];
    case ">":
      return [past, NONE];
    case "<":
      return [[0, 0, 0], floor];
    case "<=":
      return [[0, 0, 0], past];
    case "~":
      return [floor, known.length <= 1 ? past : [floor[0], floor[1] + 1, 0]];
    case "^": {
      if (known.length === 0) return [floor, NONE];
      const lead = floor.findIndex((part) => part !== 0);
      // ^0 and ^0.0 have no non-zero part: they cover what the partial covers.
      if (lead === -1 || lead >= known.length) return [floor, past];
      const max = [0, 0, 0];
      for (let i = 0; i < lead; i++) max[i] = floor[i];
      max[lead] = floor[lead] + 1;
      return [floor, max];
    }
    default:
      throw new Error(`Unknown range operator "${op}".`);
  }
}

function within(version, [min, max]) {
  return compareParts(version, min) >= 0 && compareParts(version, max) < 0;
}

function comparators(set, range, bareMeansCaret) {
  return set.map((text) => {
    const match = COMPARATOR.exec(text);
    if (!match) throw new Error(`Cannot read the range "${range}": "${text}" is not a known form.`);
    return interval(match[1], match[2], bareMeansCaret);
  });
}

/**
 * Whether a stable version is inside an npm range: `||`, spaces for "and",
 * `^`, `~`, `>=`, `>`, `<`, `<=`, `=`, bare and partial versions, `x` and `*`.
 */
export function satisfies(version, range) {
  const parts = mustParse(version);
  const text = String(range ?? "").trim();
  return text.split("||").some((alternative) => {
    const set = alternative
      .trim()
      .replace(/(\^|~|>=|<=|>|<|=)\s+/g, "$1")
      .split(/\s+/)
      .filter(Boolean);
    if (set.length === 0) return true;
    return comparators(set, text, false).every((bounds) => within(parts, bounds));
  });
}

/**
 * Whether a stable version meets a Cargo requirement: comma for "and", and a
 * bare version means caret.
 */
export function satisfiesCargo(version, requirement) {
  const parts = mustParse(version);
  const text = String(requirement ?? "").trim();
  const set = text.split(",").map((part) => part.replace(/\s+/g, ""));
  if (set.some((part) => part === "")) {
    throw new Error(`Cannot read the Cargo requirement "${requirement}".`);
  }
  return comparators(set, text, true).every((bounds) => within(parts, bounds));
}
