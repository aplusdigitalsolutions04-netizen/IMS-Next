import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireRoles, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureWhatsappTables } from "@/lib/whatsapp/db";

const adminOnly = (user) => requireRoles(user, [], "Only an Admin can manage WhatsApp.");

// { chatId, note } -> a private note on a customer's chat (the customer never sees it)
export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  adminOnly(user);
  await ensureWhatsappTables();
  const { chatId, note } = await parseJsonBody(request);
  const text = String(note || "").trim();
  if (!chatId || !text) throw new ApiError(400, "Write the note first");
  const [r] = await mysqlPool.query("INSERT INTO whatsapp_notes (chatId, note, createdBy) VALUES (?,?,?)", [chatId, text.slice(0, 2000), user?.name || user?.fullName || user?.username || null]);
  return NextResponse.json({ message: "Saved", id: r.insertId });
});

export const DELETE = withErrorHandling(async (request) => {
  adminOnly(await authenticateRequest(request));
  await ensureWhatsappTables();
  const id = Number(new URL(request.url).searchParams.get("id"));
  if (!id) throw new ApiError(400, "id is required");
  await mysqlPool.query("DELETE FROM whatsapp_notes WHERE id = ?", [id]);
  return NextResponse.json({ message: "Deleted" });
});
