import { AsyncLocalStorage } from "async_hooks";

// Lets deep code (a file save) tell the request that is running that the file went to the server's local uploads
// folder instead of Google Drive. withErrorHandling reads it afterwards and adds an X-Storage-Notice header, and the
// browser shows a message to the person who uploaded.
const store = new AsyncLocalStorage();

export const runWithStorageNotice = (fn) => store.run({ local: false, reason: "" }, fn);
export function markLocalStorage(reason = "") {
  const s = store.getStore();
  if (s) { s.local = true; if (reason && !s.reason) s.reason = reason; }
}
export const getStorageNotice = () => store.getStore() || null;
