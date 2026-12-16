"use client";
import React, { useEffect, useState } from "react";
import api, { setCourierAccountHeader } from "@/lib/client/apiClient";

// Which courier account a booking uses (Courier Settings > accounts of the company).
//  - the company has no account of its own  -> nothing is shown, the shared settings are used
//  - exactly one account                    -> it is used automatically, nothing is shown
//  - more than one                          -> a dropdown asks which one (the default is preselected)
// While mounted, every API call carries the chosen account (X-Courier-Account). `children` (optional) are shown
// once the account is known and are re-created when it changes, so their own loading uses the right account.
export default function CourierAccountGate({ provider, onChange, label = "Courier account", children = null }) {
  const [accounts, setAccounts] = useState(null);
  const [guid, setGuid] = useState("");

  useEffect(() => {
    let alive = true;
    setAccounts(null);
    api.get(`/courier-accounts/available?provider=${encodeURIComponent(provider)}`)
      .then((r) => {
        if (!alive) return;
        const list = r.data?.accounts || [];
        setAccounts(list);
        setGuid((list.find((a) => a.isDefault) || list[0])?.guid || "");
      })
      .catch(() => { if (alive) { setAccounts([]); setGuid(""); } });
    return () => { alive = false; };
  }, [provider]);

  // Set while rendering (not in an effect) so a child's own first request already carries the account.
  if (accounts !== null) setCourierAccountHeader(guid || null);
  useEffect(() => () => setCourierAccountHeader(null), []);
  useEffect(() => { if (accounts !== null && onChange) onChange(guid || ""); }, [accounts, guid]); // eslint-disable-line react-hooks/exhaustive-deps

  if (accounts === null) return null;
  return (
    <>
      {accounts.length > 1 && (
        <div className="flex items-center gap-2 flex-wrap p-3 bg-amber-50 border border-amber-200 rounded-2xl">
          <label className="text-xs font-bold text-amber-800">{label}</label>
          <select value={guid} onChange={(e) => setGuid(e.target.value)}
            className="border border-amber-300 bg-white px-3 py-2 rounded-xl text-sm font-semibold outline-none focus:ring-2 focus:ring-amber-300">
            {accounts.map((a) => <option key={a.guid} value={a.guid}>{a.name}{a.isDefault ? " (default)" : ""}</option>)}
          </select>
        </div>
      )}
      {children && <React.Fragment key={guid}>{children}</React.Fragment>}
    </>
  );
}
