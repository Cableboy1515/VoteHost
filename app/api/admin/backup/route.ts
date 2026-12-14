export const runtime = "nodejs"

import { NextResponse } from "next/server"
import { promises as fs } from "node:fs"
import path from "node:path"
import { PassThrough } from "node:stream"
import { requireRole } from "@/lib/auth"
import { csrfCheck } from "@/lib/csrf"
import { dumpDatabase } from "@/lib/backup/dumpData"
import { packHeader, CURRENT_SCHEMA_VERSION, type BackupHeader, type BackupType } from "@/lib/backup/format"
import { getDisplayTimeZone, formatDateSlugInTz } from "@/lib/timezone"
import { encryptZip, generateSalt, generateIV } from "@/lib/backup/crypto"
import { createHash } from "node:crypto"
import { recordActivity } from "@/lib/recordActivity"

async function buildZip(dataJson: string, manifestJson: string, uploadFiles: { name: string; buf: Buffer }[]): Promise<Buffer> {
  // @types/archiver@7 doesn't include v8's named class exports; remove cast when @types/archiver@8 ships
  const { ZipArchive } = (await import("archiver")) as unknown as {
    ZipArchive: new (opts?: { zlib?: { level?: number } }) => NodeJS.ReadableStream & {
      append(src: Buffer | string | NodeJS.ReadableStream, data: { name: string }): void
      finalize(): void
    }
  }
  return new Promise((resolve, reject) => {
    const archive = new ZipArchive({ zlib: { level: 6 } })
    const passThrough = new PassThrough()
    const chunks: Buffer[] = []

    passThrough.on("data", (chunk: Buffer) => chunks.push(chunk))
    passThrough.on("end", () => resolve(Buffer.concat(chunks)))
    passThrough.on("error", reject)
    archive.on("error", reject)

    archive.pipe(passThrough)

    archive.append(dataJson, { name: "db.json" })
    archive.append(manifestJson, { name: "manifest.json" })

    for (const { name, buf } of uploadFiles) {
      archive.append(buf, { name: `uploads/${name}` })
    }

    archive.finalize()
  })
}

export async function POST(req: Request) {
  const csrf = csrfCheck(req)
  if (csrf) return csrf

  const session = await requireRole("ADMIN")
  if (!session) return NextResponse.json({ error: "Forbidden" }, { status: 403 })

  const body = await req.json().catch(() => ({}))
  const type = body.type as BackupType | undefined
  const passphrase = body.passphrase as string | undefined

  if (type !== "full" && type !== "elections") {
    return NextResponse.json({ error: "type must be 'full' or 'elections'" }, { status: 400 })
  }
  if (!passphrase || passphrase.trim() === "") {
    return NextResponse.json({ error: "Passphrase is required" }, { status: 400 })
  }

  const { data, counts } = await dumpDatabase(type)

  const dataJson = JSON.stringify(data)
  const dbHash = createHash("sha256").update(dataJson).digest("hex")

  const uploadsDir = path.join(process.cwd(), "public", "uploads")
  const uploadFiles: { name: string; buf: Buffer }[] = []

  let uploadsExist = false
  try {
    await fs.access(uploadsDir)
    uploadsExist = true
  } catch {
    // directory doesn't exist — skip
  }

  if (uploadsExist) {
    const files = await fs.readdir(uploadsDir).catch(() => [] as string[])
    for (const filename of files) {
      // Uploads are referenced as /api/files/<name> (served by app/api/files/[filename]);
      // older rows may still use the legacy /uploads/<name> path.
      if (dataJson.includes(`/api/files/${filename}`) || dataJson.includes(`/uploads/${filename}`)) {
        try {
          const buf = await fs.readFile(path.join(uploadsDir, filename))
          uploadFiles.push({ name: filename, buf })
        } catch {
          // skip unreadable files
        }
      }
    }
  }

  const createdAt = new Date().toISOString()
  const salt = generateSalt()
  const iv = generateIV()

  const appVersion = process.env.NEXT_PUBLIC_APP_VERSION ?? "1.0.0"
  const tz = await getDisplayTimeZone()

  const manifest = {
    type,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    voteHostVersion: appVersion,
    createdAt,
    counts,
    dbSha256: dbHash,
  }
  const manifestJson = JSON.stringify(manifest)

  const zipBuffer = await buildZip(dataJson, manifestJson, uploadFiles)

  const header: BackupHeader = {
    type,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    voteHostVersion: appVersion,
    createdAt,
    kdf: {
      name: "scrypt",
      N: 131072,
      r: 8,
      p: 1,
      saltB64: salt.toString("base64"),
    },
    ivB64: iv.toString("base64"),
    counts,
  }

  // Pack header first so its bytes can serve as GCM AAD — binds the plaintext header
  // to the ciphertext, preventing undetected tampering of type/schemaVersion fields.
  const headerBuf = packHeader(header)
  const ciphertextWithTag = await encryptZip(passphrase, zipBuffer, salt, iv, headerBuf)
  const vhbak = Buffer.concat([headerBuf, ciphertextWithTag])

  const dateStr = formatDateSlugInTz(new Date(), tz)
  const filename = `votehost-${type}-${dateStr}.vhbak`

  await recordActivity({
    session,
    action: "admin.backup_download",
    targetType: "system",
    metadata: { type, filename, counts },
  })

  return new Response(vhbak as unknown as BodyInit, {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  })
}
