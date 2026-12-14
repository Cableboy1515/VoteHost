export interface UploadResult {
  url: string
  deleteUrl: string
}

// Images are uploaded to the server and served from /uploads/.
// To switch to an external host, update the API route at app/api/upload/image/route.ts.
export async function uploadImage(blob: Blob, filename: string): Promise<UploadResult> {
  const form = new FormData()
  form.append("file", blob, filename)

  const res = await fetch("/api/upload/image", { method: "POST", body: form })
  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    throw new Error(body?.error ?? `Upload failed: ${res.status}`)
  }

  const json = await res.json()
  if (!json.url) throw new Error("Upload response missing url")
  return { url: json.url, deleteUrl: json.deleteUrl ?? "" }
}

// deleteUrl is /api/upload/image/[filename], stored with the image. That route
// deletes only on DELETE. Called automatically on image replace or removal.
// URLs on other hosts (legacy external uploads) are left alone: they can't be
// deleted from here.
const LOCAL_DELETE_URL = /^(?:https?:\/\/[^/]+)?(\/api\/upload\/image\/[^/?#]+)$/

export async function deleteImage(deleteUrl: string): Promise<void> {
  const path = deleteUrl.match(LOCAL_DELETE_URL)?.[1]
  if (!path) return
  await fetch(path, { method: "DELETE" }).catch(() => undefined)
}
