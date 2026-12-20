import { NextResponse } from "next/server";
import { v4 as uuidv4 } from "uuid";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireAuth, requireCompany, authorizeMasterWrite } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { createNotification } from "@/lib/notifications";

export const POST = withErrorHandling(async (request) => {
  const body = await parseJsonBody(request);
  const user = await authenticateRequest(request);
  requireAuth(user);
  requireCompany(user);

  const { CategoryId, CategoryName, ShowMrp } = body;
  const showMrpBit = ShowMrp ? 1 : 0;
  let finalCategoryId = CategoryId;
  const isCreate = !(CategoryId && CategoryId !== "0" && CategoryId !== 0 && CategoryId !== "");
  authorizeMasterWrite(user, "category", { isCreate });
  if (CategoryId && CategoryId !== "0" && CategoryId !== 0 && CategoryId !== "") {
    await mysqlPool.execute("UPDATE inventorycategorymaster SET categoryName = ?, showMrp = ? WHERE categoryId = ? AND companyGuid = ?", [CategoryName, showMrpBit, CategoryId, user.companyId]);
  } else {
    finalCategoryId = uuidv4();
    await mysqlPool.execute("INSERT INTO inventorycategorymaster (categoryId, companyGuid, categoryName, showMrp) VALUES (?, ?, ?, ?)", [finalCategoryId, user.companyId, CategoryName, showMrpBit]);
    // Contract Workflow gives each stage's work to the employee of the product category, so whoever manages the workflow is told
    // that a new category exists and needs an employee (Contract Workflow Setup > the stage > employee categories).
    await createNotification(mysqlPool, {
      targetRole: "Admin", targetEditFlag: "allow_manage_workflow",
      title: "New product category created",
      message: `Category "${String(CategoryName || "").slice(0, 100)}" was added. In Contract Workflow Setup, choose which employee should get the contracts of this category.`,
      type: "info", priority: "high", link: "/contractWorkflowSetup", companyGuid: user.companyId,
    });
  }
  return NextResponse.json({ message: "Success", categoryId: finalCategoryId });
});
