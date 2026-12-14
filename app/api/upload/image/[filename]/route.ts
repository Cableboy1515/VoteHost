import { NextResponse } from "next/server"
import { requireRole } from "@/lib/auth"
import { csrfCheck } from "@/lib/csrf"
import { unlink } from "node:fs/promises"
import { join } from "node:path"

const UPLOADS_DIR = join(process.cwd(), "public", "uploads")

// Called by deleteImage(). Deletion is DELETE-only: a GET here used to delete
// the file, so a link or redirect could delete images with a signed-in admin's
// cookies. Other methods get Next's default 405.
export async function DELETE(req: Request, { params }: { params: Promise<{ filename: string }> }) {
  const csrf = csrfCheck(req)
  if (csrf) return csrf

  const session = await requireRole("ORGANIZER")
  if (!session) return NextResponse.json({ error: "Forbidden" }, { status: 403 })

  const { filename } = await params
  if (filename.includes("/") || filename.includes("..")) {
    return NextResponse.json({ error: "Invalid filename" }, { status: 400 })
  }

  await unlink(join(UPLOADS_DIR, filename)).catch(() => undefined)
  return NextResponse.json({ deleted: filename })
}
