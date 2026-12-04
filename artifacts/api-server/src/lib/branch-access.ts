import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { db, branches, branchSettings, staffBranchAssignments, orders, auditEvents, workerShifts, branchShifts } from "@workspace/db";
import type { Request } from "express";

export const requestBranchIds = new WeakMap<Request, number>();
let initialized: Promise<void> | undefined;

export function ensureBranches() {
  if (!initialized) {
    initialized = db.transaction(async tx => {
      const [legacy] = await tx.select().from(branchSettings).where(eq(branchSettings.id, 1)).limit(1);
      const inserted = await tx.insert(branches).values({
        id: 1, name: legacy?.name ?? "Vitacura",
        address: legacy?.address ?? "Av. Nueva Costanera 3900 · Santiago",
      }).onConflictDoNothing().returning({ id: branches.id });
      if (inserted.length) {
        await tx.execute(sql`SELECT setval(pg_get_serial_sequence('ecoclean_branches', 'id'), GREATEST((SELECT MAX(id) FROM ecoclean_branches), 1))`);
      }
    }).catch(error => { initialized = undefined; throw error; });
  }
  return initialized;
}

export async function staffBranchId(email: string) {
  const [assignment] = await db.select().from(staffBranchAssignments)
    .where(eq(staffBranchAssignments.email, email.trim().toLowerCase())).limit(1);
  // Existing accounts keep the original branch until ADMIN explicitly assigns another.
  return assignment?.branchId ?? 1;
}

export async function setStaffBranch(email: string, branchId: number) {
  const normalized = email.trim().toLowerCase();
  await db.insert(staffBranchAssignments).values({ email: normalized, branchId })
    .onConflictDoUpdate({ target: staffBranchAssignments.email, set: { branchId, updatedAt: new Date() } });
}

export async function currentBranch(req: Request) {
  const id = requestBranchIds.get(req) ?? 1;
  const [branch] = await db.select().from(branches).where(eq(branches.id, id)).limit(1);
  return branch;
}

export async function branchHasActiveOrders(branchId: number) {
  const [shift] = await db.select({ id: branchShifts.id }).from(branchShifts)
    .where(and(eq(branchShifts.branchId, branchId), isNull(branchShifts.closedAt))).limit(1);
  if (shift) return true;
  const [order] = await db.select({ id: orders.id }).from(orders).where(and(
    eq(orders.branchId, branchId),
    inArray(orders.status, ["INGRESADO", "EN_SERVICIO", "LISTO", "PENDIENTE_DE_PAGO", "PAGADO"]),
  )).limit(1);
  return Boolean(order);
}

export async function workerHasLiveService(userId: string, displayName: string, branchId: number) {
  const [shift] = await db.select({ id: workerShifts.id }).from(workerShifts)
    .where(and(eq(workerShifts.userId, userId), isNull(workerShifts.closedAt))).limit(1);
  if (shift) return true;
  const name = displayName.trim().toLowerCase();
  const [active] = await db.select({ id: orders.id }).from(orders)
    .leftJoin(auditEvents, eq(auditEvents.orderId, orders.id))
    .where(and(
      eq(orders.branchId, branchId), eq(orders.status, "EN_SERVICIO"),
      or(eq(auditEvents.actor, userId), ...(name ? [
        sql`lower(trim(${orders.workerName})) = ${name}`,
        sql`lower(trim(${orders.workerPartnerName})) = ${name}`,
      ] : [])),
    )).limit(1);
  return Boolean(active);
}
