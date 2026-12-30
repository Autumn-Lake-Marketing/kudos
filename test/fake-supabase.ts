/**
 * A small in-memory stand-in for the Supabase (PostgREST) client, covering only what
 * SupabaseStore uses, so the store's queries can be tested without a server. Like PostgREST with
 * `max_rows = 1000` (supabase/config.toml), a response never has more than MAX_ROWS rows: a query
 * that doesn't page is silently cut off, which is what the paging tests check.
 *
 * Every call is recorded in `calls` (table, filters, range, payload) for assertions. RPCs answer
 * from `rpcs`. Filters understood: eq, neq, in, is, gte, lt, or (only `a.eq.x,b.eq.y` lists),
 * order, range, limit, single / maybeSingle, select with `{ count: "exact", head }`.
 */
export const MAX_ROWS = 1000;

type Row = Record<string, unknown>;
type Filter = { op: "eq" | "neq" | "in" | "is" | "gte" | "lt" | "or"; column: string; value: unknown };

export interface RecordedCall {
  table: string;
  action: "select" | "insert" | "update" | "upsert" | "delete" | "rpc";
  select?: string;
  filters: Filter[];
  range?: [number, number];
  limit?: number;
  payload?: unknown;
  options?: unknown;
}

export interface FakeResult {
  data: unknown;
  error: { message: string; code?: string } | null;
  count?: number | null;
}

class Query implements PromiseLike<FakeResult> {
  private call: RecordedCall;
  private orders: { column: string; ascending: boolean }[] = [];
  private mode: "many" | "single" | "maybe" = "many";
  private countMode: { head: boolean } | null = null;

  constructor(
    private readonly db: FakeSupabase,
    table: string,
  ) {
    this.call = { table, action: "select", filters: [] };
  }

  select(columns = "*", options?: { count?: "exact"; head?: boolean }) {
    if (this.call.action === "select") this.call.select = columns;
    if (options?.count) this.countMode = { head: Boolean(options.head) };
    return this;
  }
  insert(payload: Row | Row[]) {
    Object.assign(this.call, { action: "insert", payload });
    return this;
  }
  update(payload: Row) {
    Object.assign(this.call, { action: "update", payload });
    return this;
  }
  upsert(payload: Row | Row[], options?: { onConflict?: string; ignoreDuplicates?: boolean }) {
    Object.assign(this.call, { action: "upsert", payload, options });
    return this;
  }
  delete() {
    this.call.action = "delete";
    return this;
  }
  private filter(op: Filter["op"], column: string, value: unknown) {
    this.call.filters.push({ op, column, value });
    return this;
  }
  eq(column: string, value: unknown) {
    return this.filter("eq", column, value);
  }
  neq(column: string, value: unknown) {
    return this.filter("neq", column, value);
  }
  in(column: string, value: unknown[]) {
    return this.filter("in", column, value);
  }
  is(column: string, value: unknown) {
    return this.filter("is", column, value);
  }
  gte(column: string, value: unknown) {
    return this.filter("gte", column, value);
  }
  lt(column: string, value: unknown) {
    return this.filter("lt", column, value);
  }
  or(expression: string) {
    return this.filter("or", "", expression);
  }
  order(column: string, options: { ascending?: boolean } = {}) {
    this.orders.push({ column, ascending: options.ascending ?? true });
    return this;
  }
  range(from: number, to: number) {
    this.call.range = [from, to];
    return this;
  }
  limit(n: number) {
    this.call.limit = n;
    return this;
  }
  single() {
    this.mode = "single";
    return this;
  }
  maybeSingle() {
    this.mode = "maybe";
    return this;
  }

  then<A = FakeResult, B = never>(resolve?: ((value: FakeResult) => A | PromiseLike<A>) | null, reject?: ((reason: unknown) => B | PromiseLike<B>) | null): PromiseLike<A | B> {
    return Promise.resolve()
      .then(() => this.run())
      .then(resolve, reject);
  }

