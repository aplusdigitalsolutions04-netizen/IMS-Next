"use client";

import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Swal from "sweetalert2";
import { Loader2, ClipboardPaste, User, Eye, EyeOff, ArrowRight } from "lucide-react";
import { authService } from "@/lib/services/authService";
import { setSession } from "@/lib/client/auth";

export default function LoginPage() {
  const [formData, setFormData] = useState({ EmailId: "", Password: "" });
  const [isLoading, setIsLoading] = useState(false);
  const [showPw, setShowPw] = useState(false);
  const router = useRouter();

  const validation = () => {
    if (!formData.EmailId.trim()) {
      Swal.fire("Oops!", "Please enter Email ID", "error");
      return false;
    }
    if (!formData.Password.trim()) {
      Swal.fire("Oops!", "Please enter Password", "error");
      return false;
    }
    return true;
  };

  const [otpStep, setOtpStep] = useState(null); // { otpToken, maskedEmail } once the password step passed
  const [otp, setOtp] = useState("");
  const [resendIn, setResendIn] = useState(0);
  const [otpShake, setOtpShake] = useState(false);
  const otpRefs = useRef([]);

  const setOtpDigit = (i, value) => {
    const d = value.replace(/\D/g, "");
    if (!d) return;
    const chars = otp.padEnd(6, " ").split("");
    // typing or pasting several digits fills the following boxes too
    d.split("").slice(0, 6 - i).forEach((ch, k) => { chars[i + k] = ch; });
    setOtp(chars.join("").trimEnd().slice(0, 6));
    otpRefs.current[Math.min(i + d.length, 5)]?.focus();
  };

  const onOtpKeyDown = (i, e) => {
    if (e.key === "Backspace") {
      e.preventDefault();
      const chars = otp.padEnd(6, " ").split("");
      if (chars[i] !== " ") chars[i] = " ";
      else if (i > 0) { chars[i - 1] = " "; otpRefs.current[i - 1]?.focus(); }
      setOtp(chars.join("").trimEnd());
    } else if (e.key === "ArrowLeft" && i > 0) otpRefs.current[i - 1]?.focus();
    else if (e.key === "ArrowRight" && i < 5) otpRefs.current[i + 1]?.focus();
  };

  const pasteOtp = async () => {
    try {
      const text = (await navigator.clipboard.readText()).replace(/\D/g, "").slice(0, 6);
      if (!text) { Swal.fire("Oops!", "No OTP found on the clipboard. Copy the 6-digit code from your email first.", "info"); return; }
      setOtp(text);
      otpRefs.current[Math.min(text.length, 5)]?.focus();
    } catch {
      Swal.fire("Oops!", "Clipboard access was blocked. Please paste the OTP into the first box (Ctrl+V).", "info");
    }
  };

  const shakeOtp = () => {
    setOtpShake(true);
    setTimeout(() => { setOtpShake(false); otpRefs.current[0]?.focus(); }, 450);
  };

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((n) => n - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  const finishSession = (result) => {
    if (!result || !result.user) {
      throw new Error("Server returned an invalid response (Backend might be offline or misconfigured).");
    }
    setSession({ user: result.user, token: result.token });
    if (Array.isArray(result.companies)) {
      window.sessionStorage.setItem("pt_companies", JSON.stringify(result.companies));
    }
    Swal.fire({ title: "Success!", text: "Logged in successfully", icon: "success", timer: 1500, showConfirmButton: false });
    setTimeout(() => { router.push("/"); }, 1500);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!validation()) return;
    setIsLoading(true);
    try {
      const credentials = { username: formData.EmailId, password: formData.Password };
      const result = await authService.login(credentials);

      if (result?.otpRequired) {
        setOtpStep({ otpToken: result.otpToken, maskedEmail: result.maskedEmail });
        setOtp("");
        setResendIn(30);
        setIsLoading(false);
        return;
      }
      finishSession(result);
    } catch (err) {
      Swal.fire("Opps!", err.response?.data?.message || err.message || "Invalid Email ID or Password", "error");
      setIsLoading(false);
      setFormData((prev) => ({ ...prev, Password: "" }));
    }
  };

  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(otp.trim())) {
      Swal.fire("Oops!", "Please enter the 6-digit OTP", "error");
      return;
    }
    setIsLoading(true);
    try {
      const result = await authService.verifyLoginOtp({ otpToken: otpStep.otpToken, otp: otp.trim() });
      finishSession(result);
    } catch (err) {
      Swal.fire("Opps!", err.response?.data?.message || err.message || "OTP verification failed", "error");
      setIsLoading(false);
      setOtp("");
      shakeOtp();
    }
  };

  const handleResendOtp = async () => {
    try {
      await authService.resendLoginOtp({ otpToken: otpStep.otpToken });
      setResendIn(30);
      setOtp("");
      Swal.fire({ title: "OTP sent", text: `A new OTP was sent to ${otpStep.maskedEmail}`, icon: "success", timer: 1500, showConfirmButton: false });
    } catch (err) {
      Swal.fire("Opps!", err.response?.data?.message || err.message || "Could not resend OTP", "error");
    }
  };

  const backToPassword = () => {
    setOtpStep(null);
    setOtp("");
    setIsLoading(false);
  };

  const handleForgotPassword = () => {
    Swal.fire({ title: "Forgot Password?", text: "Please contact the system administrator to reset your password.", icon: "info" });
  };

  return (
    <div id="login_sec">
      <div className="auth-logo">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/aplus.png" alt="Logo" onError={(e) => { e.target.style.display = "none"; }} />
      </div>
      <h1 className="auth-title">Welcome back.</h1>
      <p className="auth-sub">Sign in to your inventory workspace.</p>

      {otpStep ? (
        <form onSubmit={handleVerifyOtp} className="animate-page-enter">
          <p className="auth-sub" style={{ margin: "-10px 0 16px" }}>
            We sent a 6-digit OTP to <b style={{ color: "#fff" }}>{otpStep.maskedEmail}</b>. It is valid for 5 minutes.
          </p>
          <div className="auth-field">
            <span className="auth-label" style={{ marginBottom: 8 }}>Enter OTP</span>
            <div className={`auth-otp-row ${otpShake ? "animate-otp-shake" : ""}`}>
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <input
                  key={i}
                  ref={(el) => { otpRefs.current[i] = el; }}
                  type="text"
                  inputMode="numeric"
                  autoComplete={i === 0 ? "one-time-code" : "off"}
                  autoFocus={i === 0}
                  maxLength={6}
                  aria-label={`OTP digit ${i + 1}`}
                  style={{ animationDelay: `${i * 60}ms` }}
                  className="auth-otp animate-otp-pop"
                  data-filled={otp[i] ? "true" : "false"}
                  value={otp[i] || ""}
                  onChange={(e) => setOtpDigit(i, e.target.value)}
                  onKeyDown={(e) => onOtpKeyDown(i, e)}
                  onFocus={(e) => e.target.select()}
                />
              ))}
            </div>
            <button type="button" onClick={pasteOtp} className="auth-link" style={{ marginTop: 10, display: "inline-flex", alignItems: "center", gap: 6 }}>
              <ClipboardPaste size={14} /> Paste OTP
            </button>
          </div>
          <button type="submit" disabled={isLoading} className="auth-btn">
            {isLoading ? <Loader2 className="animate-spin" size={20} /> : "Verify OTP"}
          </button>
          <div className="auth-links">
            <button type="button" onClick={handleResendOtp} disabled={resendIn > 0} className="auth-link">
              {resendIn > 0 ? `Resend OTP in ${resendIn}s` : "Resend OTP"}
            </button>
            <button type="button" onClick={backToPassword} className="auth-link auth-link-quiet">Back to login</button>
          </div>
        </form>
      ) : (
        <form onSubmit={handleSubmit}>
          <div className="auth-field">
            <label htmlFor="EmailId" className="auth-label">Email or username</label>
            <input
              id="EmailId"
              name="EmailId"
              type="text"
              className="auth-input"
              placeholder="you@example.com"
              autoComplete="username"
              value={formData.EmailId}
              onChange={(e) => setFormData({ ...formData, EmailId: e.target.value })}
            />
            <User className="auth-icon" />
          </div>

          <div className="auth-field">
            <label htmlFor="Password" className="auth-label">Password</label>
            <input
              id="Password"
              name="Password"
              type={showPw ? "text" : "password"}
              className="auth-input"
              placeholder="••••••••"
              autoComplete="current-password"
              value={formData.Password}
              onChange={(e) => setFormData({ ...formData, Password: e.target.value })}
            />
            <button type="button" className="auth-eye" onClick={() => setShowPw((v) => !v)} aria-label={showPw ? "Hide password" : "Show password"}>{showPw ? <EyeOff size={16} /> : <Eye size={16} />}</button>
          </div>

          <button type="submit" disabled={isLoading} className="auth-btn" style={{ marginTop: 6 }}>
            {isLoading ? <Loader2 className="animate-spin" size={20} /> : <>Sign in <ArrowRight size={16} /></>}
          </button>

          <div className="auth-links">
            <button type="button" onClick={handleForgotPassword} className="auth-link auth-link-quiet">Forgot password?</button>
            <span>
              Don&apos;t have an account yet?{" "}
              <Link href="/signup" className="auth-link">Sign Up</Link>
            </span>
          </div>
        </form>
      )}
    </div>
  );
}
