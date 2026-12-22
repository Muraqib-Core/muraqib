/**
 * What the SQL injection analysis knows about a JavaScript value: whether request input can decide its text, how its
 * text starts, and what is inside it when it is an array or an object. Values are immutable; a change makes a new one.
 */

/** Where request input came from and how it travelled. */
export interface Taint {
  /** The expression that read it, such as `req.query.id`. */
  readonly source: string;
  /** 1-based line of that expression. */
  readonly line: number;
  /** Variables it went through, in order. */
  readonly via: readonly string[];
  /** Name of a function that was not followed and may have changed it. */
  readonly through?: string | undefined;
  /** Functions of the file it went through, in order: `find()` called on line 4. */
  readonly calls?: ReadonlyArray<{ readonly name: string; readonly line: number }> | undefined;
  /** Set only while a function summary is computed: the parameter this marker stands for. Never part of a finding. */
  readonly param?: number | undefined;
}

/** Roles of special objects. */
export type ValueKind = "request" | "context" | "queryBuilder" | "database";

/** What a check proved: reading `path` (a variable or a property) gives `value` from now on. */
export interface Proof {
  readonly path: string;
  readonly value: Value;
}

/** What a condition proves when it is true, and when it is false. */
export interface Refinement {
  readonly whenTrue: readonly Proof[];
  readonly whenFalse: readonly Proof[];
}

/** An abstract value. Every field is optional: an empty value is "unknown, but not request input". */
export interface Value {
  /** Set when request input can decide the text of the value. */
  readonly taint?: Taint | undefined;
  /** The text the value starts with, when known. */
  readonly lead?: string | undefined;
  /** Whether `lead` is the whole text. */
  readonly exact?: boolean | undefined;
  /** Whether literal text and request input were joined. */
  readonly composed?: boolean | undefined;
  /** The SQL quote that is open at the end of the text. */
  readonly quote?: string | undefined;
  /** The quotes between which the request input in this value is harmless, because it cannot contain or end them. */
  readonly safeIn?: string | undefined;
  /** The elements of an array or set, joined into one value. */
  readonly elements?: Value | undefined;
  /** The known properties of an object. */
  readonly props?: ReadonlyMap<string, Value> | undefined;
  readonly kind?: ValueKind | undefined;
  /** A regular expression literal. */
  readonly regex?: { readonly source: string; readonly flags: string } | undefined;
  /** For an instance of a class declared in the file (`new Repo()`): the number of the variable that holds the class. */
  readonly classId?: number | undefined;
  /** What a stored condition proves (`const ok = ALLOWED.includes(x)`). */
  readonly refinement?: Refinement | undefined;
}

/** A value nothing is known about, except that it is not request input. */
export const UNKNOWN: Value = {};

