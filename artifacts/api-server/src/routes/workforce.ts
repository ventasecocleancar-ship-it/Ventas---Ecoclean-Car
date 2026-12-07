import { Router, type Request, type Response } from "express";
import { getAuth } from "@clerk/express";
import { and, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { db, branches, orders, workerShifts, branchShifts, type Order } from "@workspace/db";
import {
  GetWorkforceQueryParams, GetWorkforceResponse, GetWorkerShiftResponse,
  GetWorkforceHistoryQueryParams, GetWorkforceHistoryResponse,
  OpenBranchShiftBody, CloseBranchShiftBody, CloseWorkerShiftBody,
  AssignOrderWorkerBody, AssignOrderWorkerParams,
} from "@workspace/api-zod";
import { requestBranchIds } from "../lib/branch-access";
import {
  type WorkforceActor, WorkforceError, lockBranch, workforceAudit,
  resolveWorker, serializeShift, shiftSummary,
} from "../lib/workforce";

export function workforceRoutes(
  actorFor: (req: Request) => WorkforceActor | undefined,
  requireDevice: (req: Request, res: Response) => Promise<WorkforceActor | null>,
  serializeOrder: (order: Order) => unknown,
) {
  const router = Router();
  const handler = (fn: (req: Request, res: Response, actor: WorkforceActor) => Promise<void>, worker = false) =>
    async (req: Request, res: Response): Promise<void> => {
      try {
        const actor = worker ? await requireDevice(req, res) : actorFor(req);
        if (!actor) { if (!res.headersSent) res.status(401).json({ error: "Inicia sesión para gestionar turnos" }); return; }
        if (!getAuth(req).userId) { res.status(401).json({ error: "Los turnos requieren una cuenta real" }); return; }
        if (!worker && !["ADMIN", "SUPERVISOR"].includes(actor.role)) {
          res.status(403).json({ error: "Solo ADMIN o SUPERVISOR puede gestionar turnos y asignaciones" }); return;
        }
        await fn(req, res, actor);
      } catch (error) {
        if (error instanceof WorkforceError) { res.status(error.status).json({ error: error.message }); return; }
        if ((error as { code?: string }).code === "23505") {
          res.status(409).json({ error: "Ya existe un turno abierto. Actualiza la pantalla." }); return;
        }
        throw error;
      }
    };
  async function branchFor(req: Request, actor: WorkforceActor, requested?: number) {
    const own = requestBranchIds.get(req) ?? 1;
    const branchId = requested ?? own;
    if (actor.role !== "ADMIN" && branchId !== own) throw new WorkforceError(403, "Solo puedes operar tu sucursal");
    const [branch] = await db.select().from(branches).where(eq(branches.id, branchId)).limit(1);
    if (!branch) throw new WorkforceError(404, "Sucursal no encontrada");
    return branch;
  }
  router.get("/workforce", handler(async (req, res, actor) => {
    const query = GetWorkforceQueryParams.safeParse(req.query);
    if (!query.success) { res.status(400).json({ error: "Sucursal inválida" }); return; }
    const branch = await branchFor(req, actor, query.data.branchId);
    const result = await db.transaction(async tx => {
      await lockBranch(tx, branch.id);
      const rows = await tx.select().from(orders).where(eq(orders.branchId, branch.id));
      const sessions = await tx.select().from(branchShifts).where(eq(branchShifts.branchId, branch.id)).orderBy(desc(branchShifts.openedAt)).limit(50);
      const allWorkerShifts = await tx.select().from(workerShifts).where(eq(workerShifts.branchId, branch.id)).orderBy(desc(workerShifts.openedAt));
      const openWorkers = allWorkerShifts.filter(s => !s.closedAt);
      const visibleWorkers = [...openWorkers, ...allWorkerShifts.filter(s => s.closedAt).slice(0, 100)];
      const current = sessions.find(s => !s.closedAt);
      return {
        branchId: branch.id, branchName: branch.name,
        branchShift: current ? serializeShift(current, rows) : null,
        branchHistory: sessions.filter(s => s.closedAt).map(s => serializeShift(s, rows)),
        workerShifts: visibleWorkers.map(s => serializeShift(s, rows)), openWorkerCount: openWorkers.length,
      };
    });
    res.set("Cache-Control", "no-store").json(GetWorkforceResponse.parse(result));
  }));
  router.get("/workforce/history", handler(async (req, res, actor) => {
    const query = GetWorkforceHistoryQueryParams.safeParse(req.query);
    const validDate = (value?: string) => !value || (
      /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
      new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
    );
    if (!query.success || !validDate(query.data?.from) || !validDate(query.data?.to) ||
      (query.data?.from && query.data?.to && query.data.from > query.data.to)) {
      res.status(400).json({ error: "Revisa el rango de fechas y los filtros" }); return;
    }

    const branchId = query.data.branchId ?? (actor.role === "ADMIN" ? undefined : requestBranchIds.get(req) ?? 1);
    if (query.data.branchId !== undefined) await branchFor(req, actor, query.data.branchId);
    const branchFilters = branchId === undefined ? [] : [eq(branchShifts.branchId, branchId)];
    const workerBranchFilters = branchId === undefined ? [] : [eq(workerShifts.branchId, branchId)];
    const branchDateFilters = [
      ...(query.data.from ? [sql`(${branchShifts.closedAt} AT TIME ZONE 'America/Santiago')::date >= ${query.data.from}::date`] : []),
      ...(query.data.to ? [sql`(${branchShifts.closedAt} AT TIME ZONE 'America/Santiago')::date <= ${query.data.to}::date`] : []),
    ];
    const workerDateFilters = [
      ...(query.data.from ? [sql`(${workerShifts.closedAt} AT TIME ZONE 'America/Santiago')::date >= ${query.data.from}::date`] : []),
      ...(query.data.to ? [sql`(${workerShifts.closedAt} AT TIME ZONE 'America/Santiago')::date <= ${query.data.to}::date`] : []),
    ];

    const [branchRows, workerRows, workerOptions] = await Promise.all([
      db.select().from(branchShifts).where(and(isNotNull(branchShifts.closedAt), ...branchFilters, ...branchDateFilters))
        .orderBy(desc(branchShifts.closedAt)),
      db.select().from(workerShifts).where(and(
        isNotNull(workerShifts.closedAt), ...workerBranchFilters, ...workerDateFilters,
        ...(query.data.workerId ? [eq(workerShifts.userId, query.data.workerId)] : []),
      )).orderBy(desc(workerShifts.closedAt)),
      db.select({ userId: workerShifts.userId, workerName: workerShifts.workerName }).from(workerShifts)
        .where(and(isNotNull(workerShifts.closedAt), ...workerBranchFilters, ...workerDateFilters))
        .orderBy(desc(workerShifts.closedAt)),
    ]);
    const workerMap = new Map<string, { userId: string; workerName: string }>();
    for (const worker of workerOptions) if (!workerMap.has(worker.userId)) workerMap.set(worker.userId, worker);
    const workers = [...workerMap.values()].sort((a, b) => a.workerName.localeCompare(b.workerName, "es"));
    res.set("Cache-Control", "no-store").json(GetWorkforceHistoryResponse.parse({
      branchHistory: branchRows.map(shift => serializeShift(shift, [])),
      workerShifts: workerRows.map(shift => serializeShift(shift, [])),
      workers,
    }));
  }));
  router.post("/workforce/branch/open", handler(async (req, res, actor) => {
    const parsed = OpenBranchShiftBody.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: "Revisa la sucursal y las observaciones" }); return; }
    const branch = await branchFor(req, actor, parsed.data.branchId);
    if (!branch.active) throw new WorkforceError(409, "La sucursal está desactivada");
    const shift = await db.transaction(async tx => {
      await lockBranch(tx, branch.id);
      const [open] = await tx.select().from(branchShifts).where(and(eq(branchShifts.branchId, branch.id), isNull(branchShifts.closedAt)));
      if (open) throw new WorkforceError(409, "La sucursal ya tiene un turno abierto");
      const [created] = await tx.insert(branchShifts).values({
        branchId: branch.id, branchName: branch.name, openedBy: actor.userId, openedByName: actor.displayName,
        notes: parsed.data.notes?.trim() ?? "",
      }).returning();
      await workforceAudit(tx, actor.userId, "TURNO_SUCURSAL_ABIERTO", `${branch.name}: turno ${created.id} abierto`);
      const rows = await tx.select().from(orders).where(eq(orders.branchId, branch.id));
      return serializeShift(created, rows);
    });
    res.status(201).json(shift);
  }));
  router.post("/workforce/branch/close", handler(async (req, res, actor) => {
    const parsed = CloseBranchShiftBody.safeParse(req.body);
    if (!parsed.success || !parsed.data.expectedShiftId) { res.status(400).json({ error: "Confirma el turno que deseas cerrar" }); return; }
    const branch = await branchFor(req, actor, parsed.data.branchId);
    const result = await db.transaction(async tx => {
      await lockBranch(tx, branch.id);
      const [shift] = await tx.select().from(branchShifts)
        .where(and(eq(branchShifts.branchId, branch.id), isNull(branchShifts.closedAt))).limit(1);
      if (!shift || shift.id !== parsed.data.expectedShiftId) throw new WorkforceError(409, "El turno cambió o ya fue cerrado. Actualiza la pantalla.");
      const rows = await tx.select().from(orders).where(eq(orders.branchId, branch.id));
      const summary = shiftSummary(shift, rows);
      if (summary.active) throw new WorkforceError(409, `Hay ${summary.active} servicio(s) en curso. Deben finalizarse antes del cierre.`);
      const openWorkers = await tx.select({ id: workerShifts.id }).from(workerShifts)
        .where(and(eq(workerShifts.branchId, branch.id), isNull(workerShifts.closedAt)));
      if (openWorkers.length) throw new WorkforceError(409, `Faltan ${openWorkers.length} turno(s) individuales por cerrar.`);
      const notes = parsed.data.notes?.trim() ?? "";
      if (summary.pending && !notes) throw new WorkforceError(400, "Explica en observaciones qué ocurrirá con los servicios pendientes.");
      const [closed] = await tx.update(branchShifts).set({
        closedAt: new Date(), closedBy: actor.userId, notes: [shift.notes, notes].filter(Boolean).join("\n"), summary,
      }).where(eq(branchShifts.id, shift.id)).returning();
      await workforceAudit(tx, actor.userId, "TURNO_SUCURSAL_CERRADO",
        `${branch.name}: turno ${shift.id}; ${summary.completed} finalizados, ${summary.pending} pendientes. ${notes}`);
      return serializeShift(closed, rows);
    });
    res.json(result);
  }));
  router.get("/worker/shift", handler(async (req, res, actor) => {
    const branchId = requestBranchIds.get(req) ?? 1;
    const result = await db.transaction(async tx => {
      await lockBranch(tx, branchId);
      const rows = await tx.select().from(orders).where(eq(orders.branchId, branchId));
      // Closed snapshots remain visible even if the worker later moves branch.
      const shifts = await tx.select().from(workerShifts).where(eq(workerShifts.userId, actor.userId)).orderBy(desc(workerShifts.openedAt)).limit(50);
      const [branch] = await tx.select().from(branchShifts).where(and(eq(branchShifts.branchId, branchId), isNull(branchShifts.closedAt))).limit(1);
      const current = shifts.find(s => !s.closedAt);
      return {
        currentShift: current ? serializeShift(current, rows) : null,
        history: shifts.filter(s => s.closedAt).map(s => serializeShift(s, rows)), branchOpen: Boolean(branch),
      };
    });
    res.set("Cache-Control", "no-store").json(GetWorkerShiftResponse.parse(result));
  }, true));
  router.post("/worker/shift/open", handler(async (req, res, actor) => {
    const branch = await branchFor(req, actor);
    const result = await db.transaction(async tx => {
      await lockBranch(tx, branch.id);
      const [session] = await tx.select().from(branchShifts).where(and(eq(branchShifts.branchId, branch.id), isNull(branchShifts.closedAt))).limit(1);
      if (!session) throw new WorkforceError(409, "El supervisor debe abrir primero el turno de la sucursal.");
      const [existing] = await tx.select().from(workerShifts).where(and(eq(workerShifts.userId, actor.userId), isNull(workerShifts.closedAt))).limit(1);
      if (existing) throw new WorkforceError(409, "Ya tienes un turno abierto");
      const [created] = await tx.insert(workerShifts).values({
        branchShiftId: session.id, branchId: branch.id, branchName: branch.name,
        userId: actor.userId, workerName: actor.displayName,
      }).returning();
      await workforceAudit(tx, actor.userId, "TURNO_INDIVIDUAL_ABIERTO", `${actor.displayName}: turno ${created.id} en ${branch.name}`);
      const rows = await tx.select().from(orders).where(eq(orders.branchId, branch.id));
      return serializeShift(created, rows);
    });
    res.status(201).json(result);
  }, true));
  router.post("/worker/shift/close", handler(async (req, res, actor) => {
    const parsed = CloseWorkerShiftBody.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: "Confirma el turno y revisa las observaciones" }); return; }
    const branchId = requestBranchIds.get(req) ?? 1;
    const result = await db.transaction(async tx => {
      await lockBranch(tx, branchId);
      const [shift] = await tx.select().from(workerShifts).where(and(
        eq(workerShifts.userId, actor.userId), eq(workerShifts.branchId, branchId), isNull(workerShifts.closedAt),
      )).limit(1);
      if (!shift || shift.id !== parsed.data.expectedShiftId) throw new WorkforceError(409, "Tu turno cambió o ya fue cerrado. Actualiza la pantalla.");
      const rows = await tx.select().from(orders).where(eq(orders.branchId, branchId));
      const summary = shiftSummary(shift, rows);
      if (summary.active) throw new WorkforceError(409, "Tienes servicios en curso. Finalízalos antes de cerrar tu turno.");
      const notes = parsed.data.notes?.trim() ?? "";
      if (summary.pending && !notes) throw new WorkforceError(400, "Deja observaciones sobre tus servicios asignados pendientes.");
      const [closed] = await tx.update(workerShifts).set({ closedAt: new Date(), notes, summary }).where(eq(workerShifts.id, shift.id)).returning();
      await workforceAudit(tx, actor.userId, "TURNO_INDIVIDUAL_CERRADO",
        `${actor.displayName}: turno ${shift.id}; ${summary.completed} finalizados, ${summary.pending} pendientes. ${notes}`);
      return serializeShift(closed, rows);
    });
    res.json(result);
  }, true));
  router.put("/orders/:id/assignment", handler(async (req, res, actor) => {
    const params = AssignOrderWorkerParams.safeParse(req.params);
    const input = AssignOrderWorkerBody.safeParse(req.body);
    if (!params.success || !input.success) { res.status(400).json({ error: "Selecciona una orden y un trabajador válidos" }); return; }
    const [order] = await db.select().from(orders).where(eq(orders.id, params.data.id)).limit(1);
    if (!order || (actor.role !== "ADMIN" && order.branchId !== requestBranchIds.get(req))) throw new WorkforceError(404, "Orden no encontrada");
    const worker = await resolveWorker(input.data.workerId, order.branchId);
    const updated = await db.transaction(async tx => {
      await lockBranch(tx, order.branchId);
      const [updated] = await tx.update(orders).set({
        assignedWorkerId: worker?.id ?? null, assignedWorkerName: worker?.name ?? null,
        lastActionBy: actor.userId, updatedAt: new Date(),
      }).where(and(eq(orders.id, order.id), eq(orders.status, "INGRESADO"), isNull(orders.serviceStartedAt))).returning();
      if (!updated) throw new WorkforceError(409, "Solo puedes cambiar al responsable antes de iniciar el servicio");
      await workforceAudit(tx, actor.userId, "TRABAJADOR_ASIGNADO",
        `Responsable: ${worker?.name ?? "sin asignar"}`, order.id);
      return updated;
    });
    res.json(serializeOrder(updated));
  }));
  return router;
}
