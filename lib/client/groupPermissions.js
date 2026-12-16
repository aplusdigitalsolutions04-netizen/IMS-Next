"use client";
import { getStoredUser } from "@/lib/client/auth";

// Contract Groups: what the signed-in person may DO (the "Contract Groups: ..." checkboxes in Manage Roles / Users). Admin always can.
// The server checks the same flags; this only hides the buttons a person could not use.
export const canGroup = (flag) => {
  const u = getStoredUser();
  return u?.role === "Admin" || !!u?.[flag];
};
