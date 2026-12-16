import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireRoles, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureWhatsappTables } from "@/lib/whatsapp/db";

const TYPES = ["static", "handoff", "order_status", "order_tracking", "order_warranty", "order_payment", "order_installation"];
const adminOnly = (user) => requireRoles(user, [], "Only an Admin can manage WhatsApp.");

// ?view=unanswered -> recent customer messages the bot could not answer; otherwise the FAQ list.
export const GET = withErrorHandling(async (request) => {
  adminOnly(await authenticateRequest(request));
  await ensureWhatsappTables();
  if (new URL(request.url).searchParams.get("view") === "unanswered") {
    const [rows] = await mysqlPool.query(
      `SELECT m.id, m.chatId, m.body, m.createdAt, c.phone, c.name FROM whatsapp_messages m LEFT JOIN whatsapp_chats c ON c.chatId = m.chatId
       WHERE m.direction = 'in' AND m.unanswered = 1 ORDER BY m.id DESC LIMIT 100`
    );
    return NextResponse.json({ data: rows });
  }
  const [rows] = await mysqlPool.query("SELECT * FROM whatsapp_faq ORDER BY (menuNo IS NULL), menuNo, category, id");
  return NextResponse.json({ data: rows });
});

function readBody(b) {
  const question = String(b.question || "").trim();
  const keywords = String(b.keywords || "").trim();
  if (!question) throw new ApiError(400, "Question is required");
  if (!keywords) throw new ApiError(400, "Add at least one keyword");
  if (!TYPES.includes(b.answerType)) throw new ApiError(400, "Invalid answer type");
  const menuNo = b.menuNo === "" || b.menuNo == null ? null : Number(b.menuNo);
  if (menuNo != null && !(menuNo >= 1 && menuNo <= 9)) throw new ApiError(400, "Menu number must be 1-9");
  return { question, keywords, answerType: b.answerType, answer: String(b.answer || ""), answerEn: String(b.answerEn || ""), answerHi: String(b.answerHi || ""), category: String(b.category || "General").trim() || "General", menuNo, isActive: b.isActive === false || b.isActive === 0 ? 0 : 1 };
}

export const POST = withErrorHandling(async (request) => {
  adminOnly(await authenticateRequest(request));
  await ensureWhatsappTables();
  const b = await parseJsonBody(request);
  const f = readBody(b);
  try {
    const [r] = await mysqlPool.query(
      "INSERT INTO whatsapp_faq (menuNo, category, question, keywords, answerType, answer, answerEn, answerHi, isActive) VALUES (?,?,?,?,?,?,?,?,?)",
      [f.menuNo, f.category, f.question, f.keywords, f.answerType, f.answer, f.answerEn, f.answerHi, f.isActive]
    );
    // adding an entry from the "unanswered" list clears that item
    if (b.resolveMessageId) await mysqlPool.query("UPDATE whatsapp_messages SET unanswered = 0 WHERE id = ?", [b.resolveMessageId]);
    return NextResponse.json({ message: "Added", id: r.insertId });
  } catch (e) {
    if (e.code === "ER_DUP_ENTRY") throw new ApiError(400, "This question already exists");
    throw e;
  }
});

export const PUT = withErrorHandling(async (request) => {
  adminOnly(await authenticateRequest(request));
  await ensureWhatsappTables();
  const b = await parseJsonBody(request);
  if (!b.id) throw new ApiError(400, "id is required");
  const f = readBody(b);
  await mysqlPool.query(
    "UPDATE whatsapp_faq SET menuNo = ?, category = ?, question = ?, keywords = ?, answerType = ?, answer = ?, answerEn = ?, answerHi = ?, isActive = ? WHERE id = ?",
    [f.menuNo, f.category, f.question, f.keywords, f.answerType, f.answer, f.answerEn, f.answerHi, f.isActive, b.id]
  );
  return NextResponse.json({ message: "Saved" });
});

export const DELETE = withErrorHandling(async (request) => {
  adminOnly(await authenticateRequest(request));
  await ensureWhatsappTables();
  const id = new URL(request.url).searchParams.get("id");
  if (!id) throw new ApiError(400, "id is required");
  await mysqlPool.query("DELETE FROM whatsapp_faq WHERE id = ?", [id]);
  return NextResponse.json({ message: "Deleted" });
});
