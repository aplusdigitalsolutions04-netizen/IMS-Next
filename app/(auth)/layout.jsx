"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import "./auth.css";

// Shared by /login and /signup: the dark "Inventory flow" screen. A rotating cube with live event chips on the left,
// one glass card on the right. The pages draw only their own form (heading + fields) inside the card; see auth.css.
const FLOW_STEPS = ["Receiving inventory", "Verifying stock details", "Allocating verified assets"];
const WORDS = ["In sync.", "In control.", "Connected."];

export default function AuthLayout({ children }) {
  const pathname = usePathname();
  const mode = pathname?.startsWith("/signup") ? "signup" : "login";
  const stageRef = useRef(null);
  const cardRef = useRef(null);
  const [step, setStep] = useState(0);
  const [wordIdx, setWordIdx] = useState(0);
  const [reduced, setReduced] = useState(false);
  const stopped = reduced;

  // one screen, no page scroll (the card scrolls inside itself if it is taller than the window)
  useEffect(() => {
    document.documentElement.classList.add("auth-lock");
    return () => document.documentElement.classList.remove("auth-lock");
  }, []);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const apply = () => setReduced(mq.matches);
    apply();
    mq.addEventListener?.("change", apply);
    return () => mq.removeEventListener?.("change", apply);
  }, []);

  useEffect(() => {
    if (stopped) return undefined;
    const a = setInterval(() => setStep((s) => s + 1), 2500);
    const b = setInterval(() => setWordIdx((w) => w + 1), 4200);
    return () => { clearInterval(a); clearInterval(b); };
  }, [stopped]);

  // pause / resume the SVG (SMIL) animations too; CSS ones stop through the .paused class
  useEffect(() => {
    stageRef.current?.querySelectorAll("svg").forEach((s) => (stopped ? s.pauseAnimations?.() : s.unpauseAnimations?.()));
  }, [stopped]);

  // soft light that follows the pointer, and a glow on the card
  useEffect(() => {
    if (stopped) return undefined;
    const stage = stageRef.current;
    const card = cardRef.current;
    const onStage = (e) => {
      stage.style.setProperty("--mx", `${(e.clientX / window.innerWidth) * 100}%`);
      stage.style.setProperty("--my", `${(e.clientY / window.innerHeight) * 100}%`);
    };
    const onCard = (e) => {
      const r = card.getBoundingClientRect();
      card.style.setProperty("--cx", `${((e.clientX - r.left) / r.width) * 100}%`);
      card.style.setProperty("--cy", `${((e.clientY - r.top) / r.height) * 100}%`);
    };
    stage.addEventListener("pointermove", onStage);
    card.addEventListener("pointermove", onCard);
    return () => { stage.removeEventListener("pointermove", onStage); card.removeEventListener("pointermove", onCard); };
  }, [stopped]);

  const word = WORDS[wordIdx % WORDS.length];

  return (
    <div className={`auth-stage stage${stopped ? " paused" : ""}`} ref={stageRef}>
      <header className="brand">
        <div className="brand-id">
          <span className="brand-logo">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/aplus.png" alt="A Plus Digital Solutions" onError={(e) => { e.currentTarget.style.display = "none"; e.currentTarget.parentElement.classList.add("noimg"); }} />
            <span className="brand-fallback">A+</span>
          </span>
        </div>
        <span className="pill"><i className="dot" />Inventory workspace</span>
      </header>

      <main>
        <section className="intro">
          <div className="eyebrow">INVENTORY · REIMAGINED</div>
          <h1>Every item.<br /><em><span id="word" key={wordIdx} className={wordIdx ? "word-reveal" : ""}>{word}</span></em></h1>
          <p>One connected workspace for stock, assets and everyday operations.</p>
          <div className="scene nova" aria-hidden="true">
            <div className="orbit o1" /><div className="orbit o2" /><div className="platform" />
            <div className="cube">
              <div className="face f1">A+</div><div className="face f2">▤</div><div className="face f3">✓</div>
              <div className="face f4">▦</div><div className="face f5" /><div className="face f6" />
            </div>
            <div className="laser" />
            <svg className="wires" viewBox="0 0 580 260">
              <path className="route" d="M90 65H180L290 130 400 65H490M90 200H180L290 130 400 200H490" />
              <circle r="4" fill="#caffd9"><animateMotion dur="4s" repeatCount="indefinite" path="M90 65H180L290 130 400 200H490" /></circle>
              <circle r="3" fill="#caffd9"><animateMotion dur="5s" repeatCount="indefinite" path="M490 65H400L290 130 180 200H90" /></circle>
            </svg>
            <div className="event e1"><span>↳</span><div><b>Stock received</b><small>+24 items</small></div></div>
            <div className="event e2"><span>✓</span><div><b>Asset verified</b><small>Quality check</small></div></div>
            <div className="event e3"><span>⇄</span><div><b>Synchronization</b><small className="progress"><i /></small></div></div>
            <div className="event e4"><span>▤</span><div><b>Stock allocated</b><small>Ready for dispatch</small></div></div>
            <div className="scene-label">ASSET INTELLIGENCE</div>
          </div>
          <div className="metrics">
            <div className="metric"><b>01</b><span>Receive assets</span></div>
            <div className="metric"><b>02</b><span>Verify inventory</span></div>
            <div className="metric"><b>03</b><span>Allocate stock</span></div>
          </div>
          <div className="live"><i className="dot" /><span>{FLOW_STEPS[step % FLOW_STEPS.length]}</span></div>
        </section>

        <section className="card" data-mode={mode} ref={cardRef} key={mode}>
          <div className="eyebrow">{mode === "signup" ? "REQUEST ACCESS" : "WORKSPACE ACCESS"}</div>
          {children}
        </section>
      </main>

      <footer className="foot">
        <span>
          © {new Date().getFullYear()} Aplus Digital Solutions
          <span style={{ margin: "0 8px" }}>·</span>
          <Link href="/privacy-policy">Privacy Policy</Link>
          <span style={{ margin: "0 8px" }}>·</span>
          <Link href="/terms-of-service">Terms of Service</Link>
        </span>
      </footer>
    </div>
  );
}
