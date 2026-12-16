"use client";
import React from "react";

// A mail as it went out: its formatted HTML when it was kept (the server already cleaned it), else the plain text with its line breaks.
export default function SentMailBody({ html, text, className = "" }) {
  // Older mails were kept as plain text with the paragraph breaks lost ("Sir/Madam,This is..."): break again where a sentence ends and the next starts with no space.
  const plain = String(text || "").split("{{COMPANY_LOGO}}").join("").trim().replace(/([.,:;!?])(?=[A-Z{])/g, "$1" + String.fromCharCode(10));
  if (html) {
    return <div className={`sent-mail-body break-words [&_p]:my-2 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_a]:text-indigo-600 [&_a]:underline [&_table]:border-collapse [&_td]:border [&_td]:border-slate-300 [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:border-slate-300 [&_th]:px-2 [&_th]:py-1 [&_img]:max-w-full ${className}`} dangerouslySetInnerHTML={{ __html: html }} />;
  }
  if (!plain) return <span className="italic text-slate-400">(no content saved for this mail)</span>;
  return <div className={`whitespace-pre-wrap break-words ${className}`}>{plain}</div>;
}
