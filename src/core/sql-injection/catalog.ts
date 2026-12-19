/**
 * The names the SQL injection analysis knows: where request input is read, which calls run SQL text, and which calls
 * make a value safe. They come from the public APIs of Express, Koa, Fastify, Hono, NestJS and Next.js, and of pg,
 * mysql2, better-sqlite3, sqlite3, Knex, Sequelize, TypeORM, Prisma, Drizzle and postgres.js.
 */

import type { ValueKind } from "./values.js";

/** Properties and methods of a request object that return what the client sent. */
const REQUEST_MEMBERS: ReadonlySet<string> = new Set([
  "query", "body", "params", "headers", "cookies", "signedCookies", "url", "originalUrl", "rawBody", "rawHeaders", "path", "hostname", "host",
  "querystring", "search", "href", "file", "files", "nextUrl", "searchParams", "get", "header", "param", "json", "text", "formData", "queries", "parseBody", "valid",
]);
/** On a Koa or Hono context these belong to the response. */
const RESPONSE_MEMBERS_OF_CONTEXT: ReadonlySet<string> = new Set(["body", "json", "text", "header"]);

/** What reading `name` from a request or context object gives. */
export function requestMember(kind: "request" | "context", name: string): "input" | "request" | undefined {
  if (name === "req" || name === "request") return "request";
  if (!REQUEST_MEMBERS.has(name)) return undefined;
  return kind === "context" && RESPONSE_MEMBERS_OF_CONTEXT.has(name) ? undefined : "input";
}

const REQUEST_NAMES = /^_?(?:req|request)$/;
const CONTEXT_NAMES = /^_?(?:ctx|context|c)$/;
const REQUEST_TYPES = /^(?:Request|FastifyRequest|NextRequest|NextApiRequest|IncomingMessage|HonoRequest)$/;
const CONTEXT_TYPES = /^(?:Context|ParameterizedContext|RouterContext|KoaContext)$/;
/** Next.js hands these to a server action or a page. */
const INPUT_PARAMETER = /^(?:formData|searchParams)$/;

/** The role of a function parameter, from its name and the name of its type. */
export function parameterRole(name: string, type: string | undefined): "request" | "context" | "input" | undefined {
  if (type !== undefined && REQUEST_TYPES.test(type)) return "request";
  if (type !== undefined && CONTEXT_TYPES.test(type)) return "context";
  if (type === "FormData" || INPUT_PARAMETER.test(name)) return "input";
  if (REQUEST_NAMES.test(name)) return "request";
  return CONTEXT_NAMES.test(name) ? "context" : undefined;
}

/** NestJS parameter decorators that inject request input, and those that inject the request. */
export const INPUT_DECORATORS: ReadonlySet<string> = new Set(["Query", "Param", "Body", "Headers", "Cookies", "RawBody", "UploadedFile", "UploadedFiles"]);
export const REQUEST_DECORATORS: ReadonlySet<string> = new Set(["Req", "Request"]);
export const CONTEXT_DECORATORS: ReadonlySet<string> = new Set(["Ctx", "Context"]);
/** NestJS pipes that reject or convert anything but a number, a boolean, a UUID or an enum member. */
export const SAFE_PIPES: ReadonlySet<string> = new Set(["ParseIntPipe", "ParseFloatPipe", "ParseBoolPipe", "ParseUUIDPipe", "ParseEnumPipe", "ParseDatePipe"]);

/** `app.get("/x", handler)`: the receiver and method of a route registration. */
export const ROUTE_RECEIVER = /(?:app|router|server|route|routes|api|fastify)$/i;
export const ROUTE_METHODS: ReadonlySet<string> = new Set(["get", "post", "put", "patch", "delete", "del", "all", "use", "options", "head", "route"]);

