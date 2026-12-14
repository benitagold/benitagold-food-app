import { Redis } from "@/lib/redis";
import { getTehranDateKey } from "@/lib/time-window";

const redis = new Redis({
  url: process.env.REDIS_REST_URL ?? process.env.KV_REST_API_URL!,
  token: process.env.REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN!,
});

export type Location = "gallery" | "office" | "marketing";
export interface PortionCounts { full: number; half: number; }
export interface DayRecord {
  gallery: PortionCounts | null; galleryAt: string | null;
  office: PortionCounts | null; officeAt: string | null;
  marketing: PortionCounts | null; marketingAt: string | null;
  smsSent: boolean; smsClaimed: boolean; smsClaimedAt: string | null;
  archived: boolean; archivedAt: string | null;
}
export interface MealPlan { name: string; updatedAt: string; }
export interface ArchivedDaySnapshot {
  dateKey: string;
  archivedAt: string;
  reason: "all-submissions-complete" | "final-report" | "recovered-after-report";
  record: DayRecord;
  mealPlan: MealPlan | null;
}

const ACTIVE_RECORD_TTL_SECONDS = 3 * 24 * 60 * 60;
function emptyRecord(): DayRecord {
  return {
    gallery: null, galleryAt: null,
    office: null, officeAt: null,
    marketing: null, marketingAt: null,
    smsSent: false, smsClaimed: false, smsClaimedAt: null,
    archived: false, archivedAt: null,
  };
}
function normalizePortions(value: unknown): PortionCounts | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number" && Number.isFinite(value)) return { full: value, half: 0 };
  if (typeof value === "object" && value !== null) {
    const v = value as { full?: unknown; half?: unknown };
    if (Number.isInteger(v.full) && Number.isInteger(v.half)) {
      return { full: Number(v.full), half: Number(v.half) };
    }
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
    archived: v.archived === true,
    archivedAt: typeof v.archivedAt === "string" ? v.archivedAt : null,
  };
}
function keyFor(dateKey: string) { return `benitagold:meal-record:${dateKey}`; }
function archiveKeyFor(dateKey: string) { return `benitagold:meal-record-archive:${dateKey}`; }
function mealKeyFor(dateKey: string) { return `benitagold:meal-plan:${dateKey}`; }

export async function getArchivedDaySnapshot(dateKey: string): Promise<ArchivedDaySnapshot | null> {
  return (await redis.get<ArchivedDaySnapshot>(archiveKeyFor(dateKey))) ?? null;
}

export async function getRecord(dateKey: string): Promise<DayRecord> {
  const active = await redis.get<unknown>(keyFor(dateKey));
  if (active) return normalizeRecord(active);
  const archived = await getArchivedDaySnapshot(dateKey);
  return archived ? normalizeRecord(archived.record) : emptyRecord();
}

export async function getTodayRecord() {
  const dateKey = getTehranDateKey();
  return { dateKey, record: await getRecord(dateKey) };
}

export async function getMealPlan(dateKey: string): Promise<MealPlan | null> {
  const active = await redis.get<MealPlan>(mealKeyFor(dateKey));
  if (active) return active;
  const archived = await getArchivedDaySnapshot(dateKey);
  return archived?.mealPlan ?? null;
}

export async function saveMealPlan(dateKey: string, name: string): Promise<boolean> {
  const script = `
    local raw = redis.call('GET', KEYS[1])
    if raw then
      local current = cjson.decode(raw)
      if current.name == ARGV[1] then return 0 end
    end
    local meal = {name=ARGV[1], updatedAt=ARGV[2]}
    redis.call('SET', KEYS[1], cjson.encode(meal), 'EX', ARGV[3])
    return 1
  `
  const result = await redis.eval(
    script,
    [mealKeyFor(dateKey)],
    [name, new Date().toISOString(), String(10 * 24 * 60 * 60)],
  );
  return Number(result) === 1;
}

/**
 * The archive key is checked in the same Redis transaction as the write.
 * Once the day's final report is archived, later submissions are rejected.
 */
