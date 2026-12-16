import { redirect } from "next/navigation";

// Reports moved out of Settings and is now "Business Reports" in the main menu.
// next.config.mjs also redirects /reports; this is the fallback for the page itself.
export default function ReportsRedirect() {
    redirect("/businessReports");
}
