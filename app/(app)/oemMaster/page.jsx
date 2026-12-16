"use client";
import React from "react";
import OemMaster from "@/components/oemMaster/OemMaster";
import { getStoredUser } from "@/lib/client/auth";

export default function OemMasterPage() {
  const currentUser = typeof window !== "undefined" ? getStoredUser() : null;
  return <OemMaster currentUser={currentUser} />;
}