export async function recordSubmission(location: Location, portions: PortionCounts) {
  const dateKey = getTehranDateKey();
  const script = `
    local raw = redis.call('GET', KEYS[1])
    if redis.call('EXISTS', KEYS[2]) == 1 then
      if raw then return {raw, 'locked'} end
      return {'{}', 'locked'}
    end

    local r
    if raw then
      r = cjson.decode(raw)
    else
      r = {gallery=cjson.null,galleryAt=cjson.null,office=cjson.null,officeAt=cjson.null,
           marketing=cjson.null,marketingAt=cjson.null,smsSent=false,smsClaimed=false,
           smsClaimedAt=cjson.null,archived=false,archivedAt=cjson.null}
    end
    if r.archived == true then return {cjson.encode(r), 'locked'} end
    if r.smsSent == true or r.smsClaimed == true then
      return {cjson.encode(r), 'reporting'}
    end

    local was = (r.gallery ~= cjson.null and r.office ~= cjson.null and r.marketing ~= cjson.null)
    local loc = ARGV[1]
    r[loc] = cjson.decode(ARGV[2])
    r[loc .. 'At'] = ARGV[3]
    local complete = (r.gallery ~= cjson.null and r.office ~= cjson.null and r.marketing ~= cjson.null)
    redis.call('SET', KEYS[1], cjson.encode(r), 'EX', ARGV[4])
    return {cjson.encode(r), (complete and not was) and 'completed' or 'saved'}
  `;
  const result = (await redis.eval(
    script,
    [keyFor(dateKey), archiveKeyFor(dateKey)],
    [location, JSON.stringify(portions), new Date().toISOString(), String(ACTIVE_RECORD_TTL_SECONDS)],
  )) as [string, string];
  return {
    record: normalizeRecord(JSON.parse(result[0])),
    justCompleted: result[1] === "completed",
    locked: result[1] === "locked",
    reporting: result[1] === "reporting",
    dateKey,
  };
}

/** Atomic lease so the completion request and final-report schedule cannot send twice. */
export async function claimSmsSend(dateKey: string): Promise<boolean> {
  const script = `
    local raw = redis.call('GET', KEYS[1])
    if not raw then return 0 end
    local r = cjson.decode(raw)
    if r.archived == true or r.smsSent then return 0 end
    local now = tonumber(ARGV[1])
    local claimedAt = nil
    if r.smsClaimedAt and r.smsClaimedAt ~= cjson.null then claimedAt = tonumber(r.smsClaimedAt) end
    if r.smsClaimed and claimedAt and (now - claimedAt) < 120000 then return 0 end
    r.smsClaimed = true
    r.smsClaimedAt = ARGV[1]
    redis.call('SET', KEYS[1], cjson.encode(r), 'EX', ARGV[2])
    return 1
  `;
  const result = await redis.eval(script, [keyFor(dateKey)], [String(Date.now()), String(ACTIVE_RECORD_TTL_SECONDS)]);
  return Number(result) === 1;
}

export async function releaseSmsClaim(dateKey: string): Promise<void> {
  const script = `
    local raw = redis.call('GET', KEYS[1])
    if not raw then return 0 end
    local r = cjson.decode(raw)
    if not r.smsSent and r.archived ~= true then
      r.smsClaimed = false
      r.smsClaimedAt = cjson.null
    end
    redis.call('SET', KEYS[1], cjson.encode(r), 'EX', ARGV[1])
    return 1
  `;
  await redis.eval(script, [keyFor(dateKey)], [String(ACTIVE_RECORD_TTL_SECONDS)]);
}

/**
 * Call only after the final SMS provider confirms success. This operation
 * atomically marks the report sent, archives the meal + all location records,
 * and locks the active record against later changes. Archive keys have no TTL.
 */
