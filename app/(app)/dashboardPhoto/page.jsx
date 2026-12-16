"use client";
import React from "react";
import DashboardPhotoSettings from "@/components/settings/DashboardPhotoSettings";
import { getStoredUser } from "@/lib/client/auth";
import { hasPermission } from "@/lib/client/rbac";

export default function DashboardPhotoPage() {
    const user = typeof window !== "undefined" ? getStoredUser() : null;
    if (!user) return null;
    if (!hasPermission(user, "dash_bannerPhoto")) {
        return <p className="p-6 text-sm text-slate-500">You do not have permission to change the dashboard photo.</p>;
    }
    return (
        <div className="p-6">
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-800 mb-1">Dashboard Settings</h1>
            <p className="text-sm text-slate-400 mb-4">The welcome banner photo and text, and which blocks the Dashboard shows.</p>
            <DashboardPhotoSettings />
        </div>
    );
}
