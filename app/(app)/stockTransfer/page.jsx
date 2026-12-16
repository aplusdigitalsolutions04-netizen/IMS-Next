import { redirect } from "next/navigation";

// The old single page was split into three: Sent by us / Billing / Coming to us.
export default function StockTransferPage() {
  redirect("/stockTransferSent");
}
