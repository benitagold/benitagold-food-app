import { createHmac, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";

export interface EmployeeSession {
  name: string;
  phone: string;
  username: string | null;
  mode: "otp" | "employee";
  sessionVersion: number;
  expiresAt: number;
}
const COOKIE_NAME = "benitagold_employee_session";
const SESSION_TTL_SECONDS = 12 * 60 * 60;

function sessionSecret(): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("SESSION_SECRET must be set to a random value of at least 32 characters.");
  }
  return secret;
}

export function createEmployeeSessionToken(user: Omit<EmployeeSession, "expiresAt">): string {
  const payload: EmployeeSession = { ...user, expiresAt: Date.now() + SESSION_TTL_SECONDS * 1000 };
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = createHmac("sha256", sessionSecret()).update(encoded).digest("base64url");
  return `${encoded}.${signature}`;
}

export function readEmployeeSessionToken(token: string | undefined): EmployeeSession | null {
  if (!token) return null;
  const [encoded, signature] = token.split(".");
  if (!encoded || !signature) return null;
  try {
    const expected = createHmac("sha256", sessionSecret()).update(encoded).digest();
    const actual = Buffer.from(signature, "base64url");
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as EmployeeSession;
    const activeMode = (process.env.AUTH_MODE || "").trim().toLowerCase();
    if (!payload || typeof payload.name !== "string" || typeof payload.phone !== "string" ||
        typeof payload.expiresAt !== "number" || payload.expiresAt <= Date.now() || typeof payload.sessionVersion !== "number" ||
        (payload.mode !== "otp" && payload.mode !== "employee") || payload.mode !== activeMode) return null;
    return payload;
  } catch {
    return null;
  }
}

export function getEmployeeSession(req: NextRequest): EmployeeSession | null {
  return readEmployeeSessionToken(req.cookies.get(COOKIE_NAME)?.value);
}

export function attachEmployeeSession(response: NextResponse, user: Omit<EmployeeSession, "expiresAt">): NextResponse {
  response.cookies.set(COOKIE_NAME, createEmployeeSessionToken(user), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.COOKIE_SECURE !== "false",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
  return response;
}

export function clearEmployeeSession(response: NextResponse): NextResponse {
  response.cookies.set(COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.COOKIE_SECURE !== "false",
    path: "/",
    maxAge: 0,
  });
  return response;
}
