"use client";
import React, { useCallback } from "react";
import { useSearchParams } from "next/navigation";
import Billing from "@/components/billing/Billing";
import { getStoredUser } from "@/lib/client/auth";
import { useAppData } from "@/lib/client/AppDataContext";
import { printerService } from "@/lib/services/api";

export default function BillingPage() {
    let currentUser = null;
    if (typeof window !== "undefined") {
        currentUser = getStoredUser();
    }
    const { models, serials, dispatches, refreshData } = useAppData();
    const searchParams = useSearchParams();
    const initialDayFilter = searchParams.get("day") || "all";
    const initialCustomStart = searchParams.get("start") || "";
    const initialCustomEnd = searchParams.get("end") || "";
    // from a notification: show just that order (and open the Payment tab for a payment notice)
    const initialSearch = searchParams.get("find") || "";
    const initialTab = searchParams.get("tab") || "";

    const handleUpdate = useCallback(
        async (ids, updatedData) => {
            await printerService.updateDispatch(ids, updatedData);
            await refreshData();
        },
        [refreshData]
    );

    return (
        <Billing
            models={models}
            serials={serials}
            dispatches={dispatches}
            currentUser={currentUser}
            onUpdate={handleUpdate}
            onRefresh={refreshData}
            initialDayFilter={initialDayFilter}
            initialCustomStart={initialCustomStart}
            initialCustomEnd={initialCustomEnd}
            initialSearch={initialSearch}
            initialTab={initialTab}
        />
    );
}
