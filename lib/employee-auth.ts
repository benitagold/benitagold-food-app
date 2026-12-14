import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { Redis } from "@/lib/redis";

const redis = new Redis({
  url: process.env.REDIS_REST_URL ?? process.env.KV_REST_API_URL!,
  token: process.env.REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN!,
});
const EMPLOYEES_KEY = "benitagold:employees";
const OTP_TTL_SECONDS = 5 * 60;
const OTP_RESEND_SECONDS = 60;
const LOGIN_FAILURE_WINDOW_SECONDS = 15 * 60;
const LOGIN_MAX_FAILURES = 10;

export type AuthMode = "otp" | "employee";
export interface EmployeeRecord {
  id: string;
  name: string;
  phone: string;
  username: string | null;
  passwordHash: string | null;
  active: boolean;
  sessionVersion: number;
  createdAt: string;
}
export type EmployeePublic = Omit<EmployeeRecord, "passwordHash">;

export function getAuthMode(): AuthMode | null {
  const mode = (process.env.AUTH_MODE || "").trim().toLowerCase();
  return mode === "otp" || mode === "employee" ? mode : null;
}

export function normalizePhone(value: string): string {
  let phone = value
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[\s()-]/g, "");
  if (phone.startsWith("+98")) phone = "0" + phone.slice(3);
  else if (phone.startsWith("0098")) phone = "0" + phone.slice(4);
  return phone;
}

export function normalizeUsername(value: string): string {
  return value.trim().toLowerCase();
}

function phoneHash(phone: string): string {
  return createHash("sha256").update(phone).digest("hex");
}

function otpHash(code: string): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error("SESSION_SECRET must contain at least 32 characters.");
  return createHmac("sha256", secret).update(code).digest("hex");
}

