type RedisOptions = { url: string; token: string };
type SetOptions = { ex?: number; nx?: boolean };

/**
 * Small Redis REST client compatible with the subset of @upstash/redis used
 * by this application. In Docker, REDIS_REST_URL points to the private
 * redis-cli bridge; a direct Upstash REST URL remains supported for hosted
 * deployments and data migration.
 */
export class Redis {
  private readonly url: string;
  private readonly token: string;

  constructor(options: RedisOptions) {
    this.url = options.url.replace(/\/$/, "");
    this.token = options.token;
    if (!this.url || !this.token) {
      throw new Error("Redis connection is not configured. Set REDIS_REST_URL/REDIS_REST_TOKEN or KV_REST_API_URL/KV_REST_API_TOKEN.");
    }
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
    return this.command<T | null>(["GET", key]);
  }

  set(key: string, value: unknown, options?: SetOptions): Promise<"OK" | null> {
    const stored = typeof value === "string" ? value : JSON.stringify(value);
    if (stored === undefined) throw new Error("Redis SET value cannot be undefined.");
    const args: Array<string | number> = ["SET", key, stored];
    if (options?.ex !== undefined) args.push("EX", options.ex);
    if (options?.nx) args.push("NX");
    return this.command<"OK" | null>(args);
  }

  eval(script: string, keys: string[], args: Array<string | number>): Promise<unknown> {
    return this.command(["EVAL", script, keys.length, ...keys, ...args]);
  }

  scan(cursor: string, match: string, count = 100): Promise<[string, string[]]> {
    return this.command<unknown>(["SCAN", cursor, "MATCH", match, "COUNT", count]).then((value) => {
      if (!Array.isArray(value) || value.length < 2 || !Array.isArray(value[1])) {
        throw new Error("Redis SCAN returned an invalid response.");
      }
      return [String(value[0]), value[1].map(String)] as [string, string[]];
    });
  }

  del(...keys: string[]): Promise<number> {
    return this.command<number>(["DEL", ...keys]);
  }
}
