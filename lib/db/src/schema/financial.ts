import { integer, pgTable, serial, text, timestamp, uniqueIndex, boolean } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { branches } from "./ecoclean";

export const monthlyStaffFinance = pgTable("ecoclean_monthly_staff_finance", {
  id: serial("id").primaryKey(),
  branchId: integer("branch_id").notNull().references(() => branches.id),
  month: text("month").notNull(),
  userId: text("user_id").notNull(),
  displayName: text("display_name").notNull(),
  role: text("role").notNull(),
  baseSalary: integer("base_salary").notNull().default(553000),
  absences: integer("absences").notNull().default(0),
  complaints: integer("complaints").notNull().default(0),
  reviewed: boolean("reviewed").notNull().default(false),
  updatedBy: text("updated_by").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("ecoclean_monthly_staff_finance_scope").on(table.branchId, table.month, table.userId),
]);

export const branchFinanceMonths = pgTable("ecoclean_branch_finance_months", {
  id: serial("id").primaryKey(),
  branchId: integer("branch_id").notNull().references(() => branches.id),
  month: text("month").notNull(),
  ufValueClp: integer("uf_value_clp").notNull().default(40266),
  rentEnabled: boolean("rent_enabled").notNull().default(false),
  managementCost: integer("management_cost").notNull().default(1875000),
  commonExpenses: integer("common_expenses").notNull().default(200000),
  suppliesCost: integer("supplies_cost").notNull().default(500000),
  electricityCost: integer("electricity_cost").notNull().default(150000),
  updatedBy: text("updated_by").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("ecoclean_branch_finance_month_scope").on(table.branchId, table.month),
]);

export const monthlyStaffFinanceInsertSchema = createInsertSchema(monthlyStaffFinance).omit({ id: true, updatedAt: true });
export const branchFinanceMonthInsertSchema = createInsertSchema(branchFinanceMonths).omit({ id: true, updatedAt: true });

export type MonthlyStaffFinance = typeof monthlyStaffFinance.$inferSelect;
export type BranchFinanceMonth = typeof branchFinanceMonths.$inferSelect;
