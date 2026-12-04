import { pgTable, serial, integer, text, timestamp, jsonb, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { branches } from "./ecoclean";

export type ShiftSummary = {
  completed: number;
  pending: number;
  active: number;
  serviceMinutes: number;
  orderNumbers: string[];
  pendingOrderNumbers: string[];
};

export const branchShifts = pgTable("ecoclean_branch_shifts", {
  id: serial("id").primaryKey(),
  branchId: integer("branch_id").notNull().references(() => branches.id),
  branchName: text("branch_name").notNull(),
  openedBy: text("opened_by").notNull(),
  openedByName: text("opened_by_name").notNull(),
  closedBy: text("closed_by"),
  openedAt: timestamp("opened_at", { withTimezone: true }).notNull().defaultNow(),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  notes: text("notes").notNull().default(""),
  summary: jsonb("summary").$type<ShiftSummary>(),
}, (t) => [uniqueIndex("ecoclean_one_open_branch_shift").on(t.branchId).where(sql`${t.closedAt} is null`)]);

export const workerShifts = pgTable("ecoclean_worker_shifts", {
  id: serial("id").primaryKey(),
  branchShiftId: integer("branch_shift_id").notNull().references(() => branchShifts.id),
  branchId: integer("branch_id").notNull().references(() => branches.id),
  branchName: text("branch_name").notNull(),
  userId: text("user_id").notNull(),
  workerName: text("worker_name").notNull(),
  openedAt: timestamp("opened_at", { withTimezone: true }).notNull().defaultNow(),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  notes: text("notes").notNull().default(""),
  summary: jsonb("summary").$type<ShiftSummary>(),
}, (t) => [uniqueIndex("ecoclean_one_open_worker_shift").on(t.userId).where(sql`${t.closedAt} is null`)]);

export const branchShiftInsertSchema = createInsertSchema(branchShifts).omit({ id: true, openedAt: true });
export const workerShiftInsertSchema = createInsertSchema(workerShifts).omit({ id: true, openedAt: true });
export type BranchShift = typeof branchShifts.$inferSelect;
export type WorkerShift = typeof workerShifts.$inferSelect;
