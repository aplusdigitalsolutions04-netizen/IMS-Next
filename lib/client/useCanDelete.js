"use client";
import { useEffect, useState } from "react";
import { getStoredUser } from "@/lib/client/auth";

// Whether the signed-in user may delete in a given area: an Admin always, anyone else only when their role has the
// "Delete ..." box ticked in Manage Roles (the user object carries it as allow_delete_<key>). It only decides whether the
// Delete button is SHOWN; every delete route checks the same permission on the server as well.
export const userCanDelete = (user, key) => !!user && (user.role === "Admin" || !!user[`allow_delete_${key}`]);

// Starts as false and turns true once the page has loaded, so the button never flashes for people who must not see it.
export function useCanDelete(key) {
  const [ok, setOk] = useState(false);
  useEffect(() => { setOk(userCanDelete(getStoredUser(), key)); }, [key]);
  return ok;
}
