"use client";
import { useEffect } from "react";

// Gives every drawer-style popup the same header as the Billing / Dispatch / Installation drawers (indigo-violet gradient, light text),
// without editing each popup. A big popup (card max-w-lg or wider) is turned into a drawer by the CSS block "Drawers" in
// globals.css; this adds the header look to it. It only sets classes and inline margins on the header element, never touches React's
// own props, and skips a header that already has its own gradient.
const BIG = '[class*="max-w-lg"],[class*="max-w-xl"],[class*="max-w-2xl"],[class*="max-w-3xl"],[class*="max-w-4xl"],[class*="max-w-5xl"],[class*="max-w-6xl"],[class*="max-w-7xl"]';

function themeCard(card) {
  if (card.dataset.drawerThemed) return;
  const header = card.firstElementChild;
  const cls = header ? header.className.toString() : "";
  // already a strong gradient header of its own (e.g. the Installation drawer): leave it
  if (!header || (cls.includes("bg-gradient") && /from-[a-z]+-[5-9]00/.test(cls))) { card.dataset.drawerThemed = "1"; return; }
  const hasTitle = header.querySelector("h1,h2,h3,h4");
  const hasButton = header.querySelector("button");
  const h = header.getBoundingClientRect().height;
  if (!hasTitle || !hasButton || h === 0 || h > 150) return; // not a header (yet): look again on the next change
  const cs = getComputedStyle(card);
  header.classList.add("drawer-hd");
  header.style.margin = `-${cs.paddingTop} -${cs.paddingRight} 16px -${cs.paddingLeft}`;
  card.dataset.drawerThemed = "1";
}

function scan() {
  document.querySelectorAll(".fixed.inset-0").forEach((overlay) => {
    if (overlay.hasAttribute("data-no-drawer")) return;
    overlay.querySelectorAll(":scope > *").forEach((card) => { if (card.matches(BIG)) themeCard(card); });
  });
}

export default function DrawerTheme() {
  useEffect(() => {
    let raf = 0;
    const run = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(scan); };
    const mo = new MutationObserver(run);
    mo.observe(document.body, { childList: true, subtree: true });
    run();
    return () => { mo.disconnect(); cancelAnimationFrame(raf); };
  }, []);
  return null;
}