  private matches(row: Row): boolean {
    return this.call.filters.every((f) => {
      const v = row[f.column];
      switch (f.op) {
        case "eq":
          return v === f.value;
        case "neq":
          return v !== f.value;
        case "in":
          return (f.value as unknown[]).includes(v);
        case "is":
          return f.value === null ? v === null || v === undefined : v === f.value;
        case "gte":
          return String(v) >= String(f.value);
        case "lt":
          return String(v) < String(f.value);
        case "or":
          return String(f.value)
            .split(",")
            .some((part) => {
              const [column, op, ...rest] = part.split(".");
              const value = rest.join(".");
              const cell = row[column!];
              if (op === "is" && value === "null") return cell === null || cell === undefined;
              if (op === "neq") return cell !== null && cell !== undefined && String(cell) !== value;
              return op === "eq" && String(cell) === value;
            });
      }
    });
  }

  private run(): FakeResult {
    this.db.calls.push(this.call);
    const table = this.db.table(this.call.table);
    if (this.call.action === "insert" || this.call.action === "upsert") {
      const rows = (Array.isArray(this.call.payload) ? this.call.payload : [this.call.payload]) as Row[];
      const keys = ((this.call.options as { onConflict?: string } | undefined)?.onConflict ?? "id").split(",");
      const out: Row[] = [];
      for (const input of rows) {
        const existing = this.call.action === "upsert" ? table.find((r) => keys.every((k) => r[k] === input[k])) : undefined;
        // ignoreDuplicates: insert … on conflict do nothing (nothing comes back for an existing row).
        if (existing && (this.call.options as { ignoreDuplicates?: boolean } | undefined)?.ignoreDuplicates) continue;
        if (existing) {
          Object.assign(existing, input);
          out.push(existing);
        } else {
          const row = { id: `fake-${(this.db.counter += 1)}`, ...input };
          table.push(row);
          out.push(row);
        }
      }
      return this.shape(out);
    }
    let rows = table.filter((r) => this.matches(r));
    if (this.call.action === "update") {
      for (const r of rows) Object.assign(r, this.call.payload);
      return this.shape(rows);
    }
    if (this.call.action === "delete") {
      this.db.tables.set(
        this.call.table,
        table.filter((r) => !rows.includes(r)),
      );
      return this.shape(rows);
    }
    for (const o of [...this.orders].reverse()) {
      rows = [...rows].sort((a, b) => {
        const x = String(a[o.column] ?? "");
        const y = String(b[o.column] ?? "");
        return (x < y ? -1 : x > y ? 1 : 0) * (o.ascending ? 1 : -1);
      });
    }
    const count = rows.length;
    if (this.call.range) rows = rows.slice(this.call.range[0], this.call.range[1] + 1);
    if (this.call.limit !== undefined) rows = rows.slice(0, this.call.limit);
    if (this.countMode?.head) return { data: null, error: null, count };
    return { ...this.shape(rows), count: this.countMode ? count : null };
  }

  private shape(rows: Row[]): FakeResult {
    const capped = rows.slice(0, MAX_ROWS).map((r) => ({ ...r }));
    if (this.mode === "many") return { data: capped, error: null };
    if (capped.length > 1) return { data: null, error: { message: "JSON object requested, multiple (or no) rows returned" } };
    if (capped.length === 0) return this.mode === "maybe" ? { data: null, error: null } : { data: null, error: { message: "JSON object requested, multiple (or no) rows returned" } };
    return { data: capped[0], error: null };
  }
}

/** Storage calls: `db.storage.from(bucket).upload / remove / createSignedUrls`, recorded in `storageCalls`. */
export interface StorageCall {
  bucket: string;
  action: "upload" | "remove" | "createSignedUrls";
  paths: string[];
  options?: unknown;
}

