"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Swal from "sweetalert2";
import { User, ArrowRight, Loader2, AlertCircle, Mail, Phone, Eye, EyeOff } from "lucide-react";

import { authService } from "@/lib/services/authService";

export default function SignupPage() {
  const [formData, setFormData] = useState({ fullName: "", email: "", phone: "", password: "", confirmPassword: "", emailCode: "" });
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [setupRequired, setSetupRequired] = useState(false);
  const [verifyEmail, setVerifyEmail] = useState(false); // an Admin can ask for the email to be confirmed with a code
  const [codeSent, setCodeSent] = useState(false);
  const [sendingCode, setSendingCode] = useState(false);
  const [showPw, setShowPw] = useState(false);
  const [showPw2, setShowPw2] = useState(false);
  const router = useRouter();
  const set = (k) => (e) => setFormData((p) => ({ ...p, [k]: e.target.value }));

  useEffect(() => {
    let mounted = true;

    const load = async () => {
      let needsSetup = false;
      try {
        const result = await authService.getBootstrapStatus();
        needsSetup = Boolean(result?.setupRequired);
      } catch {
        needsSetup = false;
      }
      let verify = false;
      try { verify = Boolean((await authService.getSignupConfig())?.verifyEmail); } catch { verify = false; }
      if (!mounted) return;
      setSetupRequired(needsSetup);
      setVerifyEmail(verify && !needsSetup); // the very first account is created before any mail is set up
    };

    load();

    return () => {
      mounted = false;
    };
  }, []);

  const sendCode = async () => {
    setError("");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email.trim())) { setError("Enter a valid email address first."); return; }
    setSendingCode(true);
    try {
      await authService.sendSignupCode(formData.email.trim());
      setCodeSent(true);
      Swal.fire({ toast: true, position: "top-end", icon: "success", title: "Code sent to your email", showConfirmButton: false, timer: 2000 });
    } catch (err) {
      setError(err.response?.data?.message || err.message || "Could not send the code.");
    } finally {
      setSendingCode(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    if (formData.password !== formData.confirmPassword) { setError("The two passwords do not match."); return; }
    if (verifyEmail && !/^\d{6}$/.test(formData.emailCode.trim())) { setError("Enter the 6-digit code sent to your email."); return; }
    setIsLoading(true);

    try {
      // the email is the username
      const result = await authService.signup({ ...formData, username: formData.email.trim(), emailCode: formData.emailCode.trim() });
      await Swal.fire({
        title: setupRequired ? "Admin account created!" : "Account created!",
        text: result?.message || "You can log in now. An Admin will give you access to the pages you need.",
        icon: "success",
      });
      router.push("/login");
    } catch (err) {
      setError(err.response?.data?.message || "Could not create the account. Check the details and try again.");
      setIsLoading(false);
    }
  };

  return (
    <div className="auth-signup">
      <div className="auth-logo">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/aplus.png" alt="Logo" onError={(e) => { e.target.style.display = "none"; }} />
      </div>
      <h1 className="auth-title">Request access.</h1>
      <p className="auth-sub">Create your account for the inventory workspace.</p>

      {error && (
        <div className="auth-error" role="alert">
          <AlertCircle size={16} />
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit}>
        <div className="auth-grid2">
          <div className="auth-field">
            <label htmlFor="fullName" className="auth-label">Full name</label>
            <input id="fullName" type="text" className="auth-input" placeholder="Your name" autoComplete="name" value={formData.fullName} onChange={set("fullName")} required />
            <User className="auth-icon" />
          </div>
          <div className="auth-field">
            <label htmlFor="phone" className="auth-label">Phone</label>
            <input id="phone" type="tel" className="auth-input" placeholder="+91 98xxxxxxxx" autoComplete="tel" value={formData.phone} onChange={set("phone")} required />
            <Phone className="auth-icon" />
          </div>
        </div>

        <div className="auth-field">
          <label htmlFor="email" className="auth-label">Email (this is your username)</label>
          <input id="email" type="email" className="auth-input" placeholder="you@example.com" autoComplete="email" value={formData.email} onChange={(e) => { setFormData((p) => ({ ...p, email: e.target.value })); setCodeSent(false); }} required />
          <Mail className="auth-icon" />
        </div>

        {verifyEmail && (
          <div className="auth-field">
            <label htmlFor="emailCode" className="auth-label">Email code</label>
            <input id="emailCode" type="text" inputMode="numeric" maxLength={6} className="auth-input" placeholder="6-digit code" autoComplete="one-time-code" value={formData.emailCode} onChange={set("emailCode")} style={{ paddingRight: 96 }} />
            <button type="button" onClick={sendCode} disabled={sendingCode} className="auth-inline-btn">{sendingCode ? "Sending…" : codeSent ? "Resend" : "Send code"}</button>
          </div>
        )}

        <div className="auth-grid2">
          <div className="auth-field">
            <label htmlFor="password" className="auth-label">Password</label>
            <input id="password" type={showPw ? "text" : "password"} className="auth-input" placeholder="Create a password" autoComplete="new-password" value={formData.password} onChange={set("password")} required />
            <button type="button" className="auth-eye" onClick={() => setShowPw((v) => !v)} aria-label={showPw ? "Hide password" : "Show password"}>{showPw ? <EyeOff size={16} /> : <Eye size={16} />}</button>
          </div>
          <div className="auth-field">
            <label htmlFor="confirmPassword" className="auth-label">Confirm password</label>
            <input id="confirmPassword" type={showPw2 ? "text" : "password"} className="auth-input" placeholder="Type it again" autoComplete="new-password" value={formData.confirmPassword} onChange={set("confirmPassword")} required />
            <button type="button" className="auth-eye" onClick={() => setShowPw2((v) => !v)} aria-label={showPw2 ? "Hide password" : "Show password"}>{showPw2 ? <EyeOff size={16} /> : <Eye size={16} />}</button>
          </div>
        </div>

        <p className="auth-note">
          {setupRequired
            ? "The first account is created as Administrator."
            : "An Admin checks these details and gives you access. You can log in right after signing up, using your email."}
        </p>

        <button type="submit" disabled={isLoading} className="auth-btn">
          {isLoading ? <Loader2 className="animate-spin" size={20} /> : <>Sign Up <ArrowRight size={18} /></>}
        </button>

        <div className="auth-links">
          <span>
            Already have an account?{" "}
            <Link href="/login" className="auth-link">Log In</Link>
          </span>
        </div>
      </form>
    </div>
  );
}
