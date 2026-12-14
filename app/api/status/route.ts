import { NextResponse } from "next/server";
import { getTodayRecord } from "@/lib/day-record";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  if (process.env.VERCEL_ENV !== "production" && process.env.PREVIEW_REDIS_READY !== "true") {
    return NextResponse.json(
      { ok: false, error: "نسخه آزمایشی هنوز به پایگاه داده مستقل متصل نشده است." },
      { status: 503 }
    );
  }

  const { record } = await getTodayRecord();

  // Deliberately expose only booleans, never the actual counts, since this
  // endpoint requires no password.
return NextResponse.json({
    gallerySubmitted: record.gallery !== null,
    officeSubmitted: record.office !== null,
    marketingSubmitted: record.marketing !== null,
    smsSent: record.smsSent,
  });
  }