const MAX_LEAD = 20_000;
const MAX_VIA = 5;
/** The start of a SQL statement, after blanks, an opening parenthesis and SQL comments. */
const SQL_START = /^(?:\s|\(|--[^\n]*\n|\/\*[^*]*\*\/)*(?:select|insert\s+(?:or\s+\w+\s+)?into|update|delete\s+from|with|drop|truncate|alter|create|replace\s+into|merge|call|explain|pragma|grant|revoke|set)\s/i;

/** Whether text starts like a SQL statement. */
export function startsLikeSql(text: string | undefined): boolean {
  return text !== undefined && SQL_START.test(text);
}

/** A value whose whole text is known. */
export function literal(text: string): Value {
  return { lead: text.slice(0, MAX_LEAD), exact: text.length <= MAX_LEAD, quote: openQuoteAfter(text, undefined) };
}

/** Request input found anywhere in a value: its text, its elements or its properties. */
export function anyTaint(value: Value): Taint | undefined {
  if (value.taint !== undefined) return value.taint;
  if (value.elements !== undefined) return anyTaint(value.elements);
  for (const prop of value.props?.values() ?? []) {
    const taint = anyTaint(prop);
    if (taint !== undefined) return taint;
  }
  return undefined;
}

/** Request input that shows up when the value is turned into text (an array joins its elements; an object does not). */
export function textTaint(value: Value): Taint | undefined {
  return value.taint ?? (value.elements === undefined ? undefined : textTaint(value.elements));
}

/** Every character that can enclose a string or a name in SQL. */
export const ALL_QUOTES = "'\"`";

/** The quote that is still open after `text`, when `open` was open before it. A doubled quote closes and opens again. */
function openQuoteAfter(text: string, open: string | undefined): string | undefined {
  let current = open;
  for (const ch of text) {
    if (current === ch) current = undefined;
    else if (current === undefined && ALL_QUOTES.includes(ch)) current = ch;
  }
  return current;
}

/** The quotes between which a value cannot end the quoted text. */
function safeQuotes(value: Value): string {
  if (textTaint(value) !== undefined) return value.safeIn ?? "";
  if (value.exact !== true) return ALL_QUOTES;
  const text = value.lead ?? "";
  return text.includes("\\") ? "" : [...ALL_QUOTES].filter((quote) => !text.includes(quote)).join("");
}

const commonQuotes = (a: Value, b: Value): string => [...safeQuotes(a)].filter((quote) => safeQuotes(b).includes(quote)).join("");
const isEmptyText = (value: Value): boolean => value.exact === true && value.lead === "";

/** The quote that is open at the end of `a` followed by `b`; text that is not known is taken to be balanced. */
function quoteAfter(a: Value, b: Value): string | undefined {
  if (b.exact === true) return openQuoteAfter(b.lead ?? "", a.quote);
  if (b.quote === undefined) return a.quote;
  return a.quote === undefined ? b.quote : undefined;
}

/**
 * The text of `a` followed by the text of `b`. Request input that cannot end the quoted text it is put into
 * (`"name = '" + checked + "'"`) is data there, not SQL, and is dropped.
 */
export function concat(a: Value, b: Value): Value {
  if (isEmptyText(a) && b.elements === undefined) return b;
  if (isEmptyText(b) && a.elements === undefined) return a;
  const isEnclosed = a.quote !== undefined && b.safeIn?.includes(a.quote) === true;
  const taint = textTaint(a) ?? (isEnclosed ? undefined : textTaint(b));
  const hasText = (value: Value): boolean => (value.lead ?? "") !== "" || value.composed === true;
  return {
    taint,
    lead: a.exact === true ? ((a.lead ?? "") + (b.lead ?? "")).slice(0, MAX_LEAD) : a.lead,
    exact: a.exact === true && b.exact === true && (a.lead ?? "").length + (b.lead ?? "").length <= MAX_LEAD,
    composed: taint !== undefined && (hasText(a) || hasText(b)),
    quote: quoteAfter(a, b),
    safeIn: taint === undefined ? undefined : commonQuotes(a, b),
  };
}

function joinProps(a: Value["props"], b: Value["props"]): Value["props"] {
  if (a === undefined || b === undefined) return a ?? b;
  const merged = new Map(a);
  for (const [name, value] of b) {
    const other = merged.get(name);
    merged.set(name, other === undefined ? value : join(other, value));
  }
  return merged;
}

/** A value that may be either `a` or `b`: request input in one of them is enough. */
export function join(a: Value, b: Value): Value {
  if (a === b) return a;
  const elements = a.elements !== undefined && b.elements !== undefined ? join(a.elements, b.elements) : (a.elements ?? b.elements);
  return {
    taint: a.taint ?? b.taint,
    lead: startsLikeSql(b.lead) && !startsLikeSql(a.lead) ? b.lead : (a.lead ?? b.lead),
    exact: a.exact === true && b.exact === true && a.lead === b.lead,
    composed: a.composed === true || b.composed === true,
    quote: a.quote === b.quote ? a.quote : undefined,
    safeIn: commonQuotes(a, b),
    elements,
    props: joinProps(a.props, b.props),
    kind: a.kind ?? b.kind,
    classId: a.classId === b.classId ? a.classId : undefined,
  };
}

/** The join of a list of values ({@link UNKNOWN} for an empty list). */
export function joinAll(values: readonly Value[]): Value {
  return values.length === 0 ? UNKNOWN : values.reduce(join);
}

/** Any one of the things inside a collection: what `list[i]` or `MAP[key]` can return. */
export function member(value: Value): Value {
  if (value.taint !== undefined) return { taint: value.taint };
  return joinAll([...(value.elements === undefined ? [] : [value.elements]), ...(value.props?.values() ?? [])]);
}

/** The same value after it was stored in the variable `name`. */
export function storedIn(value: Value, name: string): Value {
  const { taint } = value;
  if (taint === undefined || taint.via.at(-1) === name || taint.via.length >= MAX_VIA) return value;
  return { ...value, taint: { ...taint, via: [...taint.via, name] } };
}
