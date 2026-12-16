"use client";
import React from "react";
import Users from "@/components/users/Users";
import { getStoredUser } from "@/lib/client/auth";

// "Add user" is a drawer over the Users list — this route just opens it.
export default function NewUserPage() {
    let currentUser = null;
    if (typeof window !== "undefined") {
        currentUser = getStoredUser();
    }

    return <Users currentUser={currentUser} initialDrawer={{ mode: "new" }} />;
}
