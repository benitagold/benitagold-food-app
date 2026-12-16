import { NextResponse } from "next/server";
import { clearEmployeeSession } from "@/lib/auth-session";
export const runtime = "nodejs";
export async function POST() {
  return clearEmployeeSession(NextResponse.json({ ok: true }));
}
