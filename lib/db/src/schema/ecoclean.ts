import { relations } from "drizzle-orm";
import {
  integer,
  pgEnum,
  pgTable,
  serial,
  text,
  timestamp,
  boolean,
  jsonb,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";

export const orderStatusEnum = pgEnum("order_status", [
  "INGRESADO",
  "EN_SERVICIO",
  "LISTO",
  "PENDIENTE_DE_PAGO",
  "PAGADO",
  "ENTREGADO",
  "ANULADO",
]);

export const paymentMethodEnum = pgEnum("payment_method", [
  "EFECTIVO",
  "DEBITO",
  "CREDITO",
]);

export const services = pgTable("ecoclean_services", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  category: text("category").notNull().default("GENERAL"),
  price: integer("price").notNull(),
  priceSmall: integer("price_small"),
  priceMedium: integer("price_medium"),
  priceLarge: integer("price_large"),
  estimatedMinutes: integer("estimated_minutes"),
  estimatedMinutesSmall: integer("estimated_minutes_small"),
  estimatedMinutesMedium: integer("estimated_minutes_medium"),
  estimatedMinutesLarge: integer("estimated_minutes_large"),
  sortOrder: integer("sort_order").notNull().default(0),
  active: boolean("active").notNull().default(true),
});

export const branches = pgTable("ecoclean_branches", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  address: text("address").notNull().default(""),
  active: boolean("active").notNull().default(true),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const staffBranchAssignments = pgTable("ecoclean_staff_branches", {
  email: text("email").primaryKey(),
  branchId: integer("branch_id").notNull().references(() => branches.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const orders = pgTable("ecoclean_orders", {
  id: serial("id").primaryKey(),
  branchId: integer("branch_id").notNull().default(1),
  branchName: text("branch_name").notNull().default(""),
  plate: text("plate").notNull(),
  customer: text("customer").notNull(),
  phone: text("phone").notNull().default(""),
  customerEmail: text("customer_email"),
  receiptEmailStatus: text("receipt_email_status").notNull().default("NO_ENVIADO"),
  receiptSentAt: timestamp("receipt_sent_at", { withTimezone: true }),
  serviceId: integer("service_id").references(() => services.id),
  serviceName: text("service_name").notNull(),
  estimatedMinutes: integer("estimated_minutes"),
  serviceStartedAt: timestamp("service_started_at", { withTimezone: true }),
  serviceFinishedAt: timestamp("service_finished_at", { withTimezone: true }),
  workerCount: integer("worker_count"),
  workerName: text("worker_name"),
  assignedWorkerId: text("assigned_worker_id"),
  assignedWorkerName: text("assigned_worker_name"),
  workerUserId: text("worker_user_id"),
  workerShiftId: integer("worker_shift_id"),
  workerPartnerName: text("worker_partner_name"),
  workerPartnerJoinedAt: timestamp("worker_partner_joined_at", { withTimezone: true }),
  customerStatusTokenHash: text("customer_status_token_hash"),
  vehicleSize: text("vehicle_size").notNull().default("MEDIANO"),
  subtotal: integer("subtotal"),
  discountType: text("discount_type"),
  discountValue: integer("discount_value"),
  discountAmount: integer("discount_amount").notNull().default(0),
  price: integer("price").notNull(),
  backupNotificationStatus: text("backup_notification_status").notNull().default("NO_CONFIGURADO"),
  backupNotificationEmail: text("backup_notification_email"),
  backupNotifiedAt: timestamp("backup_notified_at", { withTimezone: true }),
  status: orderStatusEnum("status").notNull().default("INGRESADO"),
  paymentMethod: paymentMethodEnum("payment_method"),
  enteredBy: text("entered_by").notNull().default("Supervisor de sucursal"),
  lastActionBy: text("last_action_by").notNull().default("Supervisor de sucursal"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const importedSales = pgTable("ecoclean_imported_sales", {
  id: serial("id").primaryKey(),
  sourceImportKey: text("source_import_key").notNull().unique(),
  orderId: integer("order_id").notNull().references(() => orders.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const customerStatusTokens = pgTable("ecoclean_customer_status_tokens", {
  id: serial("id").primaryKey(),
  orderId: integer("order_id").notNull().references(() => orders.id),
  tokenHash: text("token_hash").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
});

export const workerPairingCodes = pgTable("ecoclean_worker_pairing_codes", {
  id: serial("id").primaryKey(),
  email: text("email").notNull(),
  invitationId: text("invitation_id").notNull(),
  codeHash: text("code_hash").notNull().unique(),
  createdBy: text("created_by").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const workerDeviceBindings = pgTable("ecoclean_worker_device_bindings", {
  id: serial("id").primaryKey(),
  userId: text("user_id").notNull().unique(),
  deviceTokenHash: text("device_token_hash").notNull(),
  deviceName: text("device_name").notNull(),
  boundAt: timestamp("bound_at", { withTimezone: true }).notNull().defaultNow(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const workerStatusNotifications = pgTable("ecoclean_worker_status_notifications", {
  id: serial("id").primaryKey(),
  orderId: integer("order_id").notNull().references(() => orders.id),
  stage: text("stage").notNull(),
  status: text("status").notNull().default("ENVIANDO"),
  attempts: integer("attempts").notNull().default(1),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  lastError: text("last_error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [uniqueIndex("ecoclean_worker_status_notification_order_stage").on(table.orderId, table.stage)]);

export const notificationSettings = pgTable("ecoclean_notification_settings", {
  id: integer("id").primaryKey().default(1),
  backupEmail: text("backup_email"),
  backupNotificationsEnabled: boolean("backup_notifications_enabled").notNull().default(false),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const managementSettings = pgTable("ecoclean_management_settings", {
  id: integer("id").primaryKey().default(1),
  parameters: jsonb("parameters").$type<Record<string, number>>().notNull().default({}),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const branchSettings = pgTable("ecoclean_branch_settings", {
  id: integer("id").primaryKey().default(1),
  name: text("name").notNull(),
  address: text("address").notNull().default(""),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const auditEvents = pgTable("ecoclean_audit_events", {
  id: serial("id").primaryKey(),
  action: text("action").notNull(),
  description: text("description").notNull(),
  actor: text("actor").notNull(),
  severity: text("severity").notNull().default("INFO"),
  orderId: integer("order_id").references(() => orders.id),
  timestamp: timestamp("timestamp", { withTimezone: true }).notNull().defaultNow(),
});

export const serviceInsertSchema = createInsertSchema(services).omit({ id: true });
export const orderInsertSchema = createInsertSchema(orders).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export const auditInsertSchema = createInsertSchema(auditEvents).omit({
  id: true,
  timestamp: true,
});

export type Service = typeof services.$inferSelect;
export type Order = typeof orders.$inferSelect;
export type AuditEvent = typeof auditEvents.$inferSelect;
export type OrderStatus = (typeof orderStatusEnum.enumValues)[number];

export const servicesRelations = relations(services, ({ many }) => ({
  orders: many(orders),
}));

export const ordersRelations = relations(orders, ({ one, many }) => ({
  service: one(services, {
    fields: [orders.serviceId],
    references: [services.id],
  }),
  auditEvents: many(auditEvents),
}));

export const auditEventsRelations = relations(auditEvents, ({ one }) => ({
  order: one(orders, {
    fields: [auditEvents.orderId],
    references: [orders.id],
  }),
}));