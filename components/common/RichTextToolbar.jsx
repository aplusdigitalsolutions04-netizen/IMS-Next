"use client";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Bold, Italic, Underline, Strikethrough, AlignLeft, AlignCenter, AlignRight, AlignJustify, List, ListOrdered,
  IndentIncrease, IndentDecrease, Undo2, Redo2, Table as TableIcon, Highlighter, Eraser, Minus, Plus, SeparatorHorizontal,
  Subscript, Superscript, Link2, Trash2,
} from "lucide-react";

// A Word-style toolbar for a contentEditable area (the Warranty Certificate "Edit" mode): font, font size, bold / italic /
// underline / strike, text and highlight colour, alignment, lists, indent, line spacing, tables (insert, add or delete rows and
// columns, cell colour, delete) and a page break. `targetRef` points at the editable element.
const FONTS = ["Calibri", "Arial", "Times New Roman", "Verdana", "Georgia", "Tahoma", "Cambria", "Trebuchet MS", "Segoe UI", "Courier New"];
const SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48];
const SPACING = [["1", "Single"], ["1.15", "1.15"], ["1.5", "1.5"], ["2", "Double"]];
const BLOCKS = [["p", "Normal"], ["h1", "Heading 1"], ["h2", "Heading 2"], ["h3", "Heading 3"]];

const btn = "inline-flex h-8 min-w-8 items-center justify-center rounded-md px-1.5 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40";
const sel = "h-8 rounded-md border border-slate-200 bg-white px-1.5 text-xs text-slate-700 outline-none focus:border-indigo-400";
const sep = <span className="mx-1 h-5 w-px bg-slate-200" aria-hidden="true" />;

// buttons must not take the focus away from the text
const keep = (e) => e.preventDefault();
function B({ title, onClick, children, active }) {
  return <button type="button" title={title} aria-label={title} onMouseDown={keep} onClick={onClick} className={`${btn} ${active ? "bg-slate-100" : ""}`}>{children}</button>;
}

