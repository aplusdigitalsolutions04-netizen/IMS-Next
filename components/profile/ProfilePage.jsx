"use client";
import React, { useState, useEffect } from 'react';
import { printerService } from '@/lib/services/api';
import { setSession, getStoredToken } from '@/lib/client/auth';
import { useCompany } from '@/lib/client/CompanyContext';
import { RoleBadge } from '@/components/users/parts';
import AccordionSection from '@/components/common/AccordionSection';
import { PERMISSIONS_LIST } from '@/components/users/constants';
import {
  User, KeyRound, Save, Loader2, AlertCircle, CheckCircle,
  Mail, Phone, ShieldCheck, Lock, Eye, EyeOff, Bell, BellOff, Camera, Trash2,
  Building2, CalendarDays, KeyRound as PermissionsIcon,
} from 'lucide-react';

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || "";
const UPLOADS_BASE_URL = API_BASE_URL.replace(/\/api\/?$/, "").replace(/\/$/, "");
const getPhotoUrl = (filename) => (filename ? `${UPLOADS_BASE_URL}/uploads/${encodeURIComponent(filename)}` : null);

// Enhanced Toast notification component with smooth slide-in animation
const Toast = ({ message, type, onClose }) => {
  useEffect(() => {
    const timer = setTimeout(onClose, 3000);
    return () => clearTimeout(timer);
  }, [onClose]);

  const baseClasses = "fixed top-5 right-5 px-5 py-3.5 rounded-xl shadow-2xl text-sm font-semibold z-50 flex items-center gap-3 animate-slide-in-right border backdrop-blur-sm";
  const typeClasses = {
    success: "bg-emerald-50/90 text-emerald-800 border-emerald-200/50 shadow-emerald-500/10",
    error: "bg-red-50/90 text-red-800 border-red-200/50 shadow-red-500/10",
  };
  const Icon = type === 'success' ? CheckCircle : AlertCircle;

  return (
    <div className={`${baseClasses} ${typeClasses[type]}`}>
      <Icon size={20} className={type === 'success' ? 'text-emerald-600' : 'text-red-600'} />
      {message}
    </div>
  );
};

