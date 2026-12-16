import Swal from "sweetalert2";

// Shown when the server answers with X-Storage-Notice: the uploaded file went to the server's uploads folder, not Google Drive.
let lastShown = 0;
export function onStorageNotice(response) {
  try {
    if (typeof window === "undefined" || response?.headers?.["x-storage-notice"] !== "local") return;
    if (Date.now() - lastShown < 8000) return; // one message for a batch of files
    lastShown = Date.now();
    Swal.fire({
      toast: true, position: "top-end", icon: "info", timer: 7000, timerProgressBar: true, showConfirmButton: false,
      title: "File saved in the uploads folder",
      text: "Google Drive is not connected, so this file went to the server's uploads folder (not Drive).",
    });
  } catch { /* a message is never worth breaking a request */ }
}