export function hashEmployeePassword(password: string): string {
  if (password.length < 10 || password.length > 128) throw new Error("رمز عبور باید بین ۱۰ تا ۱۲۸ نویسه باشد.");
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${hash}`;
}

export function verifyEmployeePassword(password: string, encoded: string | null): boolean {
  if (!encoded) return false;
  const [algorithm, salt, expectedHex] = encoded.split("$");
  if (algorithm !== "scrypt" || !salt || !expectedHex) return false;
  try {
    const actual = scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, "hex");
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export async function listEmployees(): Promise<EmployeeRecord[]> {
  return (await redis.get<EmployeeRecord[]>(EMPLOYEES_KEY)) ?? [];
}

export async function getEmployeeByPhone(phone: string): Promise<EmployeeRecord | null> {
  const normalized = normalizePhone(phone);
  return (await listEmployees()).find((employee) => employee.phone === normalized && employee.active) ?? null;
}

export async function getEmployeeByUsername(username: string): Promise<EmployeeRecord | null> {
  const normalized = normalizeUsername(username);
  return (await listEmployees()).find((employee) => employee.username === normalized && employee.active) ?? null;
}

export async function createEmployee(input: {
  name: string;
  phone: string;
  username: string | null;
  passwordHash: string | null;
}): Promise<"created" | "duplicate"> {
  const employee: EmployeeRecord = {
    id: phoneHash(input.phone).slice(0, 24),
    name: input.name,
    phone: input.phone,
    username: input.username,
    passwordHash: input.passwordHash,
    active: true,
    sessionVersion: 1,
    createdAt: new Date().toISOString(),
  };
  const script = `
    local raw = redis.call('GET', KEYS[1])
    local employees = {}
    if raw then employees = cjson.decode(raw) end
    local incoming = cjson.decode(ARGV[1])
    for _, current in ipairs(employees) do
      if current.phone == incoming.phone then return 'duplicate' end
      if incoming.username and incoming.username ~= cjson.null and current.username == incoming.username then
        return 'duplicate'
      end
    end
    table.insert(employees, incoming)
    redis.call('SET', KEYS[1], cjson.encode(employees))
    return 'created'
  `;
  const result = await redis.eval(script, [EMPLOYEES_KEY], [JSON.stringify(employee)]);
  return result === "created" ? "created" : "duplicate";
}

export async function updateEmployee(input: {
  oldPhone: string;
  name: string;
  phone: string;
  username: string | null;
  passwordHash: string | null;
}): Promise<"updated" | "duplicate" | "missing"> {
  const updated: EmployeeRecord = {
    id: phoneHash(input.phone).slice(0, 24),
    name: input.name,
    phone: input.phone,
    username: input.username,
    passwordHash: input.passwordHash,
    active: true,
    sessionVersion: 1,
    createdAt: new Date().toISOString(),
  };
  const script = `
    local raw = redis.call('GET', KEYS[1])
    if not raw then return 'missing' end
    local employees = cjson.decode(raw)
    local target = nil
    for i, current in ipairs(employees) do
      if current.phone == ARGV[1] then target = i end
    end
    if not target then return 'missing' end
    local incoming = cjson.decode(ARGV[2])
    for i, current in ipairs(employees) do
      if i ~= target then
        if current.phone == incoming.phone then return 'duplicate' end
        if incoming.username and incoming.username ~= cjson.null and current.username == incoming.username then
          return 'duplicate'
        end
      end
    end
    local current = employees[target]
    current.id = incoming.id
    current.name = incoming.name
    current.phone = incoming.phone
    current.username = incoming.username
    current.sessionVersion = (current.sessionVersion or 1) + 1
    if incoming.passwordHash and incoming.passwordHash ~= cjson.null then
      current.passwordHash = incoming.passwordHash
    end
    employees[target] = current
    redis.call('SET', KEYS[1], cjson.encode(employees))
    return 'updated'
  `;
  const result = await redis.eval(script, [EMPLOYEES_KEY], [normalizePhone(input.oldPhone), JSON.stringify(updated)]);
  return result === "updated" || result === "duplicate" || result === "missing" ? result : "missing";
}

export async function setEmployeeActive(phone: string, active: boolean): Promise<boolean> {
  const script = `
    local raw = redis.call('GET', KEYS[1])
    if not raw then return 0 end
    local employees = cjson.decode(raw)
    for i, employee in ipairs(employees) do
      if employee.phone == ARGV[1] then
        local nextActive = (ARGV[2] == 'true')
        if employee.active ~= nextActive then
          employee.active = nextActive
          employee.sessionVersion = (employee.sessionVersion or 1) + 1
        end
        employees[i] = employee
        redis.call('SET', KEYS[1], cjson.encode(employees))
        return 1
      end
    end
    return 0
  `;
  const result = await redis.eval(script, [EMPLOYEES_KEY], [normalizePhone(phone), active ? "true" : "false"]);
  return Number(result) === 1;
}

export function toPublicEmployee(employee: EmployeeRecord): EmployeePublic {
  const { passwordHash, ...safe } = employee;
  void passwordHash;
  return safe;
}

export async function claimOtpRequestIp(clientKey: string): Promise<boolean> {
  const key = `benitagold:otp-ip-rate:${phoneHash(clientKey)}`;
  const result = await redis.set(key, "1", { ex: 10, nx: true });
  return result === "OK";
}

export async function requestEmployeeOtp(phone: string, code: string): Promise<"sent-ready" | "cooldown"> {
  const hash = phoneHash(phone);
  const rateKey = `benitagold:otp-rate:${hash}`;
  const otpKey = `benitagold:otp:${hash}`;
  const claimed = await redis.set(rateKey, "1", { ex: OTP_RESEND_SECONDS, nx: true });
  if (claimed !== "OK") return "cooldown";
  try {
    await redis.set(otpKey, otpHash(code), { ex: OTP_TTL_SECONDS });
    return "sent-ready";
  } catch (error) {
    await redis.del(rateKey);
    throw error;
  }
}

export async function cancelEmployeeOtp(phone: string): Promise<void> {
  const hash = phoneHash(phone);
  await redis.del(`benitagold:otp:${hash}`, `benitagold:otp-rate:${hash}`);
}

export async function consumeEmployeeOtp(phone: string, code: string): Promise<"verified" | "invalid" | "expired" | "locked"> {
  const hash = phoneHash(phone);
  const script = `
    local stored = redis.call('GET', KEYS[1])
    if not stored then return 'expired' end
    local attempts = redis.call('INCR', KEYS[2])
    if attempts == 1 then redis.call('EXPIRE', KEYS[2], ARGV[2]) end
    if attempts > tonumber(ARGV[3]) then
      redis.call('DEL', KEYS[1])
      redis.call('DEL', KEYS[2])
      return 'locked'
    end
    if stored == ARGV[1] then
      redis.call('DEL', KEYS[1])
      redis.call('DEL', KEYS[2])
      return 'verified'
    end
    return 'invalid'
  `;
  const result = await redis.eval(
    script,
    [`benitagold:otp:${hash}`, `benitagold:otp-attempts:${hash}`],
    [otpHash(code), String(OTP_TTL_SECONDS), "5"],
  );
  return result === "verified" || result === "invalid" || result === "expired" || result === "locked"
    ? result
    : "invalid";
}

export async function isEmployeeLoginBlocked(clientKey: string): Promise<boolean> {
  const key = `benitagold:employee-login:${phoneHash(clientKey)}`;
  const count = Number(await redis.get<number>(key) ?? 0);
  return count >= LOGIN_MAX_FAILURES;
}

export async function registerEmployeeLoginFailure(clientKey: string): Promise<void> {
  const key = `benitagold:employee-login:${phoneHash(clientKey)}`;
  const script = `
    local count = redis.call('INCR', KEYS[1])
    if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
    return count
  `;
  await redis.eval(script, [key], [String(LOGIN_FAILURE_WINDOW_SECONDS)]);
}

export async function clearEmployeeLoginFailures(clientKey: string): Promise<void> {
  await redis.del(`benitagold:employee-login:${phoneHash(clientKey)}`);
}
