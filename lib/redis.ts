type RedisOptions = { url: string; token: string };
type SetOptions = { ex?: number; nx?: boolean };

/**
 * Small Redis REST client compatible with the subset of @upstash/redis used
 * by this application. In Docker, REDIS_REST_URL points to the private
 * redis-cli bridge; a direct Upstash REST URL remains supported for hosted
 * deployments and data migration.
 *
 * Vercel Preview can share the free Upstash database with Production, but it
 * must never share the same keyspace. Preview therefore requires an explicit
 * REDIS_KEY_PREFIX (for example "preview:"). Production always keeps the
 * historical unprefixed keys, even if a prefix variable is accidentally set.
 */
export class Redis {
  private readonly url: string;
  private readonly token: string;
  private readonly keyPrefix: string;

  constructor(options: RedisOptions) {
    this.url = options.url.replace(/\/$/, "");
    this.token = options.token;
    if (!this.url || !this.token) {
      throw new Error("Redis connection is not configured. Set REDIS_REST_URL/REDIS_REST_TOKEN or KV_REST_API_URL/KV_REST_API_TOKEN.");
    }

    const configuredPrefix = (process.env.REDIS_KEY_PREFIX ?? "").trim();
    if (process.env.VERCEL_ENV === "preview") {
      if (!/^[A-Za-z0-9:_-]+$/.test(configuredPrefix) || !configuredPrefix.endsWith(":")) {
        throw new Error("REDIS_KEY_PREFIX must be set to a safe namespace ending in ':' for Vercel Preview.");
      }
      this.keyPrefix = configuredPrefix;
    } else {
      // Keep Production data exactly where it is today.
      this.keyPrefix = "";
    }
  }

  private key(key: string): string {
    return `${this.keyPrefix}${key}`;
  }

  private async command<T>(parts: Array<string | number>): Promise<T> {
    const response = await fetch(this.url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(parts),
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
    const payload = await response.json().catch(() => null) as { result?: unknown; error?: string } | null;
    if (!response.ok || !payload || payload.error) {
      throw new Error(payload?.error ?? `Redis command failed (HTTP ${response.status}).`);
    }
    let result = payload.result;
    if (String(parts[0]).toUpperCase() === "GET" && typeof result === "string" && (result.startsWith("{") || result.startsWith("["))) {
      try { result = JSON.parse(result); } catch { /* Keep plain Redis strings unchanged. */ }
    }
    return result as T;
  }

  get<T>(key: string): Promise<T | null> {
    return this.command<T | null>(["GET", this.key(key)]);
  }

  set(key: string, value: unknown, options?: SetOptions): Promise<"OK" | null> {
    const stored = typeof value === "string" ? value : JSON.stringify(value);
    if (stored === undefined) throw new Error("Redis SET value cannot be undefined.");
    const args: Array<string | number> = ["SET", this.key(key), stored];
    if (options?.ex !== undefined) args.push("EX", options.ex);
    if (options?.nx) args.push("NX");
    return this.command<"OK" | null>(args);
  }

  eval(script: string, keys: string[], args: Array<string | number>): Promise<unknown> {
    const namespacedKeys = keys.map((key) => this.key(key));
    return this.command(["EVAL", script, namespacedKeys.length, ...namespacedKeys, ...args]);
  }

  scan(cursor: string, match: string, count = 100): Promise<[string, string[]]> {
    const namespacedMatch = `${this.keyPrefix}${match}`;
    return this.command<unknown>(["SCAN", cursor, "MATCH", namespacedMatch, "COUNT", count]).then((value) => {
      if (!Array.isArray(value) || value.length < 2 || !Array.isArray(value[1])) {
        throw new Error("Redis SCAN returned an invalid response.");
      }
      const keys = value[1].map(String).map((key) =>
        this.keyPrefix && key.startsWith(this.keyPrefix) ? key.slice(this.keyPrefix.length) : key
      );
      return [String(value[0]), keys] as [string, string[]];
    });
  }

  del(...keys: string[]): Promise<number> {
    return this.command<number>(["DEL", ...keys.map((key) => this.key(key))]);
  }
}
