import { promises as fs } from "fs";
import path from "path";
import { NextResponse } from "next/server";
import { DATA_DIR } from "@/lib/storage";

export const runtime = "nodejs";

export async function GET() {
  if (process.env.RAILWAY_PROJECT_ID && !process.env.RAILWAY_VOLUME_MOUNT_PATH) {
    return NextResponse.json({ status: "unavailable" }, { status: 503 });
  }

  try {
    if (!process.env.RAILWAY_PROJECT_ID) {
      await fs.mkdir(DATA_DIR, { recursive: true });
    }

    const stat = await fs.stat(DATA_DIR);
    if (!stat.isDirectory()) throw new Error("Data path is not a directory");

    const probe = await fs.mkdtemp(path.join(DATA_DIR, ".health-"));
    await fs.rmdir(probe);
    return NextResponse.json({ status: "ok" });
  } catch (error) {
    console.error("Storage health check failed:", error);
    return NextResponse.json({ status: "unavailable" }, { status: 503 });
  }
}
