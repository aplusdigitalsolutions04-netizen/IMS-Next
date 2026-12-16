"use client";
import { useEffect } from "react";

// Gives screen readers and keyboard users a name for controls that only show an icon or sit without a <label>, without
// touching the look of any screen. It runs over the page when it changes and only fills in what is MISSING:
//  - icon-only buttons / links get aria-label (from title, else from the lucide icon name, e.g. "lucide-trash2" -> "Delete")
//  - inputs / selects / textareas without a label get aria-label (placeholder, title, a nearby <label>, else the field name)
//  - images without alt get alt="" (decorative) or their title
//  - a page without any <h1> gets a visually hidden one (the page title), so the page has a main heading for assistive tools.

const ICON_NAMES = {
  trash: "Delete", "trash-2": "Delete", pen: "Edit", "layout-grid": "Grid view", list: "List view", table: "Table view", table2: "Table view", minus: "Minimise", "life-buoy": "Help and support", x: "Close", "x-circle": "Close", "circle-x": "Close", plus: "Add", "plus-circle": "Add", "circle-plus": "Add",
  pencil: "Edit", edit: "Edit", "edit-2": "Edit", "edit-3": "Edit", "square-pen": "Edit", "pen-line": "Edit", eye: "View", "eye-off": "Hide",
  search: "Search", download: "Download", upload: "Upload", "refresh-cw": "Refresh", "rotate-cw": "Refresh", "rotate-ccw": "Undo", save: "Save", copy: "Copy",
  check: "Confirm", "check-circle": "Confirm", "circle-check": "Confirm", "chevron-down": "Expand", "chevron-up": "Collapse", "chevron-left": "Previous", "chevron-right": "Next",
  "arrow-left": "Back", "arrow-right": "Next", menu: "Menu", "more-vertical": "More options", "ellipsis-vertical": "More options", more: "More options", ellipsis: "More options",
  printer: "Print", mail: "Mail", send: "Send", filter: "Filter", settings: "Settings", bell: "Notifications", "log-out": "Log out", info: "Information",
  "external-link": "Open in new tab", link: "Link", camera: "Camera", "qr-code": "QR code", "scan-line": "Scan", paperclip: "Attach file", file: "File", "file-text": "Document",
  moon: "Toggle dark mode", sun: "Toggle light mode", star: "Star", calendar: "Calendar", clock: "Time", lock: "Lock", unlock: "Unlock", "key-round": "Key", "help-circle": "Help",
};

const nice = (raw) => {
  const base = String(raw || "").replace(/^lucide-/, "");
  if (ICON_NAMES[base]) return ICON_NAMES[base];
  const noDigits = base.replace(/-?\d+$/, "");
  if (ICON_NAMES[noDigits]) return ICON_NAMES[noDigits];
  const words = noDigits.split("-").filter(Boolean).join(" ");
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "";
};

const hasName = (el) => {
  if ((el.textContent || "").trim()) return true;
  if (el.getAttribute("aria-label") || el.getAttribute("aria-labelledby") || el.getAttribute("title")) return true;
  const img = el.querySelector("img[alt]");
  return !!(img && img.getAttribute("alt").trim());
};

const iconNameOf = (el) => {
  const svg = el.querySelector("svg");
  if (!svg) return "";
  const cls = [...svg.classList].find((c) => c.startsWith("lucide-") && c !== "lucide");
  return cls ? nice(cls) : "";
};

function nameForField(el) {
  const direct = el.getAttribute("placeholder") || el.getAttribute("title");
  if (direct) return direct;
  let scope = el.parentElement;
  for (let i = 0; i < 3 && scope; i += 1, scope = scope.parentElement) {
    const label = scope.querySelector("label");
    if (label && !label.contains(el) && label.textContent.trim()) return label.textContent.trim();
    // only an actual <label> right before the field counts; free text (a toast, an error line) must never become its name
    const prev = el.previousElementSibling;
    if (prev && prev.tagName === "LABEL" && prev.textContent.trim().length < 60) return prev.textContent.trim();
  }
  const sel = el.tagName === "SELECT" ? el.options?.[0]?.textContent?.trim() : "";
  return sel || el.getAttribute("name") || el.getAttribute("id") || el.getAttribute("type") || "";
}

function enhance() {
  document.querySelectorAll("button, [role='button'], a[href]").forEach((el) => {
    if (hasName(el)) return;
    const name = iconNameOf(el);
    if (name) el.setAttribute("aria-label", name);
  });
  document.querySelectorAll("input:not([type='hidden']), select, textarea").forEach((el) => {
    if (el.getAttribute("aria-label") || el.getAttribute("aria-labelledby") || el.getAttribute("title") || el.getAttribute("placeholder")) return;
    if (el.labels && el.labels.length) return;
    if (el.closest("label")) return;
    const name = nameForField(el);
    if (name) el.setAttribute("aria-label", name);
  });
  document.querySelectorAll("img:not([alt])").forEach((img) => img.setAttribute("alt", img.getAttribute("title") || ""));
  if (!document.querySelector("h1") && !document.getElementById("a11y-page-title")) {
    const main = document.querySelector("main") || document.body;
    const h = document.createElement("h1");
    h.id = "a11y-page-title";
    h.textContent = document.title || "Inventory Management";
    h.style.cssText = "position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0";
    main.prepend(h);
  }
}

export default function A11yEnhancer() {
  useEffect(() => {
    let timer = null;
    const schedule = () => { clearTimeout(timer); timer = setTimeout(enhance, 250); };
    schedule();
    // childList only (no attributes): the enhancer's own aria-label writes must not trigger another pass
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => { clearTimeout(timer); observer.disconnect(); };
  }, []);
  return null;
}
