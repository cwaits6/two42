// How a request is matched to a recording: the method, the path and the
// decoded query, with the query's keys in any order and the operands of an
// OData `and` or `or` in any order. Everything else is compared exactly, so a
// renamed field, a different id or a new clause is a different request.

function splitTopLevel(text, word) {
  const parts = [];
  let depth = 0;
  let quoted = false;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "'") quoted = !quoted;
    else if (!quoted && c === "(") depth++;
    else if (!quoted && c === ")") depth--;
    else if (!quoted && depth === 0 && text.startsWith(` ${word} `, i)) {
      parts.push(text.slice(start, i));
      start = i + word.length + 2;
      i = start - 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map((part) => part.trim());
}

/** Whether the opening parenthesis at the start closes at the very end. */
function wrapped(text) {
  if (!text.startsWith("(") || !text.endsWith(")")) return false;
  let depth = 0;
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "'") quoted = !quoted;
    else if (!quoted && c === "(") depth++;
    else if (!quoted && c === ")" && --depth === 0) return i === text.length - 1;
  }
  return false;
}

/** An OData filter with every `and` and `or` list sorted, so two orders of the same clauses are equal. */
export function canonicalFilter(filter) {
  let text = filter.trim();
  while (wrapped(text)) text = text.slice(1, -1).trim();
  // `or` binds loosest, so it is split first: `a and b or c` is not `a and (b or c)`.
  for (const word of ["or", "and"]) {
    const parts = splitTopLevel(text, word);
    if (parts.length > 1) return `(${parts.map(canonicalFilter).sort().join(` ${word} `)})`;
  }
  return text;
}

/** One string for a request's query, equal for two queries that ask the same thing. */
export function canonicalQuery(query) {
  const entries = Object.entries(query).map(([name, value]) => [name, name === "$filter" ? canonicalFilter(String(value)) : String(value)]);
  entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return JSON.stringify(entries);
}

/** The key a request and a recording are compared by. */
export function requestKey({ method, path, query }) {
  return `${method.toUpperCase()} ${path} ${canonicalQuery(query)}`;
}

/** The method, path and query as one line for a log or a failure message; never a header. */
export function describeRequest({ method, path, query }) {
  const text = Object.entries(query)
    .map(([name, value]) => `${name}=${value}`)
    .join("&");
  return `${method.toUpperCase()} ${path}${text ? `?${text}` : ""}`;
}
