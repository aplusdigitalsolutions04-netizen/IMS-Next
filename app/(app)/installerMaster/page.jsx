"use client";
import React from "react";
import InstallerMaster from "@/components/installerMaster/InstallerMaster";
import { getStoredUser } from "@/lib/client/auth";

export default function InstallerMasterPage() {
  const currentUser = typeof window !== "undefined" ? getStoredUser() : null;
  return <InstallerMaster currentUser={currentUser} />;
}
