import { Router, type Request, type Response } from "express";
import { clerkClient } from "@clerk/express";
import { eq } from "drizzle-orm";
import { db, branches, staffBranchAssignments } from "@workspace/db";
import { CreateBranchBody, UpdateBranchBody, AssignStaffBranchBody, GetBranchesResponse, CreateBranchResponse, UpdateBranchResponse } from "@workspace/api-zod";
import { branchHasActiveOrders, setStaffBranch, staffBranchId, workerHasLiveService } from "../lib/branch-access";

type Authorize = (req: Request, res: Response) => Promise<{ userId: string } | null>;
type Audit = (actor: string, action: string, description: string) => Promise<unknown>;

export function branchRoutes(authorize: Authorize, audit: Audit) {
  const router = Router();
  router.get("/branches", async (req, res): Promise<void> => {
    if (!await authorize(req, res)) return;
    res.set("Cache-Control", "no-store");
    res.json(GetBranchesResponse.parse(await db.select().from(branches).orderBy(branches.id)));
  });
  router.post("/branches", async (req, res): Promise<void> => {
    const actor = await authorize(req, res);
    if (!actor) return;
    const input = CreateBranchBody.safeParse(req.body);
    if (!input.success || !input.data.name.trim()) {
      res.status(400).json({ error: "Indica un nombre válido para la sucursal" }); return;
    }
    const [branch] = await db.insert(branches).values({
      name: input.data.name.trim(), address: input.data.address.trim(),
    }).returning();
    await audit(actor.userId, "SUCURSAL_CREADA", `Sucursal creada: ${branch.name}`);
    res.status(201).json(CreateBranchResponse.parse(branch));
  });
  router.patch("/branches/:id", async (req, res): Promise<void> => {
    const actor = await authorize(req, res);
    if (!actor) return;
    const id = Number(req.params.id);
    const input = UpdateBranchBody.safeParse(req.body);
    if (!Number.isSafeInteger(id) || !input.success || input.data.name?.trim() === "" || Object.keys(input.data).length === 0) {
      res.status(400).json({ error: "Datos de sucursal inválidos" }); return;
    }
    const [existing] = await db.select().from(branches).where(eq(branches.id, id)).limit(1);
    if (!existing) { res.status(404).json({ error: "Sucursal no encontrada" }); return; }
    if (input.data.active === false) {
      const [assigned] = await db.select().from(staffBranchAssignments).where(eq(staffBranchAssignments.branchId, id)).limit(1);
      if (id === 1 || assigned || await branchHasActiveOrders(id)) {
        res.status(409).json({ error: "No se puede desactivar la sucursal original ni una con personas asignadas u órdenes pendientes. Reasigna el equipo y finaliza las órdenes primero." }); return;
      }
    }
    const [saved] = await db.update(branches).set({
      ...input.data,
      ...(input.data.name !== undefined ? { name: input.data.name.trim() } : {}),
      ...(input.data.address !== undefined ? { address: input.data.address.trim() } : {}),
      updatedAt: new Date(),
    }).where(eq(branches.id, id)).returning();
    await audit(actor.userId, "SUCURSAL_ACTUALIZADA", `Sucursal ${id}: ${saved.name}, ${saved.active ? "activa" : "inactiva"}`);
    res.json(UpdateBranchResponse.parse(saved));
  });
  router.put("/branches/assignments", async (req, res): Promise<void> => {
    const actor = await authorize(req, res);
    if (!actor) return;
    const parsed = AssignStaffBranchBody.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: "Asignación inválida" }); return; }
    const email = parsed.data.email.trim().toLowerCase();
    const branchId = parsed.data.branchId;
    const [branch] = await db.select().from(branches).where(eq(branches.id, branchId)).limit(1);
    if (!branch?.active) { res.status(400).json({ error: "Elige una sucursal activa" }); return; }
    const users = await clerkClient.users.getUserList({ emailAddress: [email], limit: 1 });
    const user = users.data[0];
    if (!user) {
      let found = false;
      for (let offset = 0; ; offset += 100) {
        const invitations = await clerkClient.invitations.getInvitationList({ status: "pending", limit: 100, offset });
        if (invitations.data.some(invitation => invitation.emailAddress.toLowerCase() === email)) { found = true; break; }
        if (offset + invitations.data.length >= invitations.totalCount || invitations.data.length === 0) break;
      }
      if (!found) { res.status(404).json({ error: "Invita primero a esta persona al sistema" }); return; }
    }
    if (user?.publicMetadata.role === "ADMIN" && user.id !== actor.userId) {
      res.status(403).json({ error: "Cada ADMIN debe elegir su propia sucursal de trabajo" }); return;
    }
    const previous = await staffBranchId(email);
    if (user?.publicMetadata.role === "OPERADOR" && previous !== branchId &&
      await workerHasLiveService(user.id, [user.firstName, user.lastName].filter(Boolean).join(" "), previous)) {
      res.status(409).json({ error: "Este trabajador tiene un servicio o turno abierto. Debe cerrarlo antes de trasladarse de sucursal." }); return;
    }
    await setStaffBranch(email, branchId);
    await audit(actor.userId, "SUCURSAL_ASIGNADA", `Cuenta ${email}: sucursal ${previous} → ${branchId} (${branch.name})`);
    res.json({ email, branchId });
  });
  return router;
}
