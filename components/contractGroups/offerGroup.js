import Swal from "sweetalert2";
import { contractGroupsService } from "@/lib/services/contractGroupsService";

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const errMsg = (err, fallback) => err?.response?.data?.message || fallback;

const describe = (g) =>
  `${g.name} (matched on ${g.matchedOn.join(" + ")} · ${g.contractCount} contract${g.contractCount === 1 ? "" : "s"}${g.companyName ? ` · ${g.companyName}` : ""})`;

/**
 * Called after a contract is saved. Shows the Contract Group it belongs to by the group's combination
 * (GSTIN, address, or any other combination a group was made with):
 *   one group   -> offer to add the contract to it
 *   2+ groups   -> the contract fits several groups, so the user chooses which one it goes to
 *   none        -> nothing is shown
 * Returns the name of the group it was added to, or null. Never throws: a user without Contract Group
 * access (or a failed lookup) simply gets no question.
 */
export async function offerGroupForContract(contractGuid) {
  if (!contractGuid) return null;
  let groups;
  try {
    groups = await contractGroupsService.matchContract(contractGuid);
  } catch {
    return null;
  }
  if (!groups?.length) return null;

  let chosen;
  if (groups.length === 1) {
    const r = await Swal.fire({
      icon: "info", title: "This contract belongs to a group",
      html: `<div style="text-align:left;font-size:14px">${esc(describe(groups[0]))}</div>`,
      showCancelButton: true, confirmButtonText: "Add to this group", cancelButtonText: "Not now",
    });
    if (!r.isConfirmed) return null;
    chosen = groups[0];
  } else {
    const r = await Swal.fire({
      icon: "question", title: "Which group should this contract join?",
      text: "It matches more than one group. Choose one (a contract can be in only one group).",
      input: "radio", inputOptions: Object.fromEntries(groups.map((g) => [g.guid, describe(g)])),
      inputValidator: (v) => (v ? null : "Choose a group."),
      showCancelButton: true, confirmButtonText: "Add to group", cancelButtonText: "Skip",
    });
    if (!r.isConfirmed) return null;
    chosen = groups.find((g) => g.guid === r.value);
  }

  try {
    await contractGroupsService.addSources(chosen.guid, { contractGuids: [contractGuid], orderGuids: [] });
    return chosen.name;
  } catch (err) {
    await Swal.fire("Could not add to the group", errMsg(err, "Failed to add the contract to the group."), "error");
    return null;
  }
}
