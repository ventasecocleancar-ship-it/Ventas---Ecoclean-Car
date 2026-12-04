import { and, eq, isNull, sql } from "drizzle-orm";
import { clerkClient } from "@clerk/express";
import { db, orders, auditEvents, branchShifts, workerShifts, type ShiftSummary } from "@workspace/db";
import { staffBranchId } from "./branch-access";
import { orderBarcode } from "./order-receipt";

export type WorkforceActor = { userId: string; displayName: string; role: string };
export type WorkforceTx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export class WorkforceError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export async function lockBranch(tx: WorkforceTx, branchId: number) {
  await tx.execute(sql`select pg_advisory_xact_lock(74108, ${branchId})`);
}
export async function workforceAudit(tx: WorkforceTx, actor: string, action: string, description: string, orderId?: number) {
  await tx.insert(auditEvents).values({ actor, action, description, orderId: orderId ?? null });
}
export async function resolveWorker(workerId: string | null | undefined, branchId: number) {
  if (!workerId) return null;
  try {
    const user = await clerkClient.users.getUser(workerId);
    const email = user.emailAddresses.find(e => e.id === user.primaryEmailAddressId)?.emailAddress ?? "";
    if (user.banned || user.publicMetadata.role !== "OPERADOR" || await staffBranchId(email) !== branchId) {
      throw new WorkforceError(400, "Selecciona un trabajador activo de esta sucursal");
    }
    return { id: user.id, name: [user.firstName, user.lastName].filter(Boolean).join(" ") || email };
  } catch (error) {
    if (error instanceof WorkforceError) throw error;
    throw new WorkforceError(400, "El trabajador ya no está disponible. Actualiza el equipo.");
  }
}
type SummaryOrder = Pick<typeof orders.$inferSelect, "id" | "status" | "serviceStartedAt" | "serviceFinishedAt">;
export function summarizeShift(completed: SummaryOrder[], pending: SummaryOrder[], active: SummaryOrder[]): ShiftSummary {
  return {
    completed: completed.length, pending: pending.length, active: active.length,
    serviceMinutes: completed.reduce((sum, order) => sum + (order.serviceStartedAt && order.serviceFinishedAt
      ? Math.max(0, Math.round((order.serviceFinishedAt.getTime() - order.serviceStartedAt.getTime()) / 60000)) : 0), 0),
    orderNumbers: completed.map(o => orderBarcode(o.id)),
    pendingOrderNumbers: pending.map(o => orderBarcode(o.id)),
  };
}
export function shiftSummary(
  shift: typeof workerShifts.$inferSelect | typeof branchShifts.$inferSelect,
  rows: typeof orders.$inferSelect[],
): ShiftSummary {
  if (shift.closedAt && shift.summary) return shift.summary;
  const isWorker = "userId" in shift;
  const workerMatches = (o: typeof orders.$inferSelect) => !isWorker ||
    o.workerUserId === shift.userId ||
    (!o.workerUserId && o.workerName?.trim().toLowerCase() === shift.workerName.trim().toLowerCase()) ||
    o.workerPartnerName?.trim().toLowerCase() === shift.workerName.trim().toLowerCase();
  const completed = rows.filter(o => o.status !== "ANULADO" && o.serviceFinishedAt && (
    isWorker ? o.workerShiftId === shift.id :
      o.serviceFinishedAt >= shift.openedAt && (!shift.closedAt || o.serviceFinishedAt <= shift.closedAt)
  ));
  const pending = rows.filter(o => o.status === "INGRESADO" && (!isWorker || o.assignedWorkerId === shift.userId));
  const active = rows.filter(o => o.status === "EN_SERVICIO" && workerMatches(o));
  return summarizeShift(completed, pending, active);
}
export function serializeShift(
  shift: typeof workerShifts.$inferSelect | typeof branchShifts.$inferSelect,
  rows: typeof orders.$inferSelect[],
) {
  return {
    id: shift.id, branchId: shift.branchId, branchName: shift.branchName,
    workerName: "workerName" in shift ? shift.workerName : shift.openedByName,
    userId: "userId" in shift ? shift.userId : null,
    openedAt: shift.openedAt.toISOString(), closedAt: shift.closedAt?.toISOString() ?? null,
    notes: shift.notes, summary: shiftSummary(shift, rows),
  };
}
export async function requireOpenWorkerShift(tx: WorkforceTx, branchId: number, userId: string) {
  const [branch] = await tx.select().from(branchShifts)
    .where(and(eq(branchShifts.branchId, branchId), isNull(branchShifts.closedAt))).limit(1);
  const [shift] = await tx.select().from(workerShifts)
    .where(and(eq(workerShifts.userId, userId), eq(workerShifts.branchId, branchId), isNull(workerShifts.closedAt))).limit(1);
  if (!branch || !shift || shift.branchShiftId !== branch.id) {
    throw new WorkforceError(409, "Inicia tu turno antes del servicio. El supervisor debe abrir primero el turno de sucursal.");
  }
  return shift;
}
