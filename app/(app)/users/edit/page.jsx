"use client";
import React, { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import Users from "@/components/users/Users";
import { getStoredUser } from "@/lib/client/auth";

// "Edit user" is a drawer over the Users list — this route just opens it for ?id=.
function EditUserContent() {
    const id = useSearchParams().get("id");
    let currentUser = null;
    if (typeof window !== "undefined") {
        currentUser = getStoredUser();
    }
    return <Users currentUser={currentUser} initialDrawer={id ? { mode: "edit", id } : null} />;
}

export default function EditUserPage() {
    return (
        <Suspense fallback={<div className="p-10 text-center text-slate-500">Loading...</div>}>
            <EditUserContent />
        </Suspense>
    );
}