export default function RichTextToolbar({ targetRef }) {
  const saved = useRef(null); // the last selection inside the editable area
  const [tableOpen, setTableOpen] = useState(false);
  const [rows, setRows] = useState(3);
  const [cols, setCols] = useState(3);

  // Remember the selection while the person is inside the area, so a click on a dropdown (which steals the focus) still acts on it.
  useEffect(() => {
    const onSel = () => {
      const root = targetRef.current;
      const s = window.getSelection();
      if (!root || !s || !s.rangeCount) return;
      const r = s.getRangeAt(0);
      if (root.contains(r.commonAncestorContainer)) saved.current = r.cloneRange();
    };
    document.addEventListener("selectionchange", onSel);
    return () => document.removeEventListener("selectionchange", onSel);
  }, [targetRef]);

  const restore = useCallback(() => {
    const root = targetRef.current;
    if (!root) return false;
    root.focus();
    if (saved.current) {
      const s = window.getSelection();
      s.removeAllRanges();
      s.addRange(saved.current);
    }
    return true;
  }, [targetRef]);

  const exec = (cmd, value = null, css = true) => {
    if (!restore()) return;
    document.execCommand("styleWithCSS", false, css);
    document.execCommand(cmd, false, value);
  };

  // exact point sizes: the browser only knows 7 sizes, so mark the text with size 7 and swap those tags for a span with the real size
  const setFontSize = (pt) => {
    if (!restore()) return;
    document.execCommand("styleWithCSS", false, false);
    document.execCommand("fontSize", false, "7");
    const spans = [];
    targetRef.current.querySelectorAll('font[size="7"]').forEach((f) => {
      const span = document.createElement("span");
      span.style.fontSize = `${pt}pt`;
      span.innerHTML = f.innerHTML;
      f.replaceWith(span);
      spans.push(span);
    });
    document.execCommand("styleWithCSS", false, true);
    // swapping the tags drops the selection: select the resized text again so the next change (font, bold...) still reaches it
    if (spans.length) {
      const r = document.createRange();
      r.setStartBefore(spans[0]);
      r.setEndAfter(spans[spans.length - 1]);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
      saved.current = r.cloneRange();
    }
  };

  const blocksInSelection = () => {
    const root = targetRef.current;
    const s = window.getSelection();
    if (!root || !s.rangeCount) return [];
    const range = s.getRangeAt(0);
    const out = new Set();
    const all = root.querySelectorAll("p, div, li, h1, h2, h3, td, th");
    all.forEach((el) => { if (range.intersectsNode(el) && !el.querySelector("p, div, li, h1, h2, h3, table")) out.add(el); });
    if (!out.size) {
      let n = range.commonAncestorContainer;
      while (n && n !== root && !/^(P|DIV|LI|H1|H2|H3|TD|TH)$/.test(n.nodeName)) n = n.parentNode;
      if (n && n !== root) out.add(n);
    }
    return [...out];
  };
  const setLineSpacing = (v) => { if (restore()) blocksInSelection().forEach((el) => { el.style.lineHeight = v; }); };

  const cellOf = () => {
    const root = targetRef.current;
    const s = window.getSelection();
    let n = s.rangeCount ? s.getRangeAt(0).commonAncestorContainer : null;
    while (n && n !== root) { if (/^(TD|TH)$/.test(n.nodeName)) return n; n = n.parentNode; }
    return null;
  };
  const withCell = (fn) => {
    if (!restore()) return;
    const cell = cellOf();
    if (!cell) { window.alert("Click inside a table cell first."); return; }
    fn(cell, cell.closest("tr"), cell.closest("table"));
  };
  const newCell = (like) => {
    const c = document.createElement(like.nodeName.toLowerCase());
    c.setAttribute("style", like.getAttribute("style") || "border:1px solid #000;padding:4px 8px");
    c.innerHTML = "<br>";
    return c;
  };

  const insertTable = () => {
    if (!restore()) return;
    const r = Math.max(1, Math.min(30, Number(rows) || 1));
    const c = Math.max(1, Math.min(12, Number(cols) || 1));
    const cell = '<td style="border:1px solid #000;padding:4px 8px;vertical-align:top"><br></td>';
    const html = `<table style="border-collapse:collapse;width:100%;margin:6px 0"><tbody>${`<tr>${cell.repeat(c)}</tr>`.repeat(r)}</tbody></table><p><br></p>`;
    document.execCommand("insertHTML", false, html);
    setTableOpen(false);
  };
  const addRow = (after) => withCell((cell, tr) => { const nr = tr.cloneNode(false); [...tr.children].forEach((c) => nr.appendChild(newCell(c))); tr.parentNode.insertBefore(nr, after ? tr.nextSibling : tr); });
  const addCol = (after) => withCell((cell, tr, table) => {
    const idx = [...tr.children].indexOf(cell);
    table.querySelectorAll("tr").forEach((row) => { const ref = row.children[idx]; if (ref) row.insertBefore(newCell(ref), after ? ref.nextSibling : ref); });
  });
  const delRow = () => withCell((cell, tr, table) => { if (table.querySelectorAll("tr").length <= 1) table.remove(); else tr.remove(); });
  const delCol = () => withCell((cell, tr, table) => {
    const idx = [...tr.children].indexOf(cell);
    if (tr.children.length <= 1) { table.remove(); return; }
    table.querySelectorAll("tr").forEach((row) => row.children[idx]?.remove());
  });
  const delTable = () => withCell((cell, tr, table) => table.remove());
  const cellColor = (color) => withCell((cell) => { cell.style.backgroundColor = color; });
  const toggleHeaderRow = () => withCell((cell, tr) => { [...tr.children].forEach((c) => { c.style.fontWeight = c.style.fontWeight === "bold" ? "" : "bold"; c.style.backgroundColor = c.style.fontWeight === "bold" ? "#e5e7eb" : ""; }); });

  const pageBreak = () => { if (restore()) document.execCommand("insertHTML", false, '<div style="page-break-after:always;border-top:1px dashed #94a3b8;margin:10px 0"></div><p><br></p>'); };
  const addLink = () => {
    if (!restore()) return;
    const url = window.prompt("Link address (https://...)");
    if (url && /^https?:\/\//i.test(url)) exec("createLink", url);
  };

  return (
    <div className="relative mb-4 rounded-xl border border-slate-200 bg-white p-1.5 shadow-sm" role="toolbar" aria-label="Text formatting">
      <div className="flex flex-wrap items-center gap-0.5">
        <B title="Undo" onClick={() => exec("undo")}><Undo2 size={16} /></B>
        <B title="Redo" onClick={() => exec("redo")}><Redo2 size={16} /></B>
        {sep}
        <select className={sel} defaultValue="" title="Paragraph style" onChange={(e) => { if (e.target.value) exec("formatBlock", e.target.value.toUpperCase()); e.target.value = ""; }}>
          <option value="" disabled>Style</option>
          {BLOCKS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <select className={`${sel} w-36`} defaultValue="" title="Font" onChange={(e) => { if (e.target.value) exec("fontName", e.target.value); e.target.value = ""; }}>
          <option value="" disabled>Font</option>
          {FONTS.map((f) => <option key={f} value={f} style={{ fontFamily: f }}>{f}</option>)}
        </select>
        <select className={`${sel} w-16`} defaultValue="" title="Font size (pt)" onChange={(e) => { if (e.target.value) setFontSize(e.target.value); e.target.value = ""; }}>
          <option value="" disabled>Size</option>
          {SIZES.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        {sep}
        <B title="Bold" onClick={() => exec("bold")}><Bold size={16} /></B>
        <B title="Italic" onClick={() => exec("italic")}><Italic size={16} /></B>
        <B title="Underline" onClick={() => exec("underline")}><Underline size={16} /></B>
        <B title="Strikethrough" onClick={() => exec("strikeThrough")}><Strikethrough size={16} /></B>
        <B title="Subscript" onClick={() => exec("subscript")}><Subscript size={16} /></B>
        <B title="Superscript" onClick={() => exec("superscript")}><Superscript size={16} /></B>
        <label className={`${btn} cursor-pointer flex-col gap-0 py-0`} title="Text colour" onMouseDown={keep}>
          <span className="text-sm font-black leading-none">A</span>
          <input type="color" defaultValue="#000000" onChange={(e) => exec("foreColor", e.target.value)} className="h-1.5 w-5 cursor-pointer border-0 bg-transparent p-0" />
        </label>
        <label className={`${btn} cursor-pointer flex-col gap-0 py-0`} title="Highlight colour" onMouseDown={keep}>
          <Highlighter size={14} />
          <input type="color" defaultValue="#ffff00" onChange={(e) => exec("hiliteColor", e.target.value)} className="h-1.5 w-5 cursor-pointer border-0 bg-transparent p-0" />
        </label>
        {sep}
        <B title="Align left" onClick={() => exec("justifyLeft")}><AlignLeft size={16} /></B>
        <B title="Centre" onClick={() => exec("justifyCenter")}><AlignCenter size={16} /></B>
        <B title="Align right" onClick={() => exec("justifyRight")}><AlignRight size={16} /></B>
        <B title="Justify" onClick={() => exec("justifyFull")}><AlignJustify size={16} /></B>
        {sep}
        <B title="Bullet list" onClick={() => exec("insertUnorderedList")}><List size={16} /></B>
        <B title="Numbered list" onClick={() => exec("insertOrderedList")}><ListOrdered size={16} /></B>
        <B title="Decrease indent" onClick={() => exec("outdent")}><IndentDecrease size={16} /></B>
        <B title="Increase indent" onClick={() => exec("indent")}><IndentIncrease size={16} /></B>
        <select className={`${sel} w-20`} defaultValue="" title="Line spacing" onChange={(e) => { if (e.target.value) setLineSpacing(e.target.value); e.target.value = ""; }}>
          <option value="" disabled>Spacing</option>
          {SPACING.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        {sep}
        <div className="relative">
          <B title="Insert table" onClick={() => setTableOpen((v) => !v)} active={tableOpen}><TableIcon size={16} /></B>
          {tableOpen && (
            <div className="absolute left-0 top-9 z-20 w-56 rounded-xl border border-slate-200 bg-white p-3 shadow-lg" onMouseDown={(e) => e.stopPropagation()}>
              <p className="mb-2 text-xs font-bold text-slate-600">Insert table</p>
              <div className="flex items-center gap-2 text-xs text-slate-600">
                <label className="flex items-center gap-1">Rows <input type="number" min="1" max="30" value={rows} onChange={(e) => setRows(e.target.value)} className="w-14 rounded border border-slate-200 px-1.5 py-1" /></label>
                <label className="flex items-center gap-1">Cols <input type="number" min="1" max="12" value={cols} onChange={(e) => setCols(e.target.value)} className="w-14 rounded border border-slate-200 px-1.5 py-1" /></label>
              </div>
              <div className="mt-3 flex justify-end gap-2">
                <button type="button" onClick={() => setTableOpen(false)} className="rounded-md px-2.5 py-1 text-xs font-semibold text-slate-500 hover:bg-slate-100">Cancel</button>
                <button type="button" onMouseDown={keep} onClick={insertTable} className="rounded-md bg-indigo-600 px-3 py-1 text-xs font-bold text-white hover:bg-indigo-700">Insert</button>
              </div>
            </div>
          )}
        </div>
        <B title="Add row above" onClick={() => addRow(false)}><span className="text-[10px] font-bold">Row<Plus size={9} className="inline" />&uarr;</span></B>
        <B title="Add row below" onClick={() => addRow(true)}><span className="text-[10px] font-bold">Row<Plus size={9} className="inline" />&darr;</span></B>
        <B title="Add column left" onClick={() => addCol(false)}><span className="text-[10px] font-bold">Col<Plus size={9} className="inline" />&larr;</span></B>
        <B title="Add column right" onClick={() => addCol(true)}><span className="text-[10px] font-bold">Col<Plus size={9} className="inline" />&rarr;</span></B>
        <B title="Delete row" onClick={delRow}><span className="text-[10px] font-bold text-rose-600">Row<Minus size={9} className="inline" /></span></B>
        <B title="Delete column" onClick={delCol}><span className="text-[10px] font-bold text-rose-600">Col<Minus size={9} className="inline" /></span></B>
        <B title="Bold header row" onClick={toggleHeaderRow}><span className="text-[10px] font-bold">Head</span></B>
        <label className={`${btn} cursor-pointer text-[10px] font-bold`} title="Cell colour" onMouseDown={keep}>
          Cell<input type="color" defaultValue="#e5e7eb" onChange={(e) => cellColor(e.target.value)} className="ml-1 h-4 w-5 cursor-pointer border-0 bg-transparent p-0" />
        </label>
        <B title="Delete table" onClick={delTable}><Trash2 size={15} className="text-rose-600" /></B>
        {sep}
        <B title="Link" onClick={addLink}><Link2 size={16} /></B>
        <B title="Page break" onClick={pageBreak}><SeparatorHorizontal size={16} /></B>
        <B title="Clear formatting" onClick={() => exec("removeFormat")}><Eraser size={16} /></B>
      </div>
    </div>
  );
}