/** Calls that run or embed their first argument as raw SQL whatever it is. */
const RAW_SQL_METHODS: ReadonlySet<string> = new Set([
  "$queryRawUnsafe", "$executeRawUnsafe", "whereRaw", "andWhereRaw", "orWhereRaw", "havingRaw", "orHavingRaw", "orderByRaw", "groupByRaw", "joinRaw", "fromRaw",
]);
/** The same, for methods whose name is only clear next to their receiver: `sql.raw`, `sql.unsafe`, `Prisma.raw`, `Sequelize.literal`. */
const RAW_SQL_QUALIFIED = /(?:^|\.)(?:sql\.(?:raw|unsafe)|Prisma\.raw|[sS]equelize\.literal)$/;
/** Methods that run a statement. Some names are common, so the argument must look like SQL or the receiver like a database. */
const STATEMENT_METHODS: ReadonlySet<string> = new Set(["query", "execute", "raw", "exec", "prepare", "run", "all", "get", "each"]);
/** The statement methods that keep their meaning on a receiver that is named like a database. */
const DATABASE_METHODS: ReadonlySet<string> = new Set(["query", "execute", "raw", "exec", "prepare"]);
const DATABASE_RECEIVER = /^_*(?:db|database|pool|client|conn|connection|knex|sequelize|dataSource|manager|entityManager|queryRunner|pg|mysql|sqlite|trx|tx|transaction|prisma)$|(?:Db|DB|Database|Pool|Connection|DataSource|QueryRunner|Knex|Prisma|Sequelize)$/;
/** Classes and functions of the database libraries that create a handle, whatever the variable is called. */
export const DATABASE_CLASSES: ReadonlySet<string> = new Set(["Sequelize", "PrismaClient", "Pool", "DataSource", "Database"]);
export const DATABASE_FACTORIES: ReadonlySet<string> = new Set(["knex", "drizzle", "createPool", "createConnection"]);
/** Methods of a handle that return another handle. */
export const HANDLE_METHODS: ReadonlySet<string> = new Set(["connect", "getConnection", "createQueryRunner", "promise"]);
/** Plain functions that projects wrap around a driver. */
export const STATEMENT_FUNCTIONS: ReadonlySet<string> = new Set(["query", "execute"]);
/** TypeORM query builder methods that take a raw SQL fragment first. */
const BUILDER_METHODS: ReadonlySet<string> = new Set([
  "where", "andWhere", "orWhere", "having", "andHaving", "orHaving", "orderBy", "addOrderBy", "groupBy", "addGroupBy", "select", "addSelect",
]);
/** Query builder methods that run the query and return rows, not the builder. */
export const BUILDER_RESULTS = /^(?:get(?!Query$)\w*|execute|stream|clone)$/;

/** How a method call uses its first argument. */
export type SinkUse = "raw" | "statement" | "database" | "builder";

/**
 * Tells how a method call uses its first argument as SQL.
 *
 * @param method - Method name
 * @param receiver - The receiver's source text, when it is a plain path such as `this.db`
 * @param kind - What the receiver is known to be
 * @returns `raw`: always SQL; `database`: a statement method on a database-like receiver; `statement`: SQL only when the
 *   text looks like it; `builder`: a raw fragment of a query builder; `undefined`: not a sink
 */
export function sinkUse(method: string, receiver: string | undefined, kind: ValueKind | undefined): SinkUse | undefined {
  if (RAW_SQL_METHODS.has(method) || RAW_SQL_QUALIFIED.test(`${receiver ?? ""}.${method}`)) return "raw";
  if (kind === "database" && method === "literal") return "raw";
  if (kind === "queryBuilder" && BUILDER_METHODS.has(method)) return "builder";
  if (!STATEMENT_METHODS.has(method)) return undefined;
  const last = receiver?.split(".").at(-1) ?? "";
  return DATABASE_METHODS.has(method) && (kind === "database" || DATABASE_RECEIVER.test(last)) ? "database" : "statement";
}

/** Properties that hold the statement in `query({ text, values })` and `query({ sql, values })`. */
export const STATEMENT_PROPERTIES: readonly string[] = ["text", "sql", "query"];

/** Tags that send interpolated values as bound parameters: `` sql`...` ``, `` Prisma.sql`...` ``, `` prisma.$queryRaw`...` ``. */
export const BINDING_TAG = /^(?:SQL|\$queryRaw|\$executeRaw|\w*[sS]ql)$/;

/** Functions whose result is a number, a boolean or `NaN`, so it cannot carry SQL. */
export const SCALAR_FUNCTIONS: ReadonlySet<string> = new Set(["Number", "parseInt", "parseFloat", "Boolean", "BigInt", "isNaN", "isFinite"]);
/** Functions that return an escaped value or a hex / base64 digest. */
export const ESCAPE_FUNCTION = /^(?:escape|escapeId|escapeLiteral|escapeIdentifier|hash\w*|md5|sha\d+)$/;
/** Functions and constructors that return the text they are given, possibly decoded. */
export const TEXT_FUNCTIONS: ReadonlySet<string> = new Set([
  "String", "decodeURIComponent", "decodeURI", "encodeURIComponent", "encodeURI", "unescape", "atob", "btoa", "structuredClone", "Object", "URL", "URLSearchParams",
]);
/** Methods of any object that return what they are given (`JSON.parse`, `schema.parse`, `Object.assign`, `util.format`). */
export const PASSING_METHODS: ReadonlySet<string> = new Set([
  "parse", "parseAsync", "safeParse", "safeParseAsync", "validate", "validateAsync", "validateSync", "cast", "plainToInstance", "plainToClass", "stringify",
  "assign", "entries", "keys", "values", "fromEntries", "freeze", "from", "of", "resolve",
]);
/** Methods of a string or list that answer a question about it: a number or a boolean. */
export const SCALAR_METHODS: ReadonlySet<string> = new Set([
  "indexOf", "lastIndexOf", "includes", "startsWith", "endsWith", "test", "charCodeAt", "codePointAt", "localeCompare", "search", "every", "some", "has",
  "toFixed", "toPrecision", "getTime",
]);
/** Validation helpers (validator.js, uuid) that accept only text that cannot change a statement. */
export const VALIDATOR_FUNCTIONS: ReadonlySet<string> = new Set(["isInt", "isUUID", "isUuid", "isNumeric", "isAlpha", "isAlphanumeric", "isMongoId", "isInteger", "isSafeInteger"]);