export default function ProfilePage({ currentUser }) {
  const { availableCompanies } = useCompany();
  const isPendingApproval = currentUser?.role === 'User' && !currentUser?.roleId;
  const isAdmin = currentUser?.role === 'Admin';
  const grantedPermissionLabels = isAdmin
    ? ['All modules']
    : PERMISSIONS_LIST.filter((p) => currentUser?.permissions?.includes(p.id)).map((p) => p.label);

  const [profile, setProfile] = useState({ fullName: '', email: '', phone: '' });
  const [passwordForm, setPasswordForm] = useState({ oldPassword: '', newPassword: '', confirmPassword: '' });

  const [loadingProfile, setLoadingProfile] = useState(true);
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [notification, setNotification] = useState(null);

  const [notificationsEnabled, setNotificationsEnabled] = useState(true);
  const [savingNotifPref, setSavingNotifPref] = useState(false);

  const [profilePhoto, setProfilePhoto] = useState(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  
  // UI State for Password Visibility
  const [showPassword, setShowPassword] = useState({ old: false, new: false, confirm: false });
  const [passwordOpen, setPasswordOpen] = useState(false);
  useEffect(() => {
    const want = new URLSearchParams(window.location.search).get("open");
    if (!want) return undefined;
    if (want === "password") setPasswordOpen(true);
    const t = setTimeout(() => document.getElementById(want === "password" ? "profile-password" : "profile-notifications")?.scrollIntoView({ behavior: "smooth", block: "start" }), 250);
    return () => clearTimeout(t);
  }, []);
  const [showAllModules, setShowAllModules] = useState(false);

  useEffect(() => {
    async function fetchProfile() {
      try {
        const data = await printerService.getProfile();
        setProfile({
          fullName: data.fullName || '',
          email: data.email || '',
          phone: data.phone || '',
        });
        setNotificationsEnabled(data.notificationsEnabled !== false);
        setProfilePhoto(data.profilePhoto || null);
      } catch {
        setNotification({ type: 'error', message: 'Failed to load profile.' });
      } finally {
        setLoadingProfile(false);
      }
    }
    fetchProfile();
  }, []);

  const handleProfileChange = (e) => {
    setProfile({ ...profile, [e.target.name]: e.target.value });
  };

  const handlePasswordChange = (e) => {
    setPasswordForm({ ...passwordForm, [e.target.name]: e.target.value });
  };

  const togglePasswordVisibility = (field) => {
    setShowPassword(prev => ({ ...prev, [field]: !prev[field] }));
  };

  const handleProfileSubmit = async (e) => {
    e.preventDefault();
    setSavingProfile(true);
    setNotification(null);
    try {
      const result = await printerService.updateProfile(profile);
      syncStoredUser(result.user);
      setNotification({ type: 'success', message: 'Profile updated successfully.' });
    } catch (error) {
      setNotification({ type: 'error', message: error.response?.data?.message || 'Failed to update profile.' });
    } finally {
      setSavingProfile(false);
    }
  };

  const syncStoredUser = (updatedUser) => {
    if (!updatedUser) return;
    setSession({ user: updatedUser, token: getStoredToken() });
  };

  const handlePhotoChange = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const allowed = ["image/jpeg", "image/png", "image/webp", "image/gif"];
    if (!allowed.includes(file.type)) {
      setNotification({ type: 'error', message: 'Only JPG, PNG, WEBP, or GIF images are allowed.' });
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setNotification({ type: 'error', message: 'Image must be smaller than 5MB.' });
      return;
    }
    setUploadingPhoto(true);
    try {
      const result = await printerService.uploadProfilePhoto(file);
      setProfilePhoto(result.user?.profilePhoto || null);
      syncStoredUser(result.user);
      setNotification({ type: 'success', message: 'Profile photo updated.' });
    } catch (error) {
      setNotification({ type: 'error', message: error.response?.data?.message || 'Failed to upload photo.' });
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleRemovePhoto = async () => {
    setUploadingPhoto(true);
    try {
      const result = await printerService.removeProfilePhoto();
      setProfilePhoto(null);
      syncStoredUser(result.user);
      setNotification({ type: 'success', message: 'Profile photo removed.' });
    } catch (error) {
      setNotification({ type: 'error', message: error.response?.data?.message || 'Failed to remove photo.' });
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleToggleNotifications = async () => {
    const next = !notificationsEnabled;
    setSavingNotifPref(true);
    try {
      const result = await printerService.updateProfile({ ...profile, notificationsEnabled: next });
      setNotificationsEnabled(next);
      syncStoredUser(result.user);
      setNotification({ type: 'success', message: next ? 'Notifications turned on.' : 'Notifications turned off.' });
    } catch (error) {
      setNotification({ type: 'error', message: error.response?.data?.message || 'Failed to update notification preference.' });
    } finally {
      setSavingNotifPref(false);
    }
  };

  const handlePasswordSubmit = async (e) => {
    e.preventDefault();
    if (passwordForm.newPassword !== passwordForm.confirmPassword) {
      setNotification({ type: 'error', message: 'New passwords do not match.' });
      return;
    }
    if (passwordForm.newPassword.length < 6) {
      setNotification({ type: 'error', message: 'Password must be at least 6 characters.' });
      return;
    }
    setSavingPassword(true);
    setNotification(null);
    try {
      await printerService.changePassword({
        oldPassword: passwordForm.oldPassword,
        newPassword: passwordForm.newPassword,
      });
      setNotification({ type: 'success', message: 'Password changed successfully.' });
      setPasswordForm({ oldPassword: '', newPassword: '', confirmPassword: '' });
      setShowPassword({ old: false, new: false, confirm: false }); // Reset visibility
    } catch (error) {
      setNotification({ type: 'error', message: error.response?.data?.message || 'Failed to change password.' });
    } finally {
      setSavingPassword(false);
    }
  };

  if (loadingProfile) {
    return (
      <div className="flex flex-col justify-center items-center min-h-[500px] space-y-5">
        <div className="relative">
          <div className="absolute inset-0 bg-indigo-500 rounded-full blur-xl opacity-20 animate-pulse"></div>
          <Loader2 className="animate-spin text-indigo-600 relative z-10" size={48} />
        </div>
        <p className="text-slate-500 font-medium tracking-wide animate-pulse">Loading your profile...</p>
      </div>
    );
  }

  const inputBox = "relative mt-1";
  const inputCls = "w-full pl-10 pr-3 py-2 bg-white border border-slate-200 rounded-lg text-sm text-slate-800 placeholder-slate-400 outline-none transition focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100";
  const labelCls = "text-xs font-semibold text-slate-600";
  const iconCls = "absolute left-3 top-1/2 -translate-y-1/2 text-slate-400";
  const displayName = profile.fullName || currentUser?.username || "User";
  const modulesShown = showAllModules ? grantedPermissionLabels : grantedPermissionLabels.slice(0, 12);

  return (
    <div className="w-full space-y-5">
      {notification && (
        <Toast
          message={notification.message}
          type={notification.type}
          onClose={() => setNotification(null)}
        />
      )}

      {/* Header: photo, name, role */}
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="h-24 bg-gradient-to-r from-indigo-600 via-indigo-500 to-violet-500" />
        <div className="px-6 pb-5">
          <div className="-mt-10 flex flex-wrap items-end gap-4">
            <div className="relative h-24 w-24 shrink-0">
              {profilePhoto ? (
                <img src={getPhotoUrl(profilePhoto)} alt="Profile" className="h-24 w-24 rounded-2xl object-cover ring-4 ring-white shadow-md" />
              ) : (
                <div className="flex h-24 w-24 items-center justify-center rounded-2xl bg-indigo-100 ring-4 ring-white shadow-md">
                  <User size={36} className="text-indigo-500" />
                </div>
              )}
              {uploadingPhoto && (
                <div className="absolute inset-0 flex items-center justify-center rounded-2xl bg-black/40">
                  <Loader2 size={22} className="animate-spin text-white" />
                </div>
              )}
              <label htmlFor="profile-photo-input" title="Change photo"
                className="absolute -bottom-1.5 -right-1.5 cursor-pointer rounded-full bg-indigo-600 p-2 text-white shadow-md ring-2 ring-white transition-colors hover:bg-indigo-700">
                <Camera size={14} />
                <input id="profile-photo-input" type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="hidden" onChange={handlePhotoChange} disabled={uploadingPhoto} />
              </label>
            </div>
            <div className="min-w-0 flex-1 pb-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-xl font-extrabold text-slate-900">{displayName}</h1>
                <RoleBadge role={currentUser?.role} label={currentUser?.roleLabel} />
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                {profile.email && <span className="inline-flex items-center gap-1.5"><Mail size={13} /> {profile.email}</span>}
                {profile.phone && <span className="inline-flex items-center gap-1.5"><Phone size={13} /> {profile.phone}</span>}
                {currentUser?.createdAt && (
                  <span className="inline-flex items-center gap-1.5"><CalendarDays size={13} /> Member since {new Date(currentUser.createdAt).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })}</span>
                )}
              </div>
            </div>
            {profilePhoto && (
              <button type="button" onClick={handleRemovePhoto} disabled={uploadingPhoto}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-red-500 transition-colors hover:bg-red-50 disabled:opacity-50">
                <Trash2 size={13} /> Remove photo
              </button>
            )}
          </div>
          <p className="mt-3 text-[11px] text-slate-400">Photo: JPG, PNG, WEBP or GIF, up to 5MB.</p>
        </div>
      </section>

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          {/* Personal information */}
          <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex items-center gap-3 border-b border-slate-100 px-5 py-4">
              <span className="rounded-xl bg-indigo-50 p-2.5 text-indigo-600"><User size={18} /></span>
              <div>
                <h2 className="text-base font-bold text-slate-900">Personal information</h2>
                <p className="text-xs text-slate-500">Update your name, email and phone number.</p>
              </div>
            </div>
            <form onSubmit={handleProfileSubmit} className="space-y-4 px-5 py-5">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <label className={labelCls}>Full name</label>
                  <div className={inputBox}>
                    <User size={16} className={iconCls} />
                    <input type="text" name="fullName" value={profile.fullName} onChange={handleProfileChange} className={inputCls} placeholder="Your full name" />
                  </div>
                </div>
                <div>
                  <label className={labelCls}>Username</label>
                  <div className={inputBox}>
                    <ShieldCheck size={16} className={iconCls} />
                    <input type="text" value={currentUser.username} disabled className={`${inputCls} cursor-not-allowed bg-slate-100 text-slate-500`} />
                  </div>
                </div>
                <div>
                  <label className={labelCls}>Email address</label>
                  <div className={inputBox}>
                    <Mail size={16} className={iconCls} />
                    <input type="email" name="email" value={profile.email} onChange={handleProfileChange} className={inputCls} placeholder="name@example.com" />
                  </div>
                </div>
                <div>
                  <label className={labelCls}>Phone number</label>
                  <div className={inputBox}>
                    <Phone size={16} className={iconCls} />
                    <input type="tel" name="phone" value={profile.phone} onChange={handleProfileChange} className={inputCls} placeholder="10-digit mobile number" />
                  </div>
                </div>
              </div>
              <div className="flex justify-end border-t border-slate-100 pt-4">
                <button type="submit" disabled={savingProfile}
                  className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:pointer-events-none disabled:opacity-70">
                  {savingProfile ? <><Loader2 size={16} className="animate-spin" /> Saving...</> : <><Save size={16} /> Save profile</>}
                </button>
              </div>
            </form>
          </section>

          {/* Change password (dropdown, closed until needed) */}
          <div id="profile-password">
          <AccordionSection icon={KeyRound} title="Change password" open={passwordOpen} onToggle={() => setPasswordOpen((v) => !v)}>
            <form onSubmit={handlePasswordSubmit} className="space-y-4">
              <p className="text-xs text-slate-500">Use a long, random password. At least 6 characters.</p>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="md:col-span-2 md:max-w-[calc(50%-0.5rem)]">
                  <label className={labelCls}>Old password</label>
                  <div className={inputBox}>
                    <Lock size={16} className={iconCls} />
                    <input type={showPassword.old ? "text" : "password"} name="oldPassword" value={passwordForm.oldPassword} onChange={handlePasswordChange} className={inputCls} required placeholder="••••••••" />
                    <button type="button" onClick={() => togglePasswordVisibility('old')} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600">
                      {showPassword.old ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </div>
                <div>
                  <label className={labelCls}>New password</label>
                  <div className={inputBox}>
                    <Lock size={16} className={iconCls} />
                    <input type={showPassword.new ? "text" : "password"} name="newPassword" value={passwordForm.newPassword} onChange={handlePasswordChange} className={inputCls} required placeholder="••••••••" />
                    <button type="button" onClick={() => togglePasswordVisibility('new')} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600">
                      {showPassword.new ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </div>
                <div>
                  <label className={labelCls}>Confirm new password</label>
                  <div className={inputBox}>
                    <Lock size={16} className={iconCls} />
                    <input type={showPassword.confirm ? "text" : "password"} name="confirmPassword" value={passwordForm.confirmPassword} onChange={handlePasswordChange} className={inputCls} required placeholder="••••••••" />
                    <button type="button" onClick={() => togglePasswordVisibility('confirm')} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600">
                      {showPassword.confirm ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </div>
              </div>
              <div className="flex justify-end border-t border-slate-100 pt-4">
                <button type="submit" disabled={savingPassword}
                  className="inline-flex items-center gap-2 rounded-lg bg-slate-800 px-5 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-slate-900 disabled:pointer-events-none disabled:opacity-70">
                  {savingPassword ? <><Loader2 size={16} className="animate-spin" /> Updating...</> : <><Save size={16} /> Update password</>}
                </button>
              </div>
            </form>
          </AccordionSection>
          </div>
        </div>

        <div className="space-y-5">
          {/* Role & access */}
          <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex items-center gap-3 border-b border-slate-100 px-5 py-4">
              <span className="rounded-xl bg-sky-50 p-2.5 text-sky-600"><ShieldCheck size={18} /></span>
              <div>
                <h2 className="text-base font-bold text-slate-900">Role &amp; access</h2>
                <p className="text-xs text-slate-500">What your account can see and do.</p>
              </div>
            </div>
            <div className="space-y-4 px-5 py-4">
              {isPendingApproval ? (
                <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-medium text-amber-700">
                  <AlertCircle size={16} className="mt-0.5 shrink-0" />
                  Your signup request is pending. An Admin needs to approve it and assign you a role before you get access.
                </div>
              ) : (
                <>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-slate-600">Role</span>
                    <RoleBadge role={currentUser?.role} label={currentUser?.roleLabel} />
                  </div>

                  <div>
                    <p className="mb-2 flex items-center gap-2 text-xs font-semibold text-slate-600"><PermissionsIcon size={14} className="text-slate-400" /> Modules you can access ({grantedPermissionLabels.length})</p>
                    {grantedPermissionLabels.length ? (
                      <>
                        <div className="flex flex-wrap gap-1.5">
                          {modulesShown.map((label) => (
                            <span key={label} className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-600">{label}</span>
                          ))}
                        </div>
                        {grantedPermissionLabels.length > 12 && (
                          <button type="button" onClick={() => setShowAllModules((v) => !v)} className="mt-2 text-xs font-bold text-indigo-600 hover:underline">
                            {showAllModules ? "Show fewer" : `Show all ${grantedPermissionLabels.length}`}
                          </button>
                        )}
                      </>
                    ) : (
                      <p className="text-xs italic text-slate-400">No modules assigned yet.</p>
                    )}
                  </div>

                  <div>
                    <p className="mb-2 flex items-center gap-2 text-xs font-semibold text-slate-600"><Building2 size={14} className="text-slate-400" /> Company access</p>
                    {currentUser?.allCompaniesAccess ? (
                      <p className="text-xs text-slate-500">Full access to all companies.</p>
                    ) : availableCompanies?.length ? (
                      <div className="flex flex-wrap gap-1.5">
                        {availableCompanies.map((c) => (
                          <span key={c.guid} className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-600">{c.name}</span>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs italic text-slate-400">No company access assigned yet.</p>
                    )}
                  </div>
                </>
              )}
            </div>
          </section>

          {/* Notifications */}
          <section id="profile-notifications" className="rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex items-center gap-3 border-b border-slate-100 px-5 py-4">
              <span className="rounded-xl bg-amber-50 p-2.5 text-amber-600"><Bell size={18} /></span>
              <div>
                <h2 className="text-base font-bold text-slate-900">Notifications</h2>
                <p className="text-xs text-slate-500">In-app alerts: order updates, contract uploads and more.</p>
              </div>
            </div>
            <div className="flex items-center justify-between gap-4 px-5 py-4">
              <div className="flex items-center gap-3">
                {notificationsEnabled ? <Bell size={17} className="text-indigo-500" /> : <BellOff size={17} className="text-slate-400" />}
                <div>
                  <p className="text-sm font-semibold text-slate-700">{notificationsEnabled ? 'Notifications are on' : 'Notifications are off'}</p>
                  <p className="text-xs text-slate-400">{notificationsEnabled ? "You'll get new notifications as they happen." : "You won't get new notifications until you turn this on."}</p>
                </div>
              </div>
              <button type="button" onClick={handleToggleNotifications} disabled={savingNotifPref} role="switch" aria-checked={notificationsEnabled} aria-label="Notifications"
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 transition-colors duration-200 focus:outline-none disabled:opacity-60 ${notificationsEnabled ? 'bg-indigo-600 border-indigo-600' : 'bg-slate-200 border-slate-200'}`}>
                <span className={`inline-block h-5 w-5 rounded-full bg-white shadow-md transition-transform duration-200 ${notificationsEnabled ? 'translate-x-5' : 'translate-x-0'}`} />
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
