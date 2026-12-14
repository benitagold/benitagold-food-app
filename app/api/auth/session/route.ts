import { NextRequest, NextResponse } from "next/server";
import { getEmployeeSession } from "@/lib/auth-session";
import { getEmployeeByPhone } from "@/lib/employee-auth";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(req: NextRequest) {
  const session = getEmployeeSession(req);
  if (!session) return NextResponse.json({ ok: true, authenticated: false });
  const employee = await getEmployeeByPhone(session.phone);
  if (!employee || (employee.sessionVersion ?? 1) !== session.sessionVersion) return NextResponse.json({ ok: true, authenticated: false });
  return NextResponse.json({ ok: true, authenticated: true, user: { name: employee.name, phone: employee.phone } });
}
