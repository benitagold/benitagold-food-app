import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { timingSafeEqual } from "node:crypto";

const execFileAsync = promisify(execFile);
const port = Number(process.env.PORT || 8080);
const token = process.env.REDIS_REST_TOKEN || "";
const redisHost = process.env.REDIS_HOST || "redis";
const redisPort = String(process.env.REDIS_PORT || 6379);
const redisPassword = process.env.REDIS_PASSWORD || "";

function authorized(req) {
  const actual = Buffer.from(req.headers.authorization || "");
  const expected = Buffer.from(`Bearer ${token}`);
  return Boolean(token) && actual.length === expected.length && timingSafeEqual(actual, expected);
}

function send(res, status, payload) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(payload));
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 2 * 1024 * 1024) throw new Error("Request body is too large.");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function runRedis(parts) {
  if (!Array.isArray(parts) || parts.length < 1 || parts.some((part) => !["string", "number"].includes(typeof part))) {
    throw new Error("Invalid Redis command payload.");
  }
  const command = String(parts[0]).toUpperCase();
  if (!["PING", "GET", "SET", "EVAL", "DEL", "SCAN", "PTTL"].includes(command)) {
    throw new Error("Redis command is not allowed.");
  }
  if (command === "PING" && parts.length !== 1) throw new Error("Invalid PING command.");
  if (command === "GET" && parts.length !== 2) throw new Error("Invalid GET command.");
  if (command === "PTTL" && parts.length !== 2) throw new Error("Invalid PTTL command.");
  if (command === "SCAN" && parts.length < 2) throw new Error("Invalid SCAN command.");
  if (command === "DEL" && parts.length < 2) throw new Error("Invalid DEL command.");
  if (command === "EVAL") {
    const keyCount = Number(parts[2]);
    if (!Number.isInteger(keyCount) || keyCount < 0 || parts.length < 3 + keyCount) {
      throw new Error("Invalid EVAL command.");
    }
  }

  const cliArgs = [
    "-h", redisHost, "-p", redisPort,
    "--no-auth-warning", "--json",
    ...parts.map(String),
  ];
  let stdout;
  try {
    ({ stdout } = await execFileAsync("redis-cli", cliArgs, {
      timeout: 12_000,
      maxBuffer: 4 * 1024 * 1024,
      env: { ...process.env, REDISCLI_AUTH: redisPassword },
    }));
  } catch {
    // Never return execFile's raw error: it can include command arguments.
    throw new Error("Redis command failed. Check Redis availability and credentials.");
  }
  const output = stdout.trim();
  if (!output) return null;
  try { return JSON.parse(output); }
  catch { throw new Error("Redis returned an unreadable response."); }
}

const server = createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/health") {
    try {
      const result = await runRedis(["PING"]);
      return send(res, result === "PONG" ? 200 : 503, { ok: result === "PONG" });
    } catch {
      return send(res, 503, { ok: false });
    }
  }
  if (req.method !== "POST" || req.url !== "/") return send(res, 404, { error: "Not found." });
  if (!authorized(req)) return send(res, 401, { error: "Unauthorized." });
  try {
    const parts = await readJson(req);
    const result = await runRedis(parts);
    return send(res, 200, { result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Redis bridge error.";
    return send(res, 400, { error: message });
  }
});

server.listen(port, "0.0.0.0", () => {
  console.log(`Redis REST bridge listening on ${port}`);
});
