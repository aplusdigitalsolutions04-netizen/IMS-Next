import Swal from "sweetalert2";
import { contractsService } from "@/lib/services/contractsService";

// Before a draft order is made from a contract, every product must be a real Item Master item. This checks them and,
// for anything missing, asks to add it (through the Add Product wizard) or to reuse a similar existing item.
// `promptAddProduct(product)` opens the wizard and resolves with the new itemVariantId, or null when it was closed.
// Returns the product list with itemVariantId filled in, or null when the user cancelled / a product stayed unresolved
// (the reason has already been shown). Shared by the Contracts tab and the Contract Workflow.
export async function linkProductsForDraft(products, promptAddProduct) {
  // Products already linked to inventory (itemVariantId set, e.g. from the
  // Contract Save wizard) are already known-good — re-checking by name can
  // false-negative if the linked item's name differs slightly, so skip them.
  const toCheck = products.filter((p) => !p.itemVariantId && p.productName).map((p) => ({ productName: p.productName, model: p.model }));
  let results = [];
  try {
    results = toCheck.length > 0 ? await contractsService.checkProductsInInventory(toCheck) : [];
  } catch (err) {
    console.error("Inventory check failed:", err);
    Swal.fire("Error", "Failed to check products against inventory", "error");
    return null;
  }

  const notCreated = () => {
    Swal.fire("Draft not created", "Every product must be added to inventory before creating the order draft.", "warning");
    return null;
  };

  let updated = [...products];
  for (const r of results) {
    if (r.exists && r.matchedBy === "name") continue;

    if (r.exists && (r.matchedBy === "model" || r.matchedBy === "ai")) {
      const choice = await Swal.fire({
        title: r.matchedBy === "ai" ? "Similar product in inventory" : "Model already in inventory",
        text: r.matchedBy === "ai"
          ? `AI thinks "${r.productName}" is the same product as the existing item "${r.matchedName}" in your inventory. Use it, or create a separate new item?`
          : `The model for "${r.productName}" matches an existing item ("${r.matchedName}") in your inventory. Use it, or create a separate new item?`,
        icon: "question",
        showDenyButton: true,
        showCancelButton: true,
        confirmButtonText: r.matchedBy === "ai" ? "Use Existing Item" : "Use Existing Model",
        denyButtonText: "Create New",
        cancelButtonText: "Cancel",
      });
      if (choice.isConfirmed) {
        updated = updated.map((p) => (p.productName === r.productName ? { ...p, itemVariantId: r.itemVariantId } : p));
        continue;
      }
      if (choice.isDenied) {
        const product = updated.find((p) => p.productName === r.productName);
        const itemVariantId = await promptAddProduct(product);
        if (!itemVariantId) return notCreated();
        updated = updated.map((p) => (p.productName === r.productName ? { ...p, itemVariantId } : p));
        continue;
      }
      return notCreated();
    }

    const confirm = await Swal.fire({
      title: "Product not in inventory",
      text: `This product ("${r.productName}") is not available in your inventory. It must be added before an order draft can be created.`,
      icon: "question",
      showCancelButton: true,
      confirmButtonText: "Add Product",
      cancelButtonText: "Cancel",
    });
    if (!confirm.isConfirmed) return notCreated();
    const product = updated.find((p) => p.productName === r.productName);
    const itemVariantId = await promptAddProduct(product);
    if (!itemVariantId) return notCreated();
    updated = updated.map((p) => (p.productName === r.productName ? { ...p, itemVariantId } : p));
  }
  return updated;
}