export async function archiveDayAfterReportSent(
  dateKey: string,
  reason: ArchivedDaySnapshot["reason"],
): Promise<boolean> {
  const archivedAt = new Date().toISOString();
  const script = `
    if redis.call('EXISTS', KEYS[3]) == 1 then return 1 end
    local raw = redis.call('GET', KEYS[1])
    if not raw then return 0 end

    local r = cjson.decode(raw)
    r.smsSent = true
    r.smsClaimed = false
    r.smsClaimedAt = cjson.null
    r.archived = true
    if not r.archivedAt or r.archivedAt == cjson.null then r.archivedAt = ARGV[2] end

    local mealRaw = redis.call('GET', KEYS[2])
    local meal = cjson.null
    if mealRaw then meal = cjson.decode(mealRaw) end
    local snapshot = {
      dateKey = ARGV[1],
      archivedAt = r.archivedAt,
      reason = ARGV[3],
      record = r,
      mealPlan = meal
    }
    redis.call('SET', KEYS[3], cjson.encode(snapshot))
    redis.call('SET', KEYS[1], cjson.encode(r), 'EX', ARGV[4])
    return 1
  `;
  const result = await redis.eval(
    script,
    [keyFor(dateKey), mealKeyFor(dateKey), archiveKeyFor(dateKey)],
    [dateKey, archivedAt, reason, String(ACTIVE_RECORD_TTL_SECONDS)],
  );
  return Number(result) === 1;
}

function managerReminderKeyFor(dateKey: string, executionId: string) {
  return `benitagold:manager-meal-reminder:${dateKey}:${executionId}`;
}
function mealConfirmationKeyFor(dateKey: string, requestId: string) {
  return `benitagold:meal-confirmation:${dateKey}:${requestId}`;
}

/** Atomically skips a reminder if the meal plan already exists. */
export async function claimManagerMealReminder(dateKey: string, executionId: string): Promise<boolean> {
  const script = `
    if redis.call('EXISTS', KEYS[2]) == 1 then return 0 end
    local result = redis.call('SET', KEYS[1], 'sent-or-claimed', 'EX', ARGV[1], 'NX')
    if result == 'OK' then return 1 end
    return 0
  `;
  const result = await redis.eval(
    script,
    [managerReminderKeyFor(dateKey, executionId), mealKeyFor(dateKey)],
    [String(7 * 24 * 60 * 60)],
  );
  return Number(result) === 1;
}

/**
 * Each intentional manager submission/edit has a fresh request ID; retried
 * network requests with the same ID cannot send duplicate confirmation SMS.
 */
export async function claimMealConfirmation(dateKey: string, requestId: string): Promise<boolean> {
  const result = await redis.set(mealConfirmationKeyFor(dateKey, requestId), "pending", { ex: 5 * 60, nx: true });
  return result === "OK";
}

export async function getMealConfirmationState(
  dateKey: string,
  requestId: string,
): Promise<"pending" | "sent" | "unchanged" | "suppressed" | null> {
  const value = await redis.get<string>(mealConfirmationKeyFor(dateKey, requestId));
  return value === "pending" || value === "sent" || value === "unchanged" || value === "suppressed" ? value : null;
}

export async function markMealConfirmationSent(dateKey: string, requestId: string): Promise<void> {
  await redis.set(mealConfirmationKeyFor(dateKey, requestId), "sent", { ex: 30 * 24 * 60 * 60 });
}

export async function markMealConfirmationUnchanged(dateKey: string, requestId: string): Promise<void> {
  await redis.set(mealConfirmationKeyFor(dateKey, requestId), "unchanged", { ex: 30 * 24 * 60 * 60 });
}

export async function markMealConfirmationSuppressed(dateKey: string, requestId: string): Promise<void> {
  await redis.set(mealConfirmationKeyFor(dateKey, requestId), "suppressed", { ex: 30 * 24 * 60 * 60 });
}

export async function releaseMealConfirmationClaim(dateKey: string, requestId: string): Promise<void> {
  const script = `
    if redis.call('GET', KEYS[1]) == 'pending' then
      return redis.call('DEL', KEYS[1])
    end
    return 0
  `;
  await redis.eval(script, [mealConfirmationKeyFor(dateKey, requestId)], []);
}