export class FakeSupabase {
  readonly tables = new Map<string, Row[]>();
  readonly calls: RecordedCall[] = [];
  /** bucket → object path → content type. */
  readonly objects = new Map<string, Map<string, string>>();
  readonly storageCalls: StorageCall[] = [];
  readonly storage = {
    from: (bucket: string) => {
      const objects = () => {
        if (!this.objects.has(bucket)) this.objects.set(bucket, new Map());
        return this.objects.get(bucket)!;
      };
      return {
        upload: async (path: string, _data: Blob, options: { contentType?: string; upsert?: boolean } = {}) => {
          this.storageCalls.push({ bucket, action: "upload", paths: [path], options });
          if (objects().has(path) && !options.upsert) return { data: null, error: { message: "The resource already exists" } };
          objects().set(path, options.contentType ?? "");
          return { data: { path }, error: null };
        },
        remove: async (paths: string[]) => {
          this.storageCalls.push({ bucket, action: "remove", paths: [...paths] });
          for (const path of paths) objects().delete(path);
          return { data: paths.map((name) => ({ name })), error: null };
        },
        createSignedUrls: async (paths: string[], expiresIn: number) => {
          this.storageCalls.push({ bucket, action: "createSignedUrls", paths: [...paths], options: { expiresIn } });
          return { data: paths.map((path) => ({ path, signedUrl: objects().has(path) ? `https://storage.example.com/signed/${path}` : null })), error: null };
        },
      };
    },
  };
  /** RPC name → handler; returns the `data` of the response, or throws { message, code }. */
  readonly rpcs = new Map<string, (args: Record<string, unknown>) => unknown>();
  counter = 0;

  table(name: string): Row[] {
    if (!this.tables.has(name)) this.tables.set(name, []);
    return this.tables.get(name)!;
  }

  from(name: string) {
    return new Query(this, name);
  }

  rpc(name: string, args: Record<string, unknown> = {}) {
    const call: RecordedCall = { table: name, action: "rpc", filters: [], payload: args };
    this.calls.push(call);
    return new RpcQuery(this, name, args, call);
  }
}

/** `db.rpc(...)`, optionally followed by `.single()`, `.select()`, `.range()` / `.limit()`. */
class RpcQuery implements PromiseLike<FakeResult> {
  private single_ = false;
  constructor(
    private readonly db: FakeSupabase,
    private readonly name: string,
    private readonly args: Record<string, unknown>,
    private readonly call: RecordedCall,
  ) {}
  single() {
    this.single_ = true;
    return this;
  }
  select(columns = "*") {
    this.call.select = columns;
    return this;
  }
  order() {
    return this;
  }
  range(from: number, to: number) {
    this.call.range = [from, to];
    return this;
  }
  limit(n: number) {
    this.call.limit = n;
    return this;
  }
  then<A = FakeResult, B = never>(resolve?: ((value: FakeResult) => A | PromiseLike<A>) | null, reject?: ((reason: unknown) => B | PromiseLike<B>) | null): PromiseLike<A | B> {
    return this.run().then(resolve, reject);
  }
  private async run(): Promise<FakeResult> {
    const handler = this.db.rpcs.get(this.name);
    if (!handler) return { data: null, error: { message: `no fake for rpc ${this.name}` } };
    try {
      let data = await handler(this.args);
      if (Array.isArray(data)) {
        if (this.call.range) data = data.slice(this.call.range[0], this.call.range[1] + 1);
        if (this.call.limit !== undefined) data = (data as unknown[]).slice(0, this.call.limit);
        data = (data as unknown[]).slice(0, MAX_ROWS);
        if (this.single_ && (data as unknown[]).length === 0) return { data: null, error: { message: "JSON object requested, multiple (or no) rows returned", code: "PGRST116" } };
        if (this.single_) data = (data as unknown[])[0] ?? null;
      }
      return { data, error: null };
    } catch (error) {
      const e = error as { message?: string; code?: string };
      return { data: null, error: { message: e.message ?? String(error), code: e.code } };
    }
  }
}
