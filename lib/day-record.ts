import { Redis } from "@upstash/redis";
import { getTehranDateKey } from "@/lib/time-window";

const redis = new Redis({ url: process.env.KV_REST_API_URL!, token: process.env.KV_REST_API_TOKEN! });
export type Location = "gallery" | "office" | "marketing";
export interface PortionCounts { full: number; half: number; }
export interface DayRecord {
  gallery: PortionCounts | null; galleryAt: string | null;
  office: PortionCounts | null; officeAt: string | null;
  marketing: PortionCounts | null; marketingAt: string | null;
  smsSent: boolean; smsClaimed: boolean; smsClaimedAt: string | null;
}
export interface MealPlan { name: string; updatedAt: string; }
function emptyRecord(): DayRecord {
  return { gallery: null, galleryAt: null, office: null, officeAt: null, marketing: null, marketingAt: null, smsSent: false, smsClaimed: false, smsClaimedAt: null };
}
function normalizePortions(value: unknown): PortionCounts | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number" && Number.isFinite(value)) return { full: value, half: 0 };
  if (typeof value === "object" && value !== null) {
    const v = value as { full?: unknown; half?: unknown };
    if (Number.isInteger(v.full) && Number.isInteger(v.half)) return { full: Number(v.full), half: Number(v.half) };
  }
  return null;
}
function normalizeRecord(value: unknown): DayRecord {
  const v = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  return {
    gallery: normalizePortions(v.gallery), galleryAt: typeof v.galleryAt === "string" ? v.galleryAt : null,
    office: normalizePortions(v.office), officeAt: typeof v.officeAt === "string" ? v.officeAt : null,
    marketing: normalizePortions(v.marketing), marketingAt: typeof v.marketingAt === "string" ? v.marketingAt : null,
    smsSent: v.smsSent === true, smsClaimed: v.smsClaimed === true,
    smsClaimedAt: typeof v.smsClaimedAt === "string" ? v.smsClaimedAt : null,
  };
}
function keyFor(dateKey: string) { return `benitagold:meal-record:${dateKey}`; }
function mealKeyFor(dateKey: string) { return `benitagold:meal-plan:${dateKey}`; }
export async function getRecord(dateKey: string): Promise<DayRecord> {
  const existing = await redis.get<unknown>(keyFor(dateKey));
  return existing ? normalizeRecord(existing) : emptyRecord();
}
export async function getTodayRecord() {
  const dateKey = getTehranDateKey();
  return { dateKey, record: await getRecord(dateKey) };
}
export async function getMealPlan(dateKey: string): Promise<MealPlan | null> {
  return (await redis.get<MealPlan>(mealKeyFor(dateKey))) ?? null;
}
export async function saveMealPlan(dateKey: string, name: string): Promise<void> {
  await redis.set(mealKeyFor(dateKey), { name, updatedAt: new Date().toISOString() }, { ex: 864000 });
}
export async function saveTodayRecord(dateKey: string, record: DayRecord): Promise<void> {
  await redis.set(keyFor(dateKey), record, { ex: 259200 });
}
/**
 * A Redis Lua transaction prevents simultaneous submissions from different
 * Vercel instances overwriting one another or both claiming the final transition.
 */
export async function recordSubmission(location: Location, portions: PortionCounts) {
  const dateKey = getTehranDateKey();
  const key = keyFor(dateKey);
  const script = `
    local raw = redis.call('GET', KEYS[1])
    local r
    if raw then r = cjson.decode(raw) else
      r = {gallery=cjson.null,galleryAt=cjson.null,office=cjson.null,officeAt=cjson.null,
           marketing=cjson.null,marketingAt=cjson.null,smsSent=false,smsClaimed=false,smsClaimedAt=cjson.null}
    end
    local was = (r.gallery ~= cjson.null and r.office ~= cjson.null and r.marketing ~= cjson.null)
    local loc = ARGV[1]
    r[loc] = cjson.decode(ARGV[2])
    r[loc .. 'At'] = ARGV[3]
    local complete = (r.gallery ~= cjson.null and r.office ~= cjson.null and r.marketing ~= cjson.null)
    redis.call('SET', KEYS[1], cjson.encode(r), 'EX', 259200)
    return {cjson.encode(r), (complete and not was) and '1' or '0'}
  `;
  const result = (await redis.eval(script, [key], [location, JSON.stringify(portions), new Date().toISOString()])) as [string, string];
  return { record: normalizeRecord(JSON.parse(result[0])), justCompleted: result[1] === "1", dateKey };
}
/** Atomic lease so the completion request and final-report cron cannot send twice. */
export async function claimSmsSend(dateKey: string): Promise<boolean> {
  const script = `
    local raw = redis.call('GET', KEYS[1])
    if not raw then return 0 end
    local r = cjson.decode(raw)
    if r.smsSent then return 0 end
    local now = tonumber(ARGV[1])
    local claimedAt = nil
    if r.smsClaimedAt and r.smsClaimedAt ~= cjson.null then claimedAt = tonumber(r.smsClaimedAt) end
    if r.smsClaimed and claimedAt and (now - claimedAt) < 120000 then return 0 end
    r.smsClaimed = true
    r.smsClaimedAt = ARGV[1]
    redis.call('SET', KEYS[1], cjson.encode(r), 'EX', 259200)
    return 1
  `;
  const result = await redis.eval(script, [keyFor(dateKey)], [String(Date.now())]);
  return Number(result) === 1;
}
export async function releaseSmsClaim(dateKey: string): Promise<void> {
  const script = `
    local raw = redis.call('GET', KEYS[1])
    if not raw then return 0 end
    local r = cjson.decode(raw)
    if not r.smsSent then r.smsClaimed = false; r.smsClaimedAt = cjson.null end
    redis.call('SET', KEYS[1], cjson.encode(r), 'EX', 259200)
    return 1
  `;
  await redis.eval(script, [keyFor(dateKey)], []);
}
export async function markSmsSent(dateKey: string): Promise<void> {
  const script = `
    local raw = redis.call('GET', KEYS[1])
    if not raw then return 0 end
    local r = cjson.decode(raw)
    r.smsSent = true
    r.smsClaimed = false
    r.smsClaimedAt = cjson.null
    redis.call('SET', KEYS[1], cjson.encode(r), 'EX', 259200)
    return 1
  `;
  await redis.eval(script, [keyFor(dateKey)], []);
}
