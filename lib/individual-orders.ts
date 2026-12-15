import { createHash } from "node:crypto";
import { Redis } from "@/lib/redis";

const redis = new Redis({
  url: process.env.REDIS_REST_URL ?? process.env.KV_REST_API_URL!,
  token: process.env.REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN!,
});
const ACTIVE_TTL_SECONDS = 3 * 24 * 60 * 60;

export type OrderChoice = "full" | "half" | "none";
export interface IndividualOrder {
  name: string;
  phone: string;
  employeeId?: string;
  choice: OrderChoice;
  updatedAt: string;
}
export interface IndividualOrderRecord {
  dateKey: string;
  orders: Record<string, IndividualOrder>;
  smsSent: boolean;
  smsClaimed: boolean;
  smsClaimedAt: string | null;
  archived: boolean;
  archivedAt: string | null;
}
export interface IndividualOrderArchive {
  dateKey: string;
  archivedAt: string;
  reason: "final-report";
  record: IndividualOrderRecord;
  mealPlan: { name: string; updatedAt: string } | null;
}
function activeKey(dateKey: string) { return `benitagold:individual-orders:${dateKey}`; }
function archiveKey(dateKey: string) { return `benitagold:individual-orders-archive:${dateKey}`; }
function phoneKey(phone: string) { return createHash("sha256").update(phone).digest("hex"); }
function emptyRecord(dateKey: string): IndividualOrderRecord {
  return { dateKey, orders: {}, smsSent: false, smsClaimed: false, smsClaimedAt: null, archived: false, archivedAt: null };
}
function normalizeRecord(value: unknown, dateKey: string): IndividualOrderRecord {
  const v = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const rawOrders = v.orders && typeof v.orders === "object" ? v.orders as Record<string, unknown> : {};
  const orders: Record<string, IndividualOrder> = {};
  for (const [key, raw] of Object.entries(rawOrders)) {
    if (!raw || typeof raw !== "object") continue;
    const o = raw as Record<string, unknown>;
    if (typeof o.name === "string" && typeof o.phone === "string" &&
        (o.choice === "full" || o.choice === "half" || o.choice === "none")) {
      orders[key] = { name: o.name, phone: o.phone, employeeId: typeof o.employeeId === "string" ? o.employeeId : undefined, choice: o.choice, updatedAt: typeof o.updatedAt === "string" ? o.updatedAt : "" };
    }
  }
  return {
    dateKey, orders, smsSent: v.smsSent === true, smsClaimed: v.smsClaimed === true,
    smsClaimedAt: typeof v.smsClaimedAt === "string" ? v.smsClaimedAt : null,
    archived: v.archived === true, archivedAt: typeof v.archivedAt === "string" ? v.archivedAt : null,
  };
}
export async function getIndividualOrderRecord(dateKey: string): Promise<IndividualOrderRecord> {
  const active = await redis.get<unknown>(activeKey(dateKey));
  if (active) return normalizeRecord(active, dateKey);
  const archived = await redis.get<IndividualOrderArchive>(archiveKey(dateKey));
  return archived ? normalizeRecord(archived.record, dateKey) : emptyRecord(dateKey);
}
export async function getIndividualOrderHistory(limit = 30): Promise<IndividualOrderRecord[]> {
  const dateKeys = new Set<string>();
  const patterns = ["benitagold:individual-orders:*", "benitagold:individual-orders-archive:*"];
  for (const pattern of patterns) {
    let cursor = "0";
    do {
      const [nextCursor, keys] = await redis.scan(cursor, pattern, 200);
      for (const key of keys) {
        const dateKey = key.slice(key.lastIndexOf(":") + 1);
        if (/^\\d{4}-\\d{2}-\\d{2}$/.test(dateKey)) dateKeys.add(dateKey);
      }
      cursor = nextCursor;
    } while (cursor !== "0");
  }
  const safeLimit = Math.max(1, Math.min(90, Math.floor(limit)));
  const orderedDates = [...dateKeys].sort((a, b) => b.localeCompare(a)).slice(0, safeLimit);
  const history: IndividualOrderRecord[] = [];
  for (const dateKey of orderedDates) history.push(await getIndividualOrderRecord(dateKey));
  return history;
}
export async function saveIndividualOrder(
  dateKey: string,
  order: Omit<IndividualOrder, "updatedAt">,
): Promise<"saved" | "unchanged" | "locked"> {
  const hash = order.employeeId || phoneKey(order.phone);
  const updatedAt = new Date().toISOString();
  const script = `
    if redis.call('EXISTS', KEYS[2]) == 1 then return 'locked' end
    local raw = redis.call('GET', KEYS[1])
    local r
    if raw then
      r = cjson.decode(raw)
    else
      r = {dateKey=ARGV[2],orders={},smsSent=false,smsClaimed=false,
           smsClaimedAt=cjson.null,archived=false,archivedAt=cjson.null}
    end
    if r.archived == true or r.smsSent == true or r.smsClaimed == true then return 'locked' end
    r.orders = r.orders or {}
    local previous = r.orders[ARGV[1]]
    local incoming = cjson.decode(ARGV[3])
    if previous and previous.choice == incoming.choice then return 'unchanged' end
    r.orders[ARGV[1]] = incoming
    redis.call('SET', KEYS[1], cjson.encode(r), 'EX', ARGV[4])
    return 'saved'
  `;
  const result = await redis.eval(
    script,
    [activeKey(dateKey), archiveKey(dateKey)],
    [hash, dateKey, JSON.stringify({ ...order, updatedAt }), String(ACTIVE_TTL_SECONDS)],
  );
  return result === "saved" || result === "unchanged" ? result : "locked";
}
export async function claimIndividualOrderReport(dateKey: string): Promise<boolean> {
  const script = `
    if redis.call('EXISTS', KEYS[2]) == 1 then return 0 end
    local raw = redis.call('GET', KEYS[1])
    local r
    if raw then
      r = cjson.decode(raw)
    else
      r = {dateKey=ARGV[1],orders={},smsSent=false,smsClaimed=false,
           smsClaimedAt=cjson.null,archived=false,archivedAt=cjson.null}
    end
    if r.archived == true or r.smsSent == true then return 0 end
    local now = tonumber(ARGV[2])
    local claimedAt = nil
    if r.smsClaimedAt and r.smsClaimedAt ~= cjson.null then claimedAt = tonumber(r.smsClaimedAt) end
    if r.smsClaimed == true and claimedAt and (now - claimedAt) < 300000 then return 0 end
    r.smsClaimed = true
    r.smsClaimedAt = ARGV[2]
    redis.call('SET', KEYS[1], cjson.encode(r), 'EX', ARGV[3])
    return 1
  `;
  const result = await redis.eval(
    script, [activeKey(dateKey), archiveKey(dateKey)],
    [dateKey, String(Date.now()), String(ACTIVE_TTL_SECONDS)],
  );
  return Number(result) === 1;
}
export async function releaseIndividualOrderReport(dateKey: string): Promise<void> {
  const script = `
    local raw = redis.call('GET', KEYS[1])
    if not raw then return 0 end
    local r = cjson.decode(raw)
    if r.archived ~= true and r.smsSent ~= true then
      r.smsClaimed = false
      r.smsClaimedAt = cjson.null
      redis.call('SET', KEYS[1], cjson.encode(r), 'EX', ARGV[1])
    end
    return 1
  `;
  await redis.eval(script, [activeKey(dateKey)], [String(ACTIVE_TTL_SECONDS)]);
}
export async function archiveIndividualOrderDay(dateKey: string): Promise<boolean> {
  const archivedAt = new Date().toISOString();
  const script = `
    if redis.call('EXISTS', KEYS[3]) == 1 then return 1 end
    local raw = redis.call('GET', KEYS[1])
    local r
    if raw then
      r = cjson.decode(raw)
    else
      r = {dateKey=ARGV[1],orders={},smsSent=false,smsClaimed=false,
           smsClaimedAt=cjson.null,archived=false,archivedAt=cjson.null}
    end
    r.smsSent = true
    r.smsClaimed = false
    r.smsClaimedAt = cjson.null
    r.archived = true
    r.archivedAt = ARGV[2]
    local mealRaw = redis.call('GET', KEYS[2])
    local meal = cjson.null
    if mealRaw then meal = cjson.decode(mealRaw) end
    local snapshot = {dateKey=ARGV[1],archivedAt=ARGV[2],reason='final-report',record=r,mealPlan=meal}
    redis.call('SET', KEYS[3], cjson.encode(snapshot))
    redis.call('SET', KEYS[1], cjson.encode(r), 'EX', ARGV[3])
    return 1
  `;
  const result = await redis.eval(
    script,
    [activeKey(dateKey), `benitagold:meal-plan:${dateKey}`, archiveKey(dateKey)],
    [dateKey, archivedAt, String(ACTIVE_TTL_SECONDS)],
  );
  return Number(result) === 1;
}
