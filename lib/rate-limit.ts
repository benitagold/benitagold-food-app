import { createHash } from "node:crypto";
import { Redis } from "@/lib/redis";

const redis = new Redis({
  url: process.env.REDIS_REST_URL ?? process.env.KV_REST_API_URL!,
  token: process.env.REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN!,
});

const SUBMISSION_COOLDOWN_SECONDS = 20;
const IDEMPOTENCY_TTL_SECONDS = 24 * 60 * 60;
const MANAGER_FAILURE_WINDOW_SECONDS = 15 * 60;
const MANAGER_MAX_FAILURES = 8;

function safeKey(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 32);
}

export interface GuardResult {
  allowed: boolean;
  reason?: string;
}

/** Shared across Vercel instances; both replay and cooldown checks are atomic. */
export async function checkAndRegisterSubmission(
  clientKey: string,
  idempotencyKey: string,
): Promise<GuardResult> {
  const clientHash = safeKey(clientKey);
  const requestHash = safeKey(idempotencyKey);
  const script = `
    if redis.call('EXISTS', KEYS[2]) == 1 then return 1 end
    local cooldown = redis.call('SET', KEYS[1], '1', 'EX', ARGV[1], 'NX')
    if not cooldown then return 2 end
    redis.call('SET', KEYS[2], '1', 'EX', ARGV[2], 'NX')
    return 0
  `;
  const result = Number(await redis.eval(
    script,
    [
      `benitagold:submission-cooldown:${clientHash}`,
      `benitagold:submission-idempotency:${clientHash}:${requestHash}`,
    ],
    [String(SUBMISSION_COOLDOWN_SECONDS), String(IDEMPOTENCY_TTL_SECONDS)],
  ));

  if (result === 1) return { allowed: false, reason: "این سفارش قبلاً ثبت شده است." };
  if (result === 2) return { allowed: false, reason: "لطفاً چند ثانیه صبر کنید و دوباره تلاش کنید." };
  return { allowed: true };
}

export async function isManagerLoginBlocked(clientKey: string): Promise<boolean> {
  const count = Number(await redis.get<number>(`benitagold:manager-login:${safeKey(clientKey)}`) ?? 0);
  return count >= MANAGER_MAX_FAILURES;
}

export async function registerManagerLoginFailure(clientKey: string): Promise<void> {
  const key = `benitagold:manager-login:${safeKey(clientKey)}`;
  const script = `
    local count = redis.call('INCR', KEYS[1])
    if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
    return count
  `;
  await redis.eval(script, [key], [String(MANAGER_FAILURE_WINDOW_SECONDS)]);
}

export async function clearManagerLoginFailures(clientKey: string): Promise<void> {
  await redis.del(`benitagold:manager-login:${safeKey(clientKey)}`);
}
