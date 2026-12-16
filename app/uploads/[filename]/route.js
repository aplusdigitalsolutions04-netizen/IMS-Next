import fs from "fs";
import path from "path";
import { NextResponse } from "next/server";
import { uploadDir } from "@/lib/upload";
import { mysqlPool } from "@/lib/db";
import { downloadDriveFile } from "@/lib/googleDrive";
import { checkSignedLink } from "@/lib/signedLinks";
import { getUserForFileRequest } from "@/lib/auth";

// Mirrors Backend4's `app.use('/uploads', express.static(uploadDir))`.
//
// Detected from the file's actual bytes rather than its extension — some
// uploaded files (e.g. contracts) have no extension at all, which used to
// fall back to application/octet-stream and force-download instead of
// opening in a new tab.
function detectMimeType(buffer) {
  if (buffer.length >= 4 && buffer.toString("ascii", 0, 4) === "%PDF") return "application/pdf";
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff)
    return "image/jpeg";
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  )
    return "image/png";
  if (
    buffer.length >= 12 &&
    buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.toString("ascii", 8, 12) === "WEBP"
  )
    return "image/webp";
  return "application/octet-stream";
}

// Only these are ever rendered inline. Anything else (HTML, SVG, scripts, ...)
// is forced to download, so an uploaded file can never run script on our origin.
const INLINE_TYPES = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp", "image/gif", "audio/ogg", "audio/mpeg", "audio/mp4", "audio/aac", "audio/webm", "video/mp4", "video/webm", "video/3gpp"]);
// voice notes / videos customers send on WhatsApp have no recognisable header here, so the file extension decides
const MEDIA_BY_EXT = { ".ogg": "audio/ogg", ".oga": "audio/ogg", ".opus": "audio/ogg", ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".aac": "audio/aac", ".mp4": "video/mp4", ".webm": "video/webm", ".3gp": "video/3gpp" };
const mediaTypeByName = (name) => MEDIA_BY_EXT[path.extname(String(name || "")).toLowerCase()] || null;

function fileHeaders(contentType, safeName) {
  const inline = INLINE_TYPES.has(contentType);
  return {
    "Content-Type": inline ? contentType : "application/octet-stream",
    "Cache-Control": "private, max-age=3600", // private: never kept by a shared cache / proxy
    "X-Content-Type-Options": "nosniff",
    // inline lets PDFs / images open in a tab instead of force-downloading.
    "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${safeName.replace(/"/g, "")}"`,
  };
}

export async function GET(request, { params }) {
  const { filename } = await params;
  const safeName = path.basename(filename); // prevent path traversal

  // Links made for sharing outside the app (Excel export) carry ?exp=&sig=; honour their expiry.
  const linkState = checkSignedLink(safeName, new URL(request.url).searchParams);
  if (linkState === "expired") {
    return NextResponse.json({ message: "This file link has expired. Ask the sender for a fresh export." }, { status: 410, headers: { "Cache-Control": "no-store" } });
  }
  if (linkState === "bad") {
    return NextResponse.json({ message: "This file link is not valid." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  // Files are private: without a valid signed link the viewer must be logged in (session token in the Authorization
  // header, or the files cookie that the login sets - see lib/fileSession.js). Checked before anything about the
  // file is revealed, so a stranger cannot even tell whether a name exists.
  if (linkState === "none" && !(await getUserForFileRequest(request))) {
    return NextResponse.json({ message: "Please log in to open this file." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  const filePath = path.join(uploadDir, safeName);

  // Pre-migration uploads still live on local disk — serve those directly.
  if (filePath.startsWith(uploadDir) && fs.existsSync(filePath)) {
    const buffer = await fs.promises.readFile(filePath);
    const sniffedLocal = detectMimeType(buffer);
    return new NextResponse(buffer, { headers: fileHeaders(sniffedLocal !== "application/octet-stream" ? sniffedLocal : mediaTypeByName(safeName) || sniffedLocal, safeName) });
  }

  // Everything uploaded since the Google Drive migration is looked up here.
  const [rows] = await mysqlPool.query("SELECT driveFileId, mimetype FROM drive_files WHERE filename=?", [safeName]);
  if (!rows.length) {
    return NextResponse.json({ message: "File not found" }, { status: 404 });
  }

  const buffer = await downloadDriveFile(rows[0].driveFileId);

  // Write-through cache to local disk: Drive stays the source of truth (and
  // the off-server backup), but every request after the first one for this
  // filename hits the fast local-disk path above instead of round-tripping
  // to the Drive API again. Filenames are unique per upload, so a file's
  // bytes never change after this point — safe to cache indefinitely.
  fs.promises
    .mkdir(uploadDir, { recursive: true })
    .then(() => fs.promises.writeFile(filePath, buffer))
    .catch((err) => {
      console.error(`Failed to cache Drive file "${safeName}" to disk:`, err);
    });

  // The stored mimetype came from the uploader's browser, so trust the bytes first.
  const sniffed = detectMimeType(buffer);
  return new NextResponse(buffer, { headers: fileHeaders(sniffed !== "application/octet-stream" ? sniffed : mediaTypeByName(safeName) || rows[0].mimetype, safeName) });
}
