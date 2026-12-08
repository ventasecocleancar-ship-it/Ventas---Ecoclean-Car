import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { and, asc, desc, eq, gt, ilike, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { Router, type IRouter, type Request, type ErrorRequestHandler } from "express";
import { clerkClient, getAuth } from "@clerk/express";
import {
  CreateOrderBody,
  CreateServiceBody,
  ReorderServicesBody,
  ReorderServicesResponse,
  StartWorkerServiceBody,
  AddWorkerPartnerBody,
  GetOrdersQueryParams,
  InviteUserBody,
  RecordPaymentBody,
  UpdateServiceBody,
  UpdateOrderBody,
  UpdateOrderStatusBody,
  UpdateNotificationSettingsBody,
  CreateWorkerInvitationBody,
  PairWorkerDeviceBody,
  GetWorkerTeamResponse,
  RegenerateWorkerPairingLinkParams,
  RevokeWorkerDeviceParams,
  UpdateBranchSettingsBody,
  GetBranchSettingsResponse,
  GetManagementReportQueryParams,
  GetManagementReportResponse,
  SaveMonthlyStaffFinanceBody,
  SaveMonthlyStaffFinanceResponse,
} from "@workspace/api-zod";
import { db } from "@workspace/db";
import {
  createOrderBarcodePng,
  orderBarcode,
  sendBackupServiceCompletedNotification,
  sendOrderReceipt,
  sendWorkerStageNotification,
} from "../lib/order-receipt";
import { calculateOrderDiscount, recalculateOrderDiscount } from "../lib/order-pricing";
import { acceptedInvitationRole } from "../lib/invitation-role";
import { isCompleteServiceOrder } from "../lib/service-order";
import {
  BASELINE_OPERATOR_COUNT,
  BASELINE_SUPERVISOR_COUNT,
  DEFAULT_OPERATOR_LIQUID_BASE,
  DEFAULT_SUPERVISOR_LIQUID_BASE,
  calculateBreakEvenNet,
  calculateMonthlySalesBonus,
  calculateVariableRentRate,
  grossBreakEvenIncludingIva,
  SALES_BONUS_GROSS_FLOOR,
} from "../lib/financial-math";
import { ensureBranches, staffBranchId, setStaffBranch, currentBranch, requestBranchIds } from "../lib/branch-access";
import { branchRoutes } from "./branches";
import { branchResource } from "../lib/branch-policy";
import { workforceRoutes } from "./workforce";
import { WorkforceError, lockBranch, requireOpenWorkerShift, resolveWorker, workforceAudit } from "../lib/workforce";
import {
  auditEvents,
  customerStatusTokens,
  importedSales,
  notificationSettings,
  managementSettings,
  branchSettings,
  branches,
  staffBranchAssignments,
  orders,
  services,
  workerDeviceBindings,
  workerPairingCodes,
  workerStatusNotifications,
  monthlyStaffFinance,
  branchFinanceMonths,
  type AuditEvent,
  type Order,
} from "@workspace/db/schema";

const router: IRouter = Router();

const statuses = [
  "INGRESADO",
  "EN_SERVICIO",
  "LISTO",
  "PENDIENTE_DE_PAGO",
  "PAGADO",
  "ENTREGADO",
  "ANULADO",
] as const;

const paymentMethods = ["EFECTIVO", "DEBITO", "CREDITO"] as const;
type PaymentMethod = (typeof paymentMethods)[number];
type OrderStatus = (typeof statuses)[number];
const receiptEmailStatuses = ["NO_ENVIADO", "ENVIANDO", "ENVIADO", "FALLIDO"] as const;
type ReceiptEmailStatus = (typeof receiptEmailStatuses)[number];
const discountTypes = ["PORCENTAJE", "MONTO"] as const;
type DiscountType = (typeof discountTypes)[number];
const backupNotificationStatuses = ["NO_CONFIGURADO", "NO_ENVIADO", "ENVIANDO", "ENVIADO", "FALLIDO"] as const;
type BackupNotificationStatus = (typeof backupNotificationStatuses)[number];
const userRoles = ["ADMIN", "SUPERVISOR", "CAJERO", "OPERADOR"] as const;
type UserRole = (typeof userRoles)[number];
const serviceCategories = ["LAVADO", "ADICIONAL", "ESPECIALIZADO", "GENERAL"] as const;
const vehicleSizes = ["PEQUENO", "MEDIANO", "GRANDE"] as const;
type ServiceCategory = (typeof serviceCategories)[number];
type VehicleSize = (typeof vehicleSizes)[number];
type RequestActor = {
  userId: string;
  displayName: string;
  role: UserRole;
  email?: string;
};

const requestActors = new WeakMap<Request, RequestActor>();
const actorCache = new Map<string, { actor: RequestActor; expiresAt: number }>();
const actorCacheTtlMs = 30_000;

const catalogSeed: Array<typeof services.$inferInsert> = [
  { name: "Lavado Exterior", description: "Lavado exterior del vehículo.", category: "LAVADO", price: 17990, priceSmall: 15990, priceMedium: 17990, priceLarge: 19990 },
  { name: "Limpieza Interior", description: "Limpieza de interior del vehículo.", category: "LAVADO", price: 16990, priceSmall: 14990, priceMedium: 16990, priceLarge: 17990 },
  { name: "Lavado Full (Ext + Int)", description: "Lavado completo interior y exterior.", category: "LAVADO", price: 29990, priceSmall: 27990, priceMedium: 29990, priceLarge: 31990 },
  { name: "Encerado Express (Cera Sintética)", description: "Aplicación de cera sintética en el exterior.", category: "ADICIONAL", price: 8990, priceSmall: 6990, priceMedium: 8990, priceLarge: 10990 },
  { name: "Restauración de Color (Cera de Color)", description: "Tratamiento de restauración de color de carrocería.", category: "ADICIONAL", price: 10990, priceSmall: 8990, priceMedium: 10990, priceLarge: 12990 },
  { name: "Renovado de Plásticos (Vinilo)", description: "Renovación de plásticos interiores con vinilo.", category: "ADICIONAL", price: 8990, priceSmall: 7990, priceMedium: 8990, priceLarge: 10990 },
  { name: "Aspirado Pet Lover", description: "Aspirado para mascotas; adicional a la limpieza interior.", category: "ADICIONAL", price: 6990, priceSmall: 5990, priceMedium: 6990, priceLarge: 7990 },
  { name: "Extra Sucio", description: "Adicional para suciedad intensa sobre el lavado exterior.", category: "ADICIONAL", price: 7990, priceSmall: 6990, priceMedium: 7990, priceLarge: 8990 },
  { name: "Sanitizado", description: "Sanitizado interior del vehículo.", category: "ESPECIALIZADO", price: 14990, priceSmall: 9990, priceMedium: 14990, priceLarge: 19990 },
  { name: "Sanitizado + Tratamiento Mata Olores", description: "Sanitizado interior con tratamiento mata olores.", category: "ESPECIALIZADO", price: 19990, priceSmall: 14990, priceMedium: 19990, priceLarge: 24990 },
  { name: "Limpieza de Tapiz de Tela · 1 Asiento", description: "Limpieza de tapiz de tela.", category: "ESPECIALIZADO", price: 24990, priceSmall: 19990, priceMedium: 24990, priceLarge: 29990 },
  { name: "Limpieza de Tapiz de Tela · 2 Asientos", description: "Limpieza de tapiz de tela.", category: "ESPECIALIZADO", price: 34990, priceSmall: 29990, priceMedium: 34990, priceLarge: 39990 },
  { name: "Limpieza de Tapiz de Tela · 5 Asientos", description: "Limpieza de tapiz de tela.", category: "ESPECIALIZADO", price: 54990, priceSmall: 49990, priceMedium: 54990, priceLarge: 59990 },
  { name: "Limpieza de Tapiz de Cuero · 1 Asiento", description: "Limpieza de tapiz de cuero.", category: "ESPECIALIZADO", price: 19990, priceSmall: 14990, priceMedium: 19990, priceLarge: 24990 },
  { name: "Limpieza de Tapiz de Cuero · 2 Asientos", description: "Limpieza de tapiz de cuero.", category: "ESPECIALIZADO", price: 29990, priceSmall: 24990, priceMedium: 29990, priceLarge: 34990 },
  { name: "Limpieza de Tapiz de Cuero · 5 Asientos", description: "Limpieza de tapiz de cuero.", category: "ESPECIALIZADO", price: 44990, priceSmall: 39990, priceMedium: 44990, priceLarge: 49990 },
  { name: "Limpieza de Alfombra de Techo", description: "Limpieza de alfombra interior del techo.", category: "ESPECIALIZADO", price: 29990, priceSmall: 24990, priceMedium: 29990, priceLarge: 34990 },
  { name: "Limpieza de Alfombras de Piso", description: "Limpieza de alfombras interiores del piso.", category: "ESPECIALIZADO", price: 34990, priceSmall: 29990, priceMedium: 34990, priceLarge: 39990 },
  { name: "Descontaminación de Plásticos + Sellado UV", description: "Descontaminación interior de plásticos y sellado UV.", category: "ESPECIALIZADO", price: 44990, priceSmall: 39990, priceMedium: 44990, priceLarge: 49990 },
  { name: "Pulido de 1 Faro", description: "Pulido exterior de un faro.", category: "ESPECIALIZADO", price: 19990, priceSmall: 14990, priceMedium: 19990, priceLarge: 24990 },
  { name: "Pulido de 2 Faros", description: "Pulido exterior de dos faros.", category: "ESPECIALIZADO", price: 29990, priceSmall: 24990, priceMedium: 29990, priceLarge: 34990 },
  { name: "Pulido de 4 Faros (Delanteros + Traseros)", description: "Pulido exterior de faros delanteros y traseros.", category: "ESPECIALIZADO", price: 34990, priceSmall: 29990, priceMedium: 34990, priceLarge: 39990 },
  { name: "Pulido de Carrocería por Pieza", description: "Pulido de una pieza de carrocería.", category: "ESPECIALIZADO", price: 19990, priceSmall: 14990, priceMedium: 19990, priceLarge: 24990 },
  { name: "Pulido de Carrocería + Abrillantador", description: "Pulido de carrocería con abrillantador.", category: "ESPECIALIZADO", price: 169990, priceSmall: 139990, priceMedium: 169990, priceLarge: 189990 },
  { name: "Sellado Cerámico + Pulido de Carrocería", description: "Sellado cerámico y pulido de carrocería.", category: "ESPECIALIZADO", price: 224990, priceSmall: 199990, priceMedium: 224990, priceLarge: 249990 },
  { name: "Lavado de Motor", description: "Limpieza de motor.", category: "ESPECIALIZADO", price: 24990, priceSmall: 19990, priceMedium: 24990, priceLarge: 29990 },
  { name: "Grabado de Patente por Vidrio", description: "Grabado de patente en cada vidrio.", category: "ESPECIALIZADO", price: 7990, priceSmall: 7990, priceMedium: 7990, priceLarge: 7990 },
];

function actorFor(req: Request) {
  const actor = requestActors.get(req);
  if (actor) return actor.userId;
  const userId = getAuth(req).userId;
  if (userId) return userId;
  if (process.env.NODE_ENV === "development") return "Supervisor de sucursal (demo)";
  return null;
}

function requireActor(req: Request, res: Parameters<Parameters<IRouter["get"]>[1]>[1]) {
  const actor = actorFor(req);
  if (!actor) {
    res.status(401).json({ error: "Debes iniciar sesión para operar EcoClean Car" });
    return null;
  }
  return actor;
}

function userRole(metadata: Record<string, unknown> | null | undefined): UserRole {
  const role = metadata?.role;
  return typeof role === "string" && userRoles.includes(role as UserRole)
    ? (role as UserRole)
    : "SUPERVISOR";
}

function primaryEmail(user: { primaryEmailAddressId: string | null; emailAddresses: Array<{ id: string; emailAddress: string }> }) {
  return (
    user.emailAddresses.find((email) => email.id === user.primaryEmailAddressId)?.emailAddress ??
    user.emailAddresses[0]?.emailAddress ??
    ""
  );
}

function serializeUser(user: {
  id: string;
  firstName: string | null;
  lastName: string | null;
  primaryEmailAddressId: string | null;
  emailAddresses: Array<{ id: string; emailAddress: string }>;
  publicMetadata: Record<string, unknown>;
  banned: boolean;
  createdAt: number;
}) {
  return {
    id: user.id,
    email: primaryEmail(user),
    firstName: user.firstName ?? "",
    lastName: user.lastName ?? "",
    role: userRole(user.publicMetadata),
    status: user.banned ? "BLOQUEADO" as const : "ACTIVO" as const,
    createdAt: new Date(user.createdAt).toISOString(),
    invitationId: null,
  };
}

async function requireAdmin(
  req: Request,
  res: Parameters<Parameters<IRouter["get"]>[1]>[1],
) {
  const userId = getAuth(req).userId;
  if (!userId) {
    res.status(401).json({ error: "Debes iniciar sesión para administrar usuarios" });
    return null;
  }

  try {
    const user = await clerkClient.users.getUser(userId);
    if (userRole(user.publicMetadata) === "ADMIN") {
      return { userId, user };
    }

    // The first Clerk account bootstraps the owner as administrator.
    const users = await clerkClient.users.getUserList({ limit: 1 });
    if (users.totalCount === 1 && users.data[0]?.id === userId) {
      await clerkClient.users.updateUserMetadata(userId, {
        publicMetadata: { ...user.publicMetadata, role: "ADMIN" },
      });
      return { userId, user };
    }
  } catch {
    res.status(503).json({ error: "No se pudo consultar el servicio de usuarios de Clerk" });
    return null;
  }

  res.status(403).json({ error: "Solo un administrador puede administrar usuarios" });
  return null;
}

function orderNumber(id: number) {
  return orderBarcode(id);
}

function serializeOrder(order: Order) {
  const estimatedFinishAt = estimatedFinish(order);
  const actualDurationMinutes = order.serviceStartedAt && order.serviceFinishedAt
    ? Math.max(0, Math.round((order.serviceFinishedAt.getTime() - order.serviceStartedAt.getTime()) / 60_000))
    : null;
  return {
    branchId: order.branchId,
    assignedWorkerId: order.assignedWorkerId,
    assignedWorkerName: order.assignedWorkerName,
    workerUserId: order.workerUserId,
    branchName: order.branchName || "Sucursal original",
    id: order.id,
    number: orderNumber(order.id),
    plate: order.plate,
    customer: order.customer,
    phone: order.phone,
    customerEmail: order.customerEmail,
    receiptEmailStatus: (receiptEmailStatuses.includes(order.receiptEmailStatus as ReceiptEmailStatus)
      ? order.receiptEmailStatus
      : "NO_ENVIADO") as ReceiptEmailStatus,
    receiptSentAt: order.receiptSentAt?.toISOString() ?? null,
    serviceId: order.serviceId,
    serviceName: order.serviceName,
    estimatedMinutes: order.estimatedMinutes,
    serviceStartedAt: order.serviceStartedAt?.toISOString() ?? null,
    estimatedFinishAt: estimatedFinishAt?.toISOString() ?? null,
    serviceFinishedAt: order.serviceFinishedAt?.toISOString() ?? null,
    actualDurationMinutes,
    workerCount: order.workerCount as 1 | 2 | null,
    workerName: order.workerName,
    workerPartnerName: order.workerPartnerName,
    vehicleSize: (vehicleSizes.includes(order.vehicleSize as VehicleSize)
      ? order.vehicleSize
      : "MEDIANO") as VehicleSize,
    subtotal: order.subtotal ?? order.price,
    discountType: (discountTypes.includes(order.discountType as DiscountType)
      ? order.discountType
      : null) as DiscountType | null,
    discountValue: order.discountValue ?? null,
    discountAmount: order.discountAmount ?? 0,
    price: order.price,
    backupNotificationStatus: (backupNotificationStatuses.includes(order.backupNotificationStatus as BackupNotificationStatus)
      ? order.backupNotificationStatus
      : "NO_CONFIGURADO") as BackupNotificationStatus,
    backupNotificationEmail: order.backupNotificationEmail,
    backupNotifiedAt: order.backupNotifiedAt?.toISOString() ?? null,
    status: order.status as OrderStatus,
    createdAt: order.createdAt.toISOString(),
    updatedAt: order.updatedAt.toISOString(),
    enteredBy: order.enteredBy,
    lastActionBy: order.lastActionBy,
    paymentMethod: order.paymentMethod as PaymentMethod | null,
    barcode: orderNumber(order.id),
  };
}

function serializeNotificationSettings(settings?: typeof notificationSettings.$inferSelect) {
  return {
    backupEmail: settings?.backupEmail ?? null,
    backupNotificationsEnabled: settings?.backupNotificationsEnabled ?? false,
  };
}

function serializeWorkerOrder(order: Order) {
  const serialized = serializeOrder(order);
  return {
    assignedWorkerId: serialized.assignedWorkerId,
    assignedWorkerName: serialized.assignedWorkerName,
    workerUserId: serialized.workerUserId,
    id: serialized.id,
    number: serialized.number,
    plate: serialized.plate,
    customer: serialized.customer,
    serviceName: serialized.serviceName,
    status: serialized.status,
    estimatedMinutes: serialized.estimatedMinutes,
    serviceStartedAt: serialized.serviceStartedAt,
    estimatedFinishAt: serialized.estimatedFinishAt,
    serviceFinishedAt: serialized.serviceFinishedAt,
    actualDurationMinutes: serialized.actualDurationMinutes,
    workerCount: serialized.workerCount,
    workerName: serialized.workerName,
    workerPartnerName: serialized.workerPartnerName,
    createdAt: serialized.createdAt,
    updatedAt: serialized.updatedAt,
  };
}

function trackingTokenHash(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function newTrackingToken() {
  const token = randomBytes(32).toString("hex");
  return { token, hash: trackingTokenHash(token) };
}

function workerPortalOrigin(req: Request) {
  const configuredOrigin = process.env.PUBLIC_APP_URL?.trim();
  const rawHost = req.headers["x-forwarded-host"] ?? req.get("host") ?? "";
  const host = (Array.isArray(rawHost) ? rawHost[0] : rawHost).split(",")[0]?.trim() ?? "";
  const forwardedProtocol = req.headers["x-forwarded-proto"];
  const protocol = (Array.isArray(forwardedProtocol) ? forwardedProtocol[0] : forwardedProtocol)
    ?.split(",")[0]?.trim() || req.protocol;
  const origin = configuredOrigin ? new URL(configuredOrigin) : new URL(`${protocol}://${host}`);
  const hostname = origin.hostname.toLowerCase();
  const knownHost = hostname === "localhost" || hostname === "127.0.0.1" || hostname.endsWith(".replit.dev") || hostname.endsWith(".replit.app");
  if (!["https:", "http:"].includes(origin.protocol) || origin.username || origin.password || (!configuredOrigin && !knownHost)) {
    throw new Error("No se pudo determinar la URL pública del portal del trabajador");
  }
  return origin;
}

function workerPairingUrl(req: Request, code: string) {
  const origin = workerPortalOrigin(req);
  const url = new URL("/ecoclean-worker/pair", origin);
  url.searchParams.set("code", code);
  return url.toString();
}

async function createWorkerPairingLink(
  req: Request,
  email: string,
  invitationId: string,
  createdBy: string,
) {
  const code = randomBytes(6).toString("hex").toUpperCase();
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  await db.insert(workerPairingCodes).values({
    email: email.toLowerCase(),
    invitationId,
    codeHash: createHash("sha256").update(code).digest("hex"),
    createdBy,
    expiresAt,
  });
  return {
    pairingCode: code,
    pairingUrl: workerPairingUrl(req, code),
    expiresAt: expiresAt.toISOString(),
  };
}

async function requireWorkerDevice(req: Request, res: Parameters<Parameters<IRouter["get"]>[1]>[1]) {
  const actor = requestActors.get(req);
  const token = req.get("X-EcoClean-Worker-Device") ?? "";
  if (!actor || actor.role !== "OPERADOR" || !/^[a-f0-9]{64}$/i.test(token)) {
    res.status(403).json({ error: "Vincula esta tablet antes de acceder a las órdenes" });
    return null;
  }
  const [binding] = await db.select().from(workerDeviceBindings)
    .where(and(eq(workerDeviceBindings.userId, actor.userId), isNull(workerDeviceBindings.revokedAt)))
    .limit(1);
  const suppliedHash = Buffer.from(createHash("sha256").update(token).digest("hex"));
  const savedHash = Buffer.from(binding?.deviceTokenHash ?? "");
  if (!binding || suppliedHash.length !== savedHash.length || !timingSafeEqual(suppliedHash, savedHash)) {
    res.status(403).json({ error: "Esta tablet no está autorizada. Solicita un nuevo enlace al supervisor." });
    return null;
  }
  return actor;
}

async function notifyCustomerOfWorkerStage(
  order: Order,
  stage: "TRABAJANDO" | "FINALIZADO",
  actor: string,
  req: Request,
) {
  if (!order.customerEmail) return;
  const [claim] = await db.insert(workerStatusNotifications).values({
    orderId: order.id,
    stage,
    status: "ENVIANDO",
    attempts: 1,
  }).onConflictDoNothing().returning();
  if (!claim) return;

  const token = newTrackingToken();
  try {
    await db.insert(customerStatusTokens).values({
      orderId: order.id,
      tokenHash: token.hash,
      expiresAt: trackingTokenExpiresAt(),
    });
    await db.update(orders).set({ customerStatusTokenHash: token.hash }).where(eq(orders.id, order.id));
    await sendWorkerStageNotification(order, stage, customerStatusUrl(req, token.token));
    await db.update(workerStatusNotifications).set({
      status: "ENVIADO",
      sentAt: new Date(),
      updatedAt: new Date(),
    }).where(eq(workerStatusNotifications.id, claim.id));
    await addAudit(actor, "AVISO_ESTADO_CLIENTE_ENVIADO", `Aviso ${stage} enviado para la orden ${orderNumber(order.id)}`, order.id);
  } catch (error) {
    req.log.error({ orderId: order.id, stage, err: error }, "Worker stage notification failed");
    await db.update(workerStatusNotifications).set({
      status: "FALLIDO",
      lastError: "No se pudo enviar el aviso por correo",
      updatedAt: new Date(),
    }).where(eq(workerStatusNotifications.id, claim.id));
    await addAudit(actor, "AVISO_ESTADO_CLIENTE_FALLIDO", `Falló el aviso ${stage} para la orden ${orderNumber(order.id)}`, order.id, "WARNING");
  }
}

const CUSTOMER_TRACKING_LINK_TTL_DAYS = 30;
function trackingTokenExpiresAt(issuedAt = new Date()) {
  const expiresAt = new Date(issuedAt);
  expiresAt.setUTCDate(expiresAt.getUTCDate() + CUSTOMER_TRACKING_LINK_TTL_DAYS);
  return expiresAt;
}

function customerStatusUrl(req: Request, token: string) {
  const configuredOrigin = process.env.PUBLIC_APP_URL?.trim();
  const rawHost = req.headers["x-forwarded-host"] ?? req.get("host") ?? "";
  const host = (Array.isArray(rawHost) ? rawHost[0] : rawHost).split(",")[0]?.trim() ?? "";
  const basePath = (process.env.CUSTOMER_STATUS_BASE_PATH ?? "").replace(/\/+$/, "");
  let origin: URL;
  if (configuredOrigin) {
    origin = new URL(configuredOrigin);
  } else {
    const candidate = new URL(`https://${host}`);
    const hostname = candidate.hostname.toLowerCase();
    const knownHost =
      hostname === "localhost" ||
      hostname === "127.0.0.1" ||
      hostname.endsWith(".replit.dev") ||
      hostname.endsWith(".replit.app");
    if (!knownHost) {
      throw new Error("Configura PUBLIC_APP_URL para generar enlaces de seguimiento en este dominio");
    }
    origin = candidate;
  }
  if (!["https:", "http:"].includes(origin.protocol) || origin.username || origin.password) {
    throw new Error("PUBLIC_APP_URL debe ser una URL HTTP(S) válida");
  }
  return new URL(`${basePath}/track/${token}`, origin).toString();
}

function estimatedFinish(order: Order) {
  if (!order.serviceStartedAt || order.estimatedMinutes === null) return null;
  const soloEstimateMs = order.estimatedMinutes * 60_000;
  if (order.workerCount !== 2) {
    return new Date(order.serviceStartedAt.getTime() + soloEstimateMs);
  }
  if (!order.workerPartnerJoinedAt) {
    return new Date(order.serviceStartedAt.getTime() + Math.ceil(soloEstimateMs * 2 / 3));
  }
  const elapsedBeforeHelperMs = Math.max(0, order.workerPartnerJoinedAt.getTime() - order.serviceStartedAt.getTime());
  const remainingSoloMs = Math.max(0, soloEstimateMs - elapsedBeforeHelperMs);
  return new Date(order.workerPartnerJoinedAt.getTime() + Math.ceil(remainingSoloMs * 2 / 3));
}

function serializeService(service: typeof services.$inferSelect) {
  const priceMedium = service.priceMedium ?? service.price;
  return {
    id: service.id,
    name: service.name,
    description: service.description,
    category: (serviceCategories.includes(service.category as ServiceCategory)
      ? service.category
      : "GENERAL") as ServiceCategory,
    price: priceMedium,
    priceSmall: service.priceSmall ?? service.price,
    priceMedium,
    priceLarge: service.priceLarge ?? service.price,
    estimatedMinutesSmall: service.estimatedMinutesSmall,
    estimatedMinutesMedium: service.estimatedMinutesMedium,
    estimatedMinutesLarge: service.estimatedMinutesLarge,
    sortOrder: service.sortOrder,
    active: service.active,
  };
}

function serviceEstimateForSize(service: typeof services.$inferSelect, size: VehicleSize) {
  if (size === "PEQUENO") return service.estimatedMinutesSmall;
  if (size === "GRANDE") return service.estimatedMinutesLarge;
  return service.estimatedMinutesMedium;
}

function serializeAudit(event: AuditEvent) {
  return {
    id: event.id,
    action: event.action,
    description: event.description,
    actor: event.actor,
    timestamp: event.timestamp.toISOString(),
    severity: event.severity as "INFO" | "WARNING" | "CRITICAL",
  };
}

async function addAudit(
  actor: string,
  action: string,
  description: string,
  orderId?: number,
  severity: "INFO" | "WARNING" | "CRITICAL" = "INFO",
) {
  await db.insert(auditEvents).values({
    actor,
    action,
    description,
    orderId,
    severity,
  });
}

async function deliverOrderReceipt(orderId: number, actor: string, req: Request, customerTrackingUrl?: string) {
  const replacementToken = customerTrackingUrl ? null : newTrackingToken();
  const [sending] = await db
    .update(orders)
    .set({
      receiptEmailStatus: "ENVIANDO",
      ...(replacementToken ? { customerStatusTokenHash: replacementToken.hash } : {}),
      updatedAt: new Date(),
    })
    .where(and(
      eq(orders.id, orderId),
      inArray(orders.receiptEmailStatus, ["NO_ENVIADO", "FALLIDO"]),
    ))
    .returning();
  if (!sending) {
    const [current] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    return current ?? null;
  }

  try {
    if (replacementToken) {
      await db.insert(customerStatusTokens).values({
        orderId,
        tokenHash: replacementToken.hash,
        expiresAt: trackingTokenExpiresAt(),
      });
    }
    const statusUrl = customerTrackingUrl ??
      (replacementToken ? customerStatusUrl(req, replacementToken.token) : undefined);
    await sendOrderReceipt(sending, statusUrl);
  } catch (error) {
    req.log.error({ orderId, err: error }, "Order receipt delivery failed");
    const [failed] = await db
      .update(orders)
      .set({
        receiptEmailStatus: "FALLIDO",
        receiptSentAt: null,
        updatedAt: new Date(),
      })
      .where(eq(orders.id, orderId))
      .returning();
    await addAudit(
      actor,
      "COMPROBANTE_FALLIDO",
      `No se pudo enviar el comprobante de la orden ${orderNumber(orderId)}`,
      orderId,
      "WARNING",
    );
    return failed ?? null;
  }

  const [sent] = await db
    .update(orders)
    .set({
      receiptEmailStatus: "ENVIADO",
      receiptSentAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(orders.id, orderId))
    .returning();
  await addAudit(
    actor,
    "COMPROBANTE_ENVIADO",
    `Comprobante enviado para la orden ${orderNumber(orderId)}`,
    orderId,
  );
  return sent ?? null;
}

async function deliverBackupNotification(orderId: number, actor: string, req: Request) {
  const [settings] = await db.select().from(notificationSettings).limit(1);
  if (!settings?.backupNotificationsEnabled || !settings.backupEmail) {
    const [notConfigured] = await db
      .update(orders)
      .set({
        backupNotificationStatus: "NO_CONFIGURADO",
        backupNotificationEmail: null,
        backupNotifiedAt: null,
        updatedAt: new Date(),
      })
      .where(eq(orders.id, orderId))
      .returning();
    await addAudit(
      actor,
      "AVISO_RESPALDO_SIN_CONFIGURAR",
      `No se envió el aviso de respaldo para la orden ${orderNumber(orderId)}`,
      orderId,
      "WARNING",
    );
    return notConfigured ?? null;
  }

  const [sending] = await db
    .update(orders)
    .set({
      backupNotificationStatus: "ENVIANDO",
      backupNotificationEmail: settings.backupEmail,
      backupNotifiedAt: null,
      updatedAt: new Date(),
    })
    .where(and(
      eq(orders.id, orderId),
      eq(orders.status, "LISTO"),
      inArray(orders.backupNotificationStatus, ["NO_CONFIGURADO", "NO_ENVIADO", "FALLIDO"]),
    ))
    .returning();
  if (!sending) {
    const [current] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    return current ?? null;
  }

  try {
    await sendBackupServiceCompletedNotification(sending, settings.backupEmail);
  } catch (error) {
    req.log.error({ orderId, err: error }, "Backup service notification failed");
    const [failed] = await db
      .update(orders)
      .set({
        backupNotificationStatus: "FALLIDO",
        backupNotificationEmail: settings.backupEmail,
        backupNotifiedAt: null,
        updatedAt: new Date(),
      })
      .where(eq(orders.id, orderId))
      .returning();
    await addAudit(
      actor,
      "AVISO_RESPALDO_FALLIDO",
      `No se pudo enviar el aviso de respaldo para la orden ${orderNumber(orderId)}`,
      orderId,
      "WARNING",
    );
    return failed ?? null;
  }

  const [sent] = await db
    .update(orders)
    .set({
      backupNotificationStatus: "ENVIADO",
      backupNotificationEmail: settings.backupEmail,
      backupNotifiedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(orders.id, orderId))
    .returning();
  await addAudit(
    actor,
    "AVISO_RESPALDO_ENVIADO",
    `Aviso de servicio finalizado enviado para la orden ${orderNumber(orderId)}`,
    orderId,
  );
  return sent ?? null;
}

let seedPromise: Promise<void> | null = null;
async function ensureSeeded() {
  if (seedPromise) return seedPromise;
  seedPromise = (async () => {
    const existingCatalog = await db.select({
      id: services.id,
      name: services.name,
      sortOrder: services.sortOrder,
    }).from(services).orderBy(asc(services.sortOrder), asc(services.id));
    const existingNames = new Set(
      existingCatalog
        .map(({ name }) => name.trim().toLocaleLowerCase("es-CL")),
    );
    const missingCatalogServices = catalogSeed.filter(
      ({ name }) => !existingNames.has(name.trim().toLocaleLowerCase("es-CL")),
    ).map((service, index) => ({
      ...service,
      sortOrder: (existingCatalog.at(-1)?.sortOrder ?? -1) + index + 1,
    }));
    if (missingCatalogServices.length > 0) {
      await db.insert(services).values(missingCatalogServices);
    }

    const existingOrders = await db.select({ id: orders.id }).from(orders).limit(1);
    if (existingOrders.length === 0) {
      const catalog = await db.select().from(services).orderBy(asc(services.sortOrder), asc(services.id));
      if (catalog[0]) {
        const [created] = await db
          .insert(orders)
          .values({
            plate: "AB-CD-12",
            customer: "Camila Rojas",
            phone: "+56 9 4455 1290",
            serviceId: catalog[0].id,
            serviceName: catalog[0].name,
            price: catalog[0].price,
            status: "LISTO",
            enteredBy: "Supervisor de sucursal",
            lastActionBy: "Supervisor de sucursal",
          })
          .returning();
        if (created) {
          await addAudit(
            "Sistema",
            "ORDEN_CREADA",
            `Orden ${orderNumber(created.id)} creada para ${created.plate}`,
            created.id,
          );
          await addAudit(
            "Sistema",
            "ESTADO_ACTUALIZADO",
            `Orden ${orderNumber(created.id)} marcada como lista`,
            created.id,
          );
        }
      }
    }
  })();
  return seedPromise;
}

router.use(async (_req, _res, next) => {
  await ensureBranches();
  await ensureSeeded();
  next();
});

router.use(async (req, res, next): Promise<void> => {
  const isPublicCustomerStatus =
    req.method === "GET" && req.path.startsWith("/customer-status/");
  if (isPublicCustomerStatus) {
    next();
    return;
  }

  const userId = getAuth(req).userId;
  let actor: RequestActor | null = null;
  if (!userId && process.env.NODE_ENV === "development") {
    actor = {
      userId: "Supervisor de sucursal (demo)",
      displayName: "Supervisor de sucursal",
      role: "SUPERVISOR",
    };
  } else if (userId) {
    const cached = actorCache.get(userId);
    if (cached && cached.expiresAt > Date.now()) {
      actor = cached.actor;
    } else {
      try {
        let user = await clerkClient.users.getUser(userId);
        if (user.publicMetadata.role == null) {
          const primary = user.emailAddresses.find((email) => email.id === user.primaryEmailAddressId);
          if (primary?.verification?.status === "verified") {
            for (let offset = 0; ; offset += 100) {
              const invitations = await clerkClient.invitations.getInvitationList({
                status: "accepted", limit: 100, offset, orderBy: "-created_at",
              });
              const invitedRole = acceptedInvitationRole(
                user.publicMetadata.role, primary.emailAddress, true, invitations.data,
              );
              if (invitedRole) {
                user = await clerkClient.users.updateUserMetadata(userId, {
                  publicMetadata: { role: invitedRole },
                });
                await addAudit(userId, "ROL_INVITACION_APLICADO", `Rol ${invitedRole} recuperado de invitación aceptada`);
                break;
              }
              if (offset + invitations.data.length >= invitations.totalCount || invitations.data.length === 0) break;
            }
          }
        }
        actor = {
          userId,
          email: primaryEmail(user).toLowerCase(),
          displayName: [user.firstName, user.lastName].filter(Boolean).join(" ") || primaryEmail(user) || "Colaborador",
          role: userRole(user.publicMetadata),
        };
        actorCache.set(userId, { actor, expiresAt: Date.now() + actorCacheTtlMs });
      } catch {
        res.status(503).json({ error: "No se pudo verificar el rol del usuario" });
        return;
      }
    }
  }
  if (!actor) {
    res.status(401).json({ error: "Debes iniciar sesión para operar EcoClean Car" });
    return;
  }

  requestActors.set(req, actor);
  const assignedBranch = actor.email ? await staffBranchId(actor.email) : 1;
  requestBranchIds.set(req, assignedBranch);
  const operatingBranch = await currentBranch(req);
  if (!operatingBranch?.active) {
    res.status(403).json({ error: "Tu sucursal no está activa. Solicita al ADMIN revisar tu asignación." });
    return;
  }
  const supervisorTools = req.path === "/worker/team" ||
    req.path.startsWith("/worker/team/") ||
    req.path === "/worker/invitations";
  const workerPairing = req.path === "/worker/device/pair";
  const workerOperations = /^\/worker\/(?:orders|shift)(?:\/|$)/i.test(req.path);
  if (supervisorTools && !["ADMIN", "SUPERVISOR"].includes(actor.role)) {
    res.status(403).json({ error: "Solo ADMIN o SUPERVISOR puede gestionar trabajadores" });
    return;
  }
  if (workerPairing && actor.role !== "OPERADOR") {
    res.status(403).json({ error: "El emparejamiento es exclusivo de una cuenta OPERADOR invitada" });
    return;
  }
  if (workerOperations && actor.role !== "OPERADOR") {
    res.status(403).json({ error: "Solo una cuenta OPERADOR puede usar el portal del trabajador" });
    return;
  }
  const branchRead = req.method === "GET" && req.path === "/settings/branch";
  if (actor.role === "OPERADOR" && req.path !== "/me" && !branchRead && !workerPairing && !workerOperations) {
    res.status(403).json({ error: "La cuenta de operador solo puede acceder a la tablet del trabajador" });
    return;
  }
  if (actor.role !== "ADMIN") {
    const { orderId, workerUserId, invalid } = branchResource(req.path);
    if (invalid) { res.status(404).json({ error: "Recurso no encontrado" }); return; }
    if (orderId !== null) {
      const [order] = await db.select({ id: orders.id }).from(orders)
        .where(and(eq(orders.id, orderId), eq(orders.branchId, assignedBranch))).limit(1);
      if (!order) { res.status(404).json({ error: "Orden no encontrada en tu sucursal" }); return; }
    }
    if (workerUserId && actor.role === "SUPERVISOR") {
      try {
        const target = await clerkClient.users.getUser(workerUserId);
        if (await staffBranchId(primaryEmail(target)) !== assignedBranch) {
          res.status(404).json({ error: "Trabajador no encontrado en tu sucursal" }); return;
        }
      } catch { res.status(404).json({ error: "Trabajador no encontrado" }); return; }
    }
  }
  next();
});

router.use(branchRoutes(requireAdmin, addAudit));
router.use(workforceRoutes(req => requestActors.get(req), requireWorkerDevice, serializeOrder));

router.get("/me", (req, res) => {
  const actor = requestActors.get(req);
  if (!actor) {
    res.status(401).json({ error: "Debes iniciar sesión para operar EcoClean Car" });
    return;
  }
  res.json({ id: actor.userId, displayName: actor.displayName, role: actor.role, branchId: requestBranchIds.get(req) });
});

router.get("/dashboard", async (req, res) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  const allOrders = await db.select().from(orders).orderBy(desc(orders.updatedAt));
  const allEvents = await db
    .select()
    .from(auditEvents)
    .orderBy(desc(auditEvents.timestamp))
    .limit(8);
  const paid = allOrders.filter((order) => order.status === "PAGADO" || order.status === "ENTREGADO");
  const statusCounts = statuses.reduce<Record<string, number>>((counts, status) => {
    counts[status] = allOrders.filter((order) => order.status === status).length;
    return counts;
  }, {});
  const cashByMethod = {
    EFECTIVO: paid.filter((order) => order.paymentMethod === "EFECTIVO").reduce((sum, order) => sum + order.price, 0),
    DEBITO: paid.filter((order) => order.paymentMethod === "DEBITO").reduce((sum, order) => sum + order.price, 0),
    CREDITO: paid.filter((order) => order.paymentMethod === "CREDITO").reduce((sum, order) => sum + order.price, 0),
  };
  res.json({
    todaySales: paid.reduce((sum, order) => sum + order.price, 0),
    todayOrders: allOrders.length,
    pendingPayment: allOrders.filter((order) => order.status === "PENDIENTE_DE_PAGO").length,
    readyVehicles: allOrders.filter((order) => order.status === "LISTO").length,
    deliveredToday: allOrders.filter((order) => order.status === "ENTREGADO").length,
    cashExpected: cashByMethod.EFECTIVO + cashByMethod.DEBITO + cashByMethod.CREDITO,
    cashByMethod,
    statusCounts,
    recentOrders: allOrders.slice(0, 6).map(serializeOrder),
    recentActivity: allEvents.map(serializeAudit),
  });
});

const defaultManagementParameters = {
  ivaRate: 0.19,
  breakEvenNet: 6_760_211,
  bonusFloorGross: SALES_BONUS_GROSS_FLOOR,
  baseTargetGross: 8_500_000,
  highTargetGross: 10_000_000,
  workerBonusRate: 0.14,
  supervisorBonusRate: 0.14,
  employerFactor: 1.28,
  worker1Salary: DEFAULT_OPERATOR_LIQUID_BASE,
  worker2Salary: DEFAULT_OPERATOR_LIQUID_BASE,
  supervisorSalary: DEFAULT_SUPERVISOR_LIQUID_BASE,
  noComplaintsBonus: 15_000,
  attendanceBonus: 15_000,
  rentUfAmount: 28.56,
  rentUfValueClp: 40_266,
  rentTier1Net: 6_000_000,
  rentTier2Net: 8_000_000,
  rentRateTier1: 0,
  rentRateTier2: 0.05,
  rentRateTier3: 0.08,
  variableSuppliesRate: 0.08,
  managementCost: 1_875_000,
  commonExpenses: 200_000,
  suppliesCost: 500_000,
  electricityCost: 150_000,
};

router.get("/reports/management", async (req, res): Promise<void> => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  const query = GetManagementReportQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: "El mes o la sucursal del reporte no son válidos" });
    return;
  }
  res.set("Cache-Control", "no-store");
  const branchId = query.data.branchId ?? requestBranchIds.get(req) ?? 1;
  const monthKey = query.data.month ?? new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Santiago", year: "numeric", month: "2-digit",
  }).format(new Date());
  const [branch, settings, financePeriod] = await Promise.all([
    db.select().from(branches).where(eq(branches.id, branchId)).limit(1).then((rows) => rows[0]),
    db.select().from(managementSettings).limit(1).then((rows) => rows[0]),
    db.select().from(branchFinanceMonths).where(and(
      eq(branchFinanceMonths.branchId, branchId), eq(branchFinanceMonths.month, monthKey),
    )).limit(1).then((rows) => rows[0]),
  ]);
  if (!branch) {
    res.status(404).json({ error: "Sucursal no encontrada" });
    return;
  }
  const parameters = {
    ...defaultManagementParameters,
    ...(settings?.parameters ?? {}),
    // The approved sales bonus floor supersedes the older value in uploaded workbooks.
    bonusFloorGross: SALES_BONUS_GROSS_FLOOR,
    // Confirmed liquid base salaries supersede stale workbook parameters.
    worker1Salary: DEFAULT_OPERATOR_LIQUID_BASE,
    worker2Salary: DEFAULT_OPERATOR_LIQUID_BASE,
    supervisorSalary: DEFAULT_SUPERVISOR_LIQUID_BASE,
  };
  const allOrders = await db.select().from(orders)
    .where(eq(orders.branchId, branchId))
    .orderBy(desc(orders.createdAt));
  const monthly = allOrders.filter((order) =>
    new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago", year: "numeric", month: "2-digit" }).format(order.createdAt) === monthKey
  );
  const paid = monthly.filter((order) => order.status === "PAGADO" || order.status === "ENTREGADO");
  const gross = paid.reduce((sum, order) => sum + order.price, 0);
  const net = Math.round(gross / (1 + parameters.ivaRate));
  const estimated = monthly.filter((order) => order.estimatedMinutes != null && order.serviceStartedAt && order.serviceFinishedAt);
  const durations = estimated.map((order) => Math.max(0, Math.round((order.serviceFinishedAt!.getTime() - order.serviceStartedAt!.getTime()) / 60_000)));
  const bonusCalculation = calculateMonthlySalesBonus(
    gross, net, parameters.ivaRate, parameters.workerBonusRate, parameters.employerFactor,
  );
  const bonusExcessNet = bonusCalculation.netExcess;
  const bonusEach = bonusCalculation.liquidPerEligiblePerson;
  const [assignments, allStaffFinanceRows, clerkUsers] = await Promise.all([
    db.select().from(staffBranchAssignments),
    db.select().from(monthlyStaffFinance).where(eq(monthlyStaffFinance.branchId, branchId))
      .orderBy(desc(monthlyStaffFinance.month)),
    (async () => {
      const users: Awaited<ReturnType<typeof clerkClient.users.getUserList>>["data"] = [];
      for (let offset = 0; ; offset += 100) {
        const page = await clerkClient.users.getUserList({ limit: 100, offset });
        users.push(...page.data);
        if (offset + page.data.length >= page.totalCount || page.data.length === 0) break;
      }
      return users;
    })(),
  ]);
  const savedStaff = allStaffFinanceRows.filter((staff) => staff.month === monthKey);
  const branchByEmail = new Map(assignments.map((assignment) => [assignment.email.toLowerCase(), assignment.branchId]));
  const savedByUserId = new Map(savedStaff.map((staff) => [staff.userId, staff]));
  const latestSalaryByUserId = new Map<string, number>();
  for (const previous of allStaffFinanceRows) {
    if (previous.month <= monthKey && !latestSalaryByUserId.has(previous.userId)) {
      latestSalaryByUserId.set(previous.userId, previous.baseSalary);
    }
  }
  const eligibleUsers = clerkUsers.filter((user) => {
    const role = user.publicMetadata.role;
    const email = primaryEmail(user).toLowerCase();
    return !user.banned && (role === "OPERADOR" || role === "SUPERVISOR") &&
      branchByEmail.get(email) === branchId;
  });
  const eligibleUserIds = new Set(eligibleUsers.map((user) => user.id));
  const savedRows = savedStaff.filter((staff) => !eligibleUserIds.has(staff.userId));
  const defaultOperatorSalary = Math.round((parameters.worker1Salary + parameters.worker2Salary) / 2);
  const staff = [...eligibleUsers.map((user) => {
    const role = user.publicMetadata.role as "OPERADOR" | "SUPERVISOR";
    const displayName = [user.firstName, user.lastName].filter(Boolean).join(" ") || primaryEmail(user);
    const saved = savedByUserId.get(user.id);
    return {
      userId: user.id,
      displayName: saved?.displayName ?? displayName,
      role: saved?.role === "SUPERVISOR" || saved?.role === "OPERADOR" ? saved.role : role,
      baseSalary: saved?.baseSalary ?? latestSalaryByUserId.get(user.id) ??
        (role === "SUPERVISOR" ? parameters.supervisorSalary : defaultOperatorSalary),
      absences: saved?.absences ?? 0,
      complaints: saved?.complaints ?? 0,
      reviewed: saved?.reviewed ?? false,
    };
  }), ...savedRows.map((saved) => ({
    userId: saved.userId,
    displayName: saved.displayName,
    role: saved.role === "SUPERVISOR" ? "SUPERVISOR" as const : "OPERADOR" as const,
    baseSalary: saved.baseSalary,
    absences: saved.absences,
    complaints: saved.complaints,
    reviewed: saved.reviewed,
  }))].map((person) => {
    const salesBonusRate = person.role === "SUPERVISOR" ? parameters.supervisorBonusRate : parameters.workerBonusRate;
    const salesBonus = calculateMonthlySalesBonus(
      gross, net, parameters.ivaRate, salesBonusRate, parameters.employerFactor,
    ).liquidPerEligiblePerson;
    const attendanceBonus = person.reviewed && person.absences === 0 ? parameters.attendanceBonus : 0;
    const noComplaintsBonus = person.reviewed && person.complaints === 0 ? parameters.noComplaintsBonus : 0;
    const totalLiquid = person.baseSalary + salesBonus + attendanceBonus + noComplaintsBonus;
    return {
      ...person, salesBonus, attendanceBonus, noComplaintsBonus, totalLiquid,
      companyCost: Math.round(totalLiquid * parameters.employerFactor),
    };
  });
  const rentEnabled = financePeriod?.rentEnabled ?? false;
  const ufValueClp = financePeriod?.ufValueClp ?? parameters.rentUfValueClp;
  const managementCost = financePeriod?.managementCost ?? parameters.managementCost;
  const commonExpenses = financePeriod?.commonExpenses ?? parameters.commonExpenses;
  const suppliesCost = financePeriod?.suppliesCost ?? parameters.suppliesCost;
  const electricityCost = financePeriod?.electricityCost ?? parameters.electricityCost;
  const rentBase = rentEnabled ? Math.round(parameters.rentUfAmount * ufValueClp) : 0;
  const rentVariableRate = rentEnabled ? calculateVariableRentRate(net) : 0;
  const rentVariable = rentEnabled ? Math.round(net * rentVariableRate) : 0;
  const rentTotal = rentBase + rentVariable;
  const variableSuppliesCost = Math.round(bonusExcessNet * parameters.variableSuppliesRate);
  const payrollBaseLiquid = staff.reduce((sum, person) => sum + person.baseSalary, 0);
  const payrollBonusesLiquid = staff.reduce((sum, person) =>
    sum + person.salesBonus + person.attendanceBonus + person.noComplaintsBonus, 0);
  const payrollCompanyCost = staff.reduce((sum, person) => sum + person.companyCost, 0);
  const otherFixedCosts = managementCost + commonExpenses + suppliesCost + electricityCost;
  const operatorCount = staff.filter((person) => person.role === "OPERADOR").length;
  const supervisorCount = staff.filter((person) => person.role === "SUPERVISOR").length;
  const missingOperators = Math.max(0, BASELINE_OPERATOR_COUNT - operatorCount);
  const missingSupervisors = Math.max(0, BASELINE_SUPERVISOR_COUNT - supervisorCount);
  const defaultOperatorSalaries = [parameters.worker1Salary, parameters.worker2Salary];
  const missingOperatorSalary = defaultOperatorSalaries
    .slice(operatorCount, operatorCount + missingOperators)
    .reduce((sum, salary) => sum + salary, 0);
  const expectedBasePayrollLiquid = staff.reduce((sum, person) => sum + person.baseSalary, 0) +
    missingOperatorSalary + missingSupervisors * parameters.supervisorSalary;
  const fixedPayrollCost = Math.round(expectedBasePayrollLiquid * parameters.employerFactor);
  const breakEvenHeadcount = staff.length + missingOperators + missingSupervisors;
  const fixedQualityBonusCost = breakEvenHeadcount *
    (parameters.attendanceBonus + parameters.noComplaintsBonus) * parameters.employerFactor;
  const breakEvenBase = fixedPayrollCost + fixedQualityBonusCost + rentBase + otherFixedCosts;
  const breakEvenNet = calculateBreakEvenNet(
    breakEvenBase,
    rentEnabled,
    parameters.rentTier1Net,
    parameters.rentTier2Net,
    parameters.rentRateTier2,
    parameters.rentRateTier3,
  );
  const breakEvenGross = grossBreakEvenIncludingIva(breakEvenNet, parameters.ivaRate);
  const rows = monthly.map((order) => ({
    date: order.createdAt.toISOString(),
    order: orderBarcode(order.id),
    plate: order.plate,
    service: order.serviceName,
    status: order.status,
    subtotal: order.subtotal ?? order.price + order.discountAmount,
    discount: order.discountAmount,
    gross: order.price,
    net: Math.round(order.price / (1 + parameters.ivaRate)),
    vat: order.price - Math.round(order.price / (1 + parameters.ivaRate)),
    estimatedMinutes: order.estimatedMinutes,
    actualMinutes: order.serviceStartedAt && order.serviceFinishedAt
      ? Math.max(0, Math.round((order.serviceFinishedAt.getTime() - order.serviceStartedAt.getTime()) / 60_000))
      : null,
    workerCount: order.workerCount,
    paymentMethod: order.paymentMethod,
  }));
  res.json(GetManagementReportResponse.parse({
    month: monthKey,
    branchId,
    branchName: branch.name,
    metrics: {
      gross, net, vat: gross - net,
      discounts: paid.reduce((sum, order) => sum + order.discountAmount, 0),
      listSales: paid.reduce((sum, order) => sum + (order.subtotal ?? order.price + order.discountAmount), 0),
      orders: paid.length,
      averageTicket: paid.length ? Math.round(gross / paid.length) : 0,
      breakEvenNet,
      breakEvenGross,
      breakEvenProgress: breakEvenNet ? net / breakEvenNet : 0,
      bonusFloorGross: parameters.bonusFloorGross,
      bonusFloorProgress: parameters.bonusFloorGross ? gross / parameters.bonusFloorGross : 0,
      baseTargetGross: parameters.baseTargetGross,
      highTargetGross: parameters.highTargetGross,
      bonusEach,
      supervisorBonusEach: Math.round(bonusExcessNet * parameters.supervisorBonusRate / parameters.employerFactor),
      estimatedOrders: estimated.length,
      averageMinutes: durations.length ? Math.round(durations.reduce((sum, value) => sum + value, 0) / durations.length) : 0,
      onTimeOrders: estimated.filter((order) => {
        const duration = (order.serviceFinishedAt!.getTime() - order.serviceStartedAt!.getTime()) / 60_000;
        return duration <= order.estimatedMinutes!;
      }).length,
    },
    parameters: { ...parameters, breakEvenNet },
    rows,
    staff,
    finance: {
      rentEnabled, ufValueClp, rentBase, rentVariableRate, rentVariable, rentTotal,
      payrollBaseLiquid, payrollBonusesLiquid, payrollCompanyCost, otherFixedCosts,
      managementCost, commonExpenses, suppliesCost, electricityCost, variableSuppliesCost,
      estimatedOperatingResult: net - rentTotal - payrollCompanyCost - otherFixedCosts - variableSuppliesCost,
    },
  }));
});

router.put("/reports/monthly-staff", async (req, res): Promise<void> => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  const input = SaveMonthlyStaffFinanceBody.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ error: input.error.message });
    return;
  }
  if (new Set(input.data.staff.map((person) => person.userId)).size !== input.data.staff.length) {
    res.status(400).json({ error: "El colaborador aparece más de una vez en el control mensual" });
    return;
  }
  const [branch] = await db.select().from(branches)
    .where(eq(branches.id, input.data.branchId)).limit(1);
  if (!branch) {
    res.status(404).json({ error: "Sucursal no encontrada" });
    return;
  }
  try {
    const [assignments, users] = await Promise.all([
      db.select().from(staffBranchAssignments),
      Promise.all(input.data.staff.map(({ userId }) => clerkClient.users.getUser(userId))),
    ]);
    const branchByEmail = new Map(assignments.map((assignment) => [assignment.email.toLowerCase(), assignment.branchId]));
    const staffById = new Map(users.map((user) => [user.id, user]));
    for (const row of input.data.staff) {
      const user = staffById.get(row.userId);
      if (!user || user.banned) {
        res.status(400).json({ error: "El equipo cambió; actualiza el reporte antes de guardar" });
        return;
      }
      const role = user.publicMetadata.role;
      const email = primaryEmail(user).toLowerCase();
      if ((role !== "OPERADOR" && role !== "SUPERVISOR") || branchByEmail.get(email) !== input.data.branchId) {
        res.status(400).json({ error: "Solo puedes registrar trabajadores y supervisores activos de esta sucursal" });
        return;
      }
    }
    await db.transaction(async (tx) => {
      await tx.insert(branchFinanceMonths).values({
        branchId: input.data.branchId,
        month: input.data.month,
        ufValueClp: input.data.ufValueClp,
        rentEnabled: input.data.rentEnabled,
        managementCost: input.data.managementCost,
        commonExpenses: input.data.commonExpenses,
        suppliesCost: input.data.suppliesCost,
        electricityCost: input.data.electricityCost,
        updatedBy: admin.userId,
      }).onConflictDoUpdate({
        target: [branchFinanceMonths.branchId, branchFinanceMonths.month],
        set: {
          ufValueClp: input.data.ufValueClp,
          rentEnabled: input.data.rentEnabled,
          managementCost: input.data.managementCost,
          commonExpenses: input.data.commonExpenses,
          suppliesCost: input.data.suppliesCost,
          electricityCost: input.data.electricityCost,
          updatedBy: admin.userId,
          updatedAt: new Date(),
        },
      });
      for (const row of input.data.staff) {
        const user = staffById.get(row.userId)!;
        const role = user.publicMetadata.role as "OPERADOR" | "SUPERVISOR";
        const displayName = [user.firstName, user.lastName].filter(Boolean).join(" ") || primaryEmail(user);
        await tx.insert(monthlyStaffFinance).values({
          branchId: input.data.branchId,
          month: input.data.month,
          userId: row.userId,
          displayName,
          role,
          baseSalary: row.baseSalary,
          absences: row.absences,
          complaints: row.complaints,
          reviewed: row.reviewed,
          updatedBy: admin.userId,
        }).onConflictDoUpdate({
          target: [monthlyStaffFinance.branchId, monthlyStaffFinance.month, monthlyStaffFinance.userId],
          set: {
            displayName,
            role,
            baseSalary: row.baseSalary,
            absences: row.absences,
            complaints: row.complaints,
            reviewed: row.reviewed,
            updatedBy: admin.userId,
            updatedAt: new Date(),
          },
        });
      }
    });
    await addAudit(admin.userId, "CONTROL_MENSUAL_ACTUALIZADO",
      `Control mensual de ${branch.name} para ${input.data.month}: ${input.data.staff.length} personas`);
    res.json(SaveMonthlyStaffFinanceResponse.parse({
      branchId: input.data.branchId,
      month: input.data.month,
      savedStaff: input.data.staff.length,
    }));
  } catch (error) {
    req.log.error({ err: error }, "Could not save monthly staff finance inputs");
    res.status(503).json({ error: "No se pudo guardar el control mensual" });
  }
});

router.put("/reports/import", async (req, res) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  const body = req.body as { services?: unknown; parameters?: unknown; sales?: unknown };
  if (!Array.isArray(body.services) || body.services.length < 1 || body.services.length > 100 ||
      !body.parameters || typeof body.parameters !== "object" || Array.isArray(body.parameters)) {
    res.status(400).json({ error: "El archivo no contiene un catálogo y parámetros válidos" });
    return;
  }
  const imported = body.services as Array<Record<string, unknown>>;
  const validServices = imported.filter((service) =>
    typeof service.name === "string" && service.name.trim().length > 0 &&
    ["LAVADO", "ADICIONAL", "ESPECIALIZADO", "GENERAL"].includes(String(service.category)) &&
    ["priceSmall", "priceMedium", "priceLarge"].every((key) => Number.isInteger(service[key]) && Number(service[key]) >= 0)
  );
  if (validServices.length !== imported.length) {
    res.status(400).json({ error: "Hay servicios con nombre, categoría o precios inválidos" });
    return;
  }
  const parameterInput = body.parameters as Record<string, unknown>;
  const allowed = Object.keys(defaultManagementParameters);
  const parameters: Record<string, number> = {};
  for (const key of allowed) {
    const value = parameterInput[key];
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
      res.status(400).json({ error: `Parámetro financiero inválido: ${key}` });
      return;
    }
    parameters[key] = value;
  }
  // The owner confirmed that $8,000,000 gross supersedes the workbook's old $7,500,000 floor.
  parameters.bonusFloorGross = 8_000_000;
  parameters.worker1Salary = DEFAULT_OPERATOR_LIQUID_BASE;
  parameters.worker2Salary = DEFAULT_OPERATOR_LIQUID_BASE;
  parameters.supervisorSalary = DEFAULT_SUPERVISOR_LIQUID_BASE;
  const salesToImport = Array.isArray(body.sales) ? body.sales as Array<Record<string, unknown>> : [];
  if (salesToImport.length > 1_000) {
    res.status(400).json({ error: "El archivo supera el límite de 1.000 ventas por importación" });
    return;
  }
  const validSales = salesToImport.filter((sale) =>
    Number.isInteger(sale.rowNumber) && Number(sale.rowNumber) >= 5 && Number(sale.rowNumber) <= 1000 &&
    typeof sale.date === "string" && !Number.isNaN(Date.parse(sale.date)) &&
    typeof sale.plate === "string" && sale.plate.trim().length > 0 &&
    ["PEQUENO", "MEDIANO", "GRANDE"].includes(String(sale.vehicleSize)) &&
    Array.isArray(sale.services) && sale.services.length > 0 && sale.services.every((name) => typeof name === "string") &&
    ["subtotal", "discount", "gross"].every((key) => Number.isInteger(sale[key]) && Number(sale[key]) >= 0) &&
    Number(sale.discount) <= Number(sale.subtotal) && Number(sale.gross) === Number(sale.subtotal) - Number(sale.discount)
  );
  if (validSales.length !== salesToImport.length) {
    res.status(400).json({ error: "Hay ventas con fecha, patente, tamaño o totales inválidos" });
    return;
  }
  const actor = requestActors.get(req);
  let newSales = 0;
  let duplicateSales = 0;
  await db.transaction(async (tx) => {
    const [lastService] = await tx.select({ sortOrder: services.sortOrder }).from(services)
      .orderBy(desc(services.sortOrder), desc(services.id)).limit(1);
    let nextSortOrder = (lastService?.sortOrder ?? -1) + 1;
    for (const service of validServices) {
      const name = String(service.name).trim();
      const [existing] = await tx.select().from(services).where(ilike(services.name, name)).limit(1);
      const values = {
        name,
        description: typeof service.description === "string" ? service.description : "",
        category: String(service.category),
        priceSmall: Number(service.priceSmall),
        priceMedium: Number(service.priceMedium),
        priceLarge: Number(service.priceLarge),
        price: Number(service.priceMedium),
        active: true,
      };
      if (existing) await tx.update(services).set(values).where(eq(services.id, existing.id));
      else {
        await tx.insert(services).values({
          ...values,
          sortOrder: nextSortOrder,
        });
        nextSortOrder += 1;
      }
    }
    await tx.insert(managementSettings).values({ id: 1, parameters, updatedAt: new Date() })
      .onConflictDoUpdate({ target: managementSettings.id, set: { parameters, updatedAt: new Date() } });
    for (const sale of validSales) {
      const serviceNames = sale.services as string[];
      const [primaryService] = await tx.select().from(services).where(ilike(services.name, serviceNames[0]!)).limit(1);
      if (!primaryService) throw new Error(`No se encontró el servicio ${serviceNames[0]}`);
      const stableValues = [
        Number(sale.rowNumber),
        new Date(String(sale.date)).toISOString(), String(sale.plate).trim().toUpperCase(),
        String(sale.vehicleSize), serviceNames.map((name) => name.trim()).join(" + "),
        Number(sale.subtotal), Number(sale.discount), Number(sale.gross),
      ];
      const sourceImportKey = createHash("sha256").update(JSON.stringify(stableValues)).digest("hex");
      const [alreadyImported] = await tx.select({ id: importedSales.id }).from(importedSales)
        .where(eq(importedSales.sourceImportKey, sourceImportKey)).limit(1);
      if (alreadyImported) {
        duplicateSales += 1;
        continue;
      }
      const [inserted] = await tx.insert(orders).values({
        branchId: requestBranchIds.get(req) ?? 1,
        branchName: (await currentBranch(req))?.name ?? "Sucursal original",
        plate: String(sale.plate).trim().toUpperCase(),
        customer: "Cliente importado desde Excel",
        serviceId: primaryService.id,
        serviceName: serviceNames.map((name) => name.trim()).join(" + "),
        vehicleSize: String(sale.vehicleSize),
        subtotal: Number(sale.subtotal),
        discountType: Number(sale.discount) > 0 ? "MONTO" : null,
        discountValue: Number(sale.discount) > 0 ? Number(sale.discount) : null,
        discountAmount: Number(sale.discount),
        price: Number(sale.gross),
        status: "PAGADO",
        enteredBy: "Importación Excel",
        lastActionBy: "Importación Excel",
        createdAt: new Date(String(sale.date)),
        updatedAt: new Date(String(sale.date)),
      }).returning({ id: orders.id });
      if (inserted) {
        await tx.insert(importedSales).values({ sourceImportKey, orderId: inserted.id });
        newSales += 1;
      }
    }
  });
  if (actor) await addAudit(actor.displayName, "EXCEL_IMPORTADO", `${validServices.length} servicios y parámetros importados; ${newSales} ventas añadidas y ${duplicateSales} duplicados omitidos`);
  res.json({ importedServices: validServices.length, importedSales: newSales, duplicateSales, existingOrdersChanged: 0 });
});

router.get("/services", async (req, res) => {
  if (!requireActor(req, res)) return;
  const rows = await db.select().from(services).orderBy(asc(services.sortOrder), asc(services.id));
  res.json(rows.map(serializeService));
});

router.post("/services/reorder", async (req, res): Promise<void> => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  const parsed = ReorderServicesBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const requestedIds = parsed.data.serviceIds;
  const existing = await db.select({ id: services.id }).from(services);
  if (!isCompleteServiceOrder(requestedIds, existing.map((service) => service.id))) {
    res.status(400).json({ error: "Envía cada servicio del catálogo una sola vez" });
    return;
  }
  await db.transaction(async (tx) => {
    for (const [sortOrder, id] of requestedIds.entries()) {
      await tx.update(services).set({ sortOrder }).where(eq(services.id, id));
    }
  });
  const rows = await db.select().from(services).orderBy(asc(services.sortOrder), asc(services.id));
  await addAudit(admin.userId, "SERVICIOS_REORDENADOS", "Orden del catálogo de servicios actualizado");
  res.json(ReorderServicesResponse.parse(rows.map(serializeService)));
});

router.post("/services", async (req, res) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  const actor = admin.userId;
  const input = CreateServiceBody.parse(req.body);
  const [lastService] = await db.select({ sortOrder: services.sortOrder }).from(services)
    .orderBy(desc(services.sortOrder), desc(services.id)).limit(1);
  const [created] = await db.insert(services).values({
    name: input.name.trim(),
    description: input.description.trim(),
    category: input.category,
    price: input.priceMedium,
    priceSmall: input.priceSmall,
    priceMedium: input.priceMedium,
    priceLarge: input.priceLarge,
    estimatedMinutesSmall: input.estimatedMinutesSmall,
    estimatedMinutesMedium: input.estimatedMinutesMedium,
    estimatedMinutesLarge: input.estimatedMinutesLarge,
    sortOrder: (lastService?.sortOrder ?? -1) + 1,
    active: true,
  }).returning();
  if (!created) {
    res.status(500).json({ error: "No se pudo crear el servicio" });
    return;
  }
  await addAudit(actor, "SERVICIO_CREADO", `Servicio ${created.name} agregado al catálogo`);
  res.status(201).json(serializeService(created));
});

router.patch("/services/:id", async (req, res) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  const actor = admin.userId;
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "Identificador de servicio inválido" });
    return;
  }
  const input = UpdateServiceBody.parse(req.body);
  if (Object.keys(input).length === 0) {
    res.status(400).json({ error: "Incluye al menos un cambio para el servicio" });
    return;
  }
  const [existing] = await db.select().from(services).where(eq(services.id, id)).limit(1);
  if (!existing) {
    res.status(404).json({ error: "Servicio no encontrado" });
    return;
  }
  const [updated] = await db.update(services).set({
    ...(input.name !== undefined ? { name: input.name.trim() } : {}),
    ...(input.description !== undefined ? { description: input.description.trim() } : {}),
    ...(input.category !== undefined ? { category: input.category } : {}),
    ...(input.priceSmall !== undefined ? { priceSmall: input.priceSmall } : {}),
    ...(input.priceMedium !== undefined ? { priceMedium: input.priceMedium, price: input.priceMedium } : {}),
    ...(input.priceLarge !== undefined ? { priceLarge: input.priceLarge } : {}),
    ...(input.estimatedMinutesSmall !== undefined ? { estimatedMinutesSmall: input.estimatedMinutesSmall } : {}),
    ...(input.estimatedMinutesMedium !== undefined ? { estimatedMinutesMedium: input.estimatedMinutesMedium } : {}),
    ...(input.estimatedMinutesLarge !== undefined ? { estimatedMinutesLarge: input.estimatedMinutesLarge } : {}),
    ...(input.active !== undefined ? { active: input.active } : {}),
  }).where(eq(services.id, id)).returning();
  if (!updated) {
    res.status(404).json({ error: "Servicio no encontrado" });
    return;
  }
  const changed = [
    input.name !== undefined ? "nombre" : null,
    input.description !== undefined ? "descripción" : null,
    input.category !== undefined ? "categoría" : null,
    input.priceSmall !== undefined || input.priceMedium !== undefined || input.priceLarge !== undefined ? "precios" : null,
    input.estimatedMinutesSmall !== undefined || input.estimatedMinutesMedium !== undefined || input.estimatedMinutesLarge !== undefined ? "tiempos estimados por tamaño" : null,
    input.active !== undefined ? "disponibilidad" : null,
  ].filter(Boolean).join(", ");
  await addAudit(actor, "SERVICIO_ACTUALIZADO", `Servicio ${updated.name} actualizado (${changed})`);
  res.json(serializeService(updated));
});

router.delete("/services/:id", async (req, res) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  const actor = admin.userId;
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "Identificador de servicio inválido" });
    return;
  }
  const [existing] = await db.select().from(services).where(eq(services.id, id)).limit(1);
  if (!existing) {
    res.status(404).json({ error: "Servicio no encontrado" });
    return;
  }
  if (!existing.active) {
    res.json(serializeService(existing));
    return;
  }
  const [updated] = await db.update(services).set({ active: false }).where(eq(services.id, id)).returning();
  if (!updated) {
    res.status(404).json({ error: "Servicio no encontrado" });
    return;
  }
  await addAudit(actor, "SERVICIO_QUITADO", `Servicio ${updated.name} quitado del catálogo activo`);
  res.json(serializeService(updated));
});

router.get("/orders", async (req, res) => {
  if (!requireActor(req, res)) return;
  const query = GetOrdersQueryParams.parse(req.query);
  const filters = [];
  if (requestActors.get(req)?.role !== "ADMIN") filters.push(eq(orders.branchId, requestBranchIds.get(req) ?? 1));
  if (query.status) filters.push(eq(orders.status, query.status));
  if (query.search) {
    const term = `%${query.search.trim()}%`;
    const searchFilters = [
      ilike(orders.plate, term),
      ilike(orders.customer, term),
      ilike(orders.phone, term),
      ilike(orders.serviceName, term),
    ];
    const barcodeId = query.search.trim().toUpperCase().replace(/[\s-]+/g, "").match(/^EC0*(\d+)$/)?.[1];
    if (barcodeId) {
      const id = Number(barcodeId);
      if (Number.isSafeInteger(id) && id > 0) searchFilters.push(eq(orders.id, id));
    }
    filters.push(or(...searchFilters)!);
  }
  const rows = await db
    .select()
    .from(orders)
    .where(filters.length > 0 ? and(...filters) : undefined)
    .orderBy(desc(orders.updatedAt));
  res.json(rows.map(serializeOrder));
});

router.post("/orders", async (req, res) => {
  const actor = requireActor(req, res);
  if (!actor) return;
  const branch = await currentBranch(req);
  if (!branch?.active) { res.status(400).json({ error: "Selecciona una sucursal activa antes de crear una orden" }); return; }
  const input = CreateOrderBody.parse(req.body);
  const assignedWorker = input.assignedWorkerId
    ? await resolveWorker(input.assignedWorkerId, branch.id) : null;
  if (assignedWorker && !["ADMIN", "SUPERVISOR"].includes(requestActors.get(req)?.role ?? "")) {
    res.status(403).json({ error: "Solo ADMIN o SUPERVISOR puede asignar trabajadores" }); return;
  }
  if (input.branchId !== undefined && input.branchId !== branch.id) {
    res.status(409).json({ error: "Tu sucursal cambió mientras completabas la orden. Revisa y confirma la nueva ubicación antes de guardar." });
    return;
  }
  const requestedIds = [...new Set(input.serviceIds)];
  if (requestedIds.length !== input.serviceIds.length) {
    res.status(400).json({ error: "No puedes agregar el mismo servicio más de una vez" });
    return;
  }
  const availableServices = await db
    .select()
    .from(services)
    .where(and(inArray(services.id, requestedIds), eq(services.active, true)));
  const servicesById = new Map(availableServices.map((service) => [service.id, service]));
  if (servicesById.size !== requestedIds.length) {
    res.status(400).json({ error: "Uno o más servicios seleccionados no están disponibles" });
    return;
  }
  const selectedServices = requestedIds.map((id) => servicesById.get(id)!);
  const primaryService = selectedServices[0];
  if (!primaryService) {
    res.status(400).json({ error: "Selecciona al menos un servicio" });
    return;
  }
  const serviceName = selectedServices.map((service) => service.name).join(" + ");
  const serviceEstimates = selectedServices.map((service) => serviceEstimateForSize(service, input.vehicleSize));
  const estimatedMinutes = serviceEstimates.every((minutes): minutes is number => minutes !== null)
    ? serviceEstimates.reduce((sum, minutes) => sum + minutes, 0)
    : null;
  const trackingToken = newTrackingToken();
  const catalogSubtotal = selectedServices.reduce((sum, service) => {
    const servicePrice = input.vehicleSize === "PEQUENO"
      ? service.priceSmall ?? service.price
      : input.vehicleSize === "GRANDE"
        ? service.priceLarge ?? service.price
        : service.priceMedium ?? service.price;
    return sum + servicePrice;
  }, 0);
  const subtotal = input.priceOverride ?? catalogSubtotal;
  const requestedDiscountType = input.discountType ?? null;
  const requestedDiscountValue = input.discountValue ?? null;
  const pricing = calculateOrderDiscount(subtotal, requestedDiscountType, requestedDiscountValue);
  if (!pricing.ok) {
    res.status(400).json({ error: pricing.error });
    return;
  }
  const { discountAmount, discountType, discountValue, total: price } = pricing;
  const [created] = await db
    .insert(orders)
    .values({
      branchId: branch.id,
      branchName: branch.name,
      assignedWorkerId: assignedWorker?.id ?? null,
      assignedWorkerName: assignedWorker?.name ?? null,
      plate: input.plate.trim().toUpperCase(),
      customer: input.customer.trim(),
      phone: input.phone.trim(),
      customerEmail: input.customerEmail?.trim() || null,
      serviceId: primaryService.id,
      serviceName,
      estimatedMinutes,
      customerStatusTokenHash: trackingToken.hash,
      vehicleSize: input.vehicleSize,
      subtotal,
      discountType,
      discountValue,
      discountAmount,
      price,
      enteredBy: actor,
      lastActionBy: actor,
    })
    .returning();
  if (!created) {
    res.status(500).json({ error: "No se pudo crear la orden" });
    return;
  }
  await db.insert(customerStatusTokens).values({
    orderId: created.id,
    tokenHash: trackingToken.hash,
    expiresAt: trackingTokenExpiresAt(),
  });
  await addAudit(
    actor,
    "ORDEN_CREADA",
    `Orden ${orderNumber(created.id)} ingresada para ${created.plate} con ${serviceName}; subtotal $${subtotal.toLocaleString("es-CL")}, descuento $${discountAmount.toLocaleString("es-CL")}, total $${price.toLocaleString("es-CL")}`,
    created.id,
  );
  const responseOrder = created.customerEmail
    ? (await deliverOrderReceipt(created.id, actor, req, customerStatusUrl(req, trackingToken.token))) ?? created
    : created;
  if (input.priceOverride !== null && input.priceOverride !== undefined) {
    await addAudit(
      actor,
      "CAMBIO_DE_PRECIO",
      `Precio de la orden ${orderNumber(created.id)} ajustado a $${price.toLocaleString("es-CL")}`,
      created.id,
      "WARNING",
    );
  }
  if (discountAmount > 0) {
    const discountDescription = discountType === "PORCENTAJE"
      ? `${discountValue}% ($${discountAmount.toLocaleString("es-CL")})`
      : `$${discountAmount.toLocaleString("es-CL")}`;
    await addAudit(
      actor,
      "DESCUENTO_APLICADO",
      `Descuento de ${discountDescription} aplicado a la orden ${orderNumber(created.id)}`,
      created.id,
      "WARNING",
    );
  }
  res.status(201).json(serializeOrder(responseOrder));
});

router.get("/worker/team", async (req, res): Promise<void> => {
  const actor = requestActors.get(req);
  if (!actor || !["ADMIN", "SUPERVISOR"].includes(actor.role)) {
    res.status(403).json({ error: "Solo ADMIN o SUPERVISOR puede gestionar trabajadores" });
    return;
  }
  try {
    const [users, invitations, activeBindings, activePairingCodes] = await Promise.all([
      clerkClient.users.getUserList({ limit: 500, orderBy: "-created_at" }),
      clerkClient.invitations.getInvitationList({ limit: 100, status: "pending", orderBy: "-created_at" }),
      db.select().from(workerDeviceBindings).where(isNull(workerDeviceBindings.revokedAt)),
      db.select().from(workerPairingCodes).where(and(isNull(workerPairingCodes.usedAt), gt(workerPairingCodes.expiresAt, new Date()))),
    ]);
    const devicesByUser = new Map(activeBindings.map((binding) => [binding.userId, binding]));
    const pairingByEmail = new Map(activePairingCodes.map((code) => [code.email.toLowerCase(), code]));
    const assignments = await db.select().from(staffBranchAssignments);
    const branchByEmail = new Map(assignments.map(assignment => [assignment.email, assignment.branchId]));
    const visibleEmail = (email: string) => actor.role === "ADMIN" ||
      (branchByEmail.get(email.toLowerCase()) ?? 1) === requestBranchIds.get(req);
    const workers = users.data
      .filter((user) => userRole(user.publicMetadata) === "OPERADOR" && visibleEmail(primaryEmail(user)))
      .map((user) => {
        const email = primaryEmail(user).toLowerCase();
        const device = devicesByUser.get(user.id);
        return {
          id: user.id,
          branchId: branchByEmail.get(email) ?? 1,
          email,
          displayName: [user.firstName, user.lastName].filter(Boolean).join(" ") || email,
          status: "ACTIVO" as const,
          deviceBound: Boolean(device),
          deviceName: device?.deviceName ?? null,
          pairingExpiresAt: pairingByEmail.get(email)?.expiresAt.toISOString() ?? null,
        };
      });
    const knownEmails = new Set(workers.map((worker) => worker.email));
    const pending = invitations.data
      .filter((invitation) => userRole(invitation.publicMetadata) === "OPERADOR" && visibleEmail(invitation.emailAddress) && !knownEmails.has(invitation.emailAddress.toLowerCase()))
      .map((invitation) => {
        const email = invitation.emailAddress.toLowerCase();
        const pairing = pairingByEmail.get(email);
        return {
          id: invitation.id,
          branchId: branchByEmail.get(email) ?? 1,
          email,
          displayName: [invitation.publicMetadata?.firstName, invitation.publicMetadata?.lastName]
            .filter((part): part is string => typeof part === "string" && part.length > 0).join(" ") || email,
          status: "INVITADO" as const,
          deviceBound: false,
          deviceName: null,
          pairingExpiresAt: pairing?.expiresAt.toISOString() ?? null,
        };
      });
    res.json(GetWorkerTeamResponse.parse([...workers, ...pending]));
  } catch (error) {
    req.log.error({ err: error }, "Could not load worker team");
    res.status(503).json({ error: "No se pudo cargar el equipo de trabajadores" });
  }
});

router.post("/worker/invitations", async (req, res): Promise<void> => {
  const actor = requestActors.get(req);
  if (!actor || !["ADMIN", "SUPERVISOR"].includes(actor.role)) {
    res.status(403).json({ error: "Solo ADMIN o SUPERVISOR puede invitar trabajadores" });
    return;
  }
  const parsed = CreateWorkerInvitationBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const input = parsed.data;
  const email = input.email.toLowerCase().trim();
  try {
    const [existingUser] = await clerkClient.users.getUserList({ emailAddress: [email], limit: 1 }).then((result) => result.data);
    if (existingUser) {
      res.status(409).json({ error: "Ese correo ya tiene una cuenta; genera un enlace de tablet desde la lista de trabajadores." });
      return;
    }
    const invitation = await clerkClient.invitations.createInvitation({
      emailAddress: email,
      notify: true,
      publicMetadata: {
        role: "OPERADOR",
        branchId: requestBranchIds.get(req) ?? 1,
        firstName: input.firstName.trim(),
        lastName: input.lastName.trim(),
      },
      redirectUrl: new URL("/ecoclean-worker/sign-up", workerPortalOrigin(req)).toString(),
    });
    await setStaffBranch(email, requestBranchIds.get(req) ?? 1);
    const pairing = await createWorkerPairingLink(req, email, invitation.id, actor.userId);
    await addAudit(actor.userId, "TRABAJADOR_INVITADO", `Invitación OPERADOR creada para ${email}`);
    res.status(201).json({
      id: invitation.id,
      email,
      displayName: `${input.firstName.trim()} ${input.lastName.trim()}`,
      invitationUrl: invitation.url,
      ...pairing,
    });
  } catch (error) {
    req.log.error({ err: error }, "Could not invite worker");
    res.status(400).json({ error: "No se pudo crear la invitación. Verifica el correo y que no exista otra invitación pendiente." });
  }
});

router.post("/worker/team/:userId/pairing-code", async (req, res): Promise<void> => {
  const actor = requestActors.get(req);
  const params = RegenerateWorkerPairingLinkParams.safeParse(req.params);
  if (!actor || !["ADMIN", "SUPERVISOR"].includes(actor.role)) {
    res.status(403).json({ error: "Solo ADMIN o SUPERVISOR puede generar enlaces" });
    return;
  }
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  try {
    const user = await clerkClient.users.getUser(params.data.userId);
    if (userRole(user.publicMetadata) !== "OPERADOR") {
      res.status(404).json({ error: "Trabajador no encontrado" });
      return;
    }
    const email = primaryEmail(user).toLowerCase();
    const now = new Date();
    await db.update(workerPairingCodes).set({ usedAt: now })
      .where(and(eq(workerPairingCodes.email, email), isNull(workerPairingCodes.usedAt)));
    await db.update(workerDeviceBindings).set({ revokedAt: now, updatedAt: now })
      .where(and(eq(workerDeviceBindings.userId, user.id), isNull(workerDeviceBindings.revokedAt)));
    const pairing = await createWorkerPairingLink(req, email, `existing:${user.id}:${Date.now()}`, actor.userId);
    await addAudit(actor.userId, "ENLACE_TABLET_REGENERADO", `Enlace de tablet regenerado para ${email}`, undefined, "WARNING");
    res.json(pairing);
  } catch (error) {
    req.log.error({ err: error }, "Could not regenerate worker pairing link");
    res.status(404).json({ error: "Trabajador no encontrado" });
  }
});

router.delete("/worker/team/:userId/device", async (req, res): Promise<void> => {
  const actor = requestActors.get(req);
  const params = RevokeWorkerDeviceParams.safeParse(req.params);
  if (!actor || !["ADMIN", "SUPERVISOR"].includes(actor.role)) {
    res.status(403).json({ error: "Solo ADMIN o SUPERVISOR puede revocar tablets" });
    return;
  }
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const now = new Date();
  const [revoked] = await db.update(workerDeviceBindings).set({ revokedAt: now, updatedAt: now })
    .where(and(eq(workerDeviceBindings.userId, params.data.userId), isNull(workerDeviceBindings.revokedAt)))
    .returning();
  if (!revoked) {
    res.status(404).json({ error: "No hay una tablet activa para ese trabajador" });
    return;
  }
  const user = await clerkClient.users.getUser(params.data.userId);
  const email = primaryEmail(user).toLowerCase();
  await db.update(workerPairingCodes).set({ usedAt: now })
    .where(and(eq(workerPairingCodes.email, email), isNull(workerPairingCodes.usedAt)));
  await addAudit(actor.userId, "TABLET_TRABAJADOR_REVOCADA", `Tablet revocada para ${email}`, undefined, "WARNING");
  res.json({
    id: user.id,
    email,
    displayName: [user.firstName, user.lastName].filter(Boolean).join(" ") || email,
    status: "ACTIVO",
    deviceBound: false,
    deviceName: null,
    pairingExpiresAt: null,
  });
});

router.post("/worker/device/pair", async (req, res): Promise<void> => {
  const actor = requestActors.get(req);
  const input = PairWorkerDeviceBody.safeParse(req.body);
  if (!actor || actor.role !== "OPERADOR") {
    res.status(403).json({ error: "El emparejamiento requiere una cuenta de trabajador invitada" });
    return;
  }
  if (!input.success) {
    res.status(400).json({ error: input.error.message });
    return;
  }
  const authUserId = getAuth(req).userId;
  if (!authUserId) {
    res.status(401).json({ error: "Inicia sesión con la cuenta invitada del trabajador" });
    return;
  }
  const user = await clerkClient.users.getUser(authUserId);
  const email = primaryEmail(user).toLowerCase();
  const codeHash = createHash("sha256").update(input.data.pairingCode.trim().toUpperCase()).digest("hex");
  const now = new Date();
  const [pairing] = await db.update(workerPairingCodes).set({ usedAt: now })
    .where(and(
      eq(workerPairingCodes.codeHash, codeHash),
      eq(workerPairingCodes.email, email),
      isNull(workerPairingCodes.usedAt),
      gt(workerPairingCodes.expiresAt, now),
    )).returning();
  if (!pairing) {
    res.status(403).json({ error: "El enlace venció, ya se usó o pertenece a otra cuenta" });
    return;
  }
  const deviceToken = randomBytes(32).toString("hex");
  const [binding] = await db.insert(workerDeviceBindings).values({
    userId: actor.userId,
    deviceTokenHash: createHash("sha256").update(deviceToken).digest("hex"),
    deviceName: input.data.deviceName.trim(),
    boundAt: now,
    revokedAt: null,
    updatedAt: now,
  }).onConflictDoUpdate({
    target: workerDeviceBindings.userId,
    set: {
      deviceTokenHash: createHash("sha256").update(deviceToken).digest("hex"),
      deviceName: input.data.deviceName.trim(),
      boundAt: now,
      revokedAt: null,
      updatedAt: now,
    },
  }).returning();
  await addAudit(actor.userId, "TABLET_TRABAJADOR_VINCULADA", `Tablet autorizada para ${email}: ${binding.deviceName}`);
  res.json({ deviceToken, deviceName: binding.deviceName });
});

router.get("/worker/orders", async (req, res): Promise<void> => {
  const actor = await requireWorkerDevice(req, res);
  if (!actor) return;
  const recentFinishCutoff = new Date(Date.now() - 12 * 60 * 60 * 1000);
  const rows = await db
    .select()
    .from(orders)
    .where(and(eq(orders.branchId, requestBranchIds.get(req) ?? 1),
      or(
        and(eq(orders.status, "INGRESADO"), or(isNull(orders.assignedWorkerId), eq(orders.assignedWorkerId, actor.userId))),
        and(eq(orders.status, "EN_SERVICIO"), or(isNull(orders.workerUserId), eq(orders.workerUserId, actor.userId))),
        and(eq(orders.status, "LISTO"), or(isNull(orders.workerUserId), eq(orders.workerUserId, actor.userId))),
      ), or(
      inArray(orders.status, ["INGRESADO", "EN_SERVICIO"]),
      and(eq(orders.status, "LISTO"), gt(orders.serviceFinishedAt, recentFinishCutoff)),
    )))
    .orderBy(asc(orders.createdAt));
  res.json(rows.map(serializeWorkerOrder));
});

router.post("/worker/orders/:id/start", async (req, res) => {
  const actor = await requireWorkerDevice(req, res);
  if (!actor) return;
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) {
    res.status(404).json({ error: "Orden no encontrada" });
    return;
  }
  const input = StartWorkerServiceBody.parse(req.body);
  if (input.workerCount === 2 && !input.partnerName?.trim()) {
    res.status(400).json({ error: "Indica el nombre del segundo colaborador" });
    return;
  }
  const startedAt = new Date();
  const started = await db.transaction(async tx => {
    const branchId = requestBranchIds.get(req) ?? 1;
    await lockBranch(tx, branchId);
    const shift = await requireOpenWorkerShift(tx, branchId, actor.userId);
    const [started] = await tx
    .update(orders)
    .set({
      status: "EN_SERVICIO",
      serviceStartedAt: startedAt,
      workerCount: input.workerCount,
      workerName: actor.displayName,
      workerUserId: actor.userId,
      workerShiftId: shift.id,
      assignedWorkerId: actor.userId,
      assignedWorkerName: actor.displayName,
      workerPartnerName: input.workerCount === 2 ? input.partnerName?.trim() ?? null : null,
      workerPartnerJoinedAt: input.workerCount === 2 ? startedAt : null,
      lastActionBy: actor.userId,
      updatedAt: startedAt,
    })
    .where(and(
      eq(orders.id, id),
      eq(orders.branchId, branchId),
      or(isNull(orders.assignedWorkerId), eq(orders.assignedWorkerId, actor.userId)),
      eq(orders.status, "INGRESADO"),
      isNull(orders.serviceStartedAt),
    ))
    .returning();
    if (started) await workforceAudit(tx, actor.userId, "SERVICIO_INICIADO",
      `Orden ${orderNumber(id)} iniciada por ${input.workerCount} colaborador${input.workerCount === 1 ? "" : "es"}; turno ${shift.id}`, id);
    return started;
  });
  if (!started) {
    const [existing] = await db.select().from(orders).where(eq(orders.id, id)).limit(1);
    res.status(existing ? 409 : 404).json({
      error: existing ? "Esta orden ya se inició o ya no está en espera" : "Orden no encontrada",
    });
    return;
  }
  await notifyCustomerOfWorkerStage(started, "TRABAJANDO", actor.userId, req);
  res.json(serializeWorkerOrder(started));
});

router.post("/worker/orders/:id/partner", async (req, res): Promise<void> => {
  const actor = await requireWorkerDevice(req, res);
  if (!actor) return;
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) {
    res.status(404).json({ error: "Orden no encontrada" });
    return;
  }
  const input = AddWorkerPartnerBody.parse(req.body);
  const partnerName = input.partnerName.trim();
  if (!partnerName) {
    res.status(400).json({ error: "Indica el nombre del colaborador que se suma" });
    return;
  }
  const joinedAt = new Date();
  const [updated] = await db
    .update(orders)
    .set({
      workerCount: 2,
      workerPartnerName: partnerName,
      workerPartnerJoinedAt: joinedAt,
      lastActionBy: actor.userId,
      updatedAt: joinedAt,
    })
    .where(and(
      eq(orders.id, id),
      eq(orders.status, "EN_SERVICIO"),
      or(isNull(orders.workerUserId), eq(orders.workerUserId, actor.userId)),
      eq(orders.workerCount, 1),
      isNull(orders.workerPartnerName),
    ))
    .returning();
  if (!updated) {
    const [existing] = await db.select().from(orders).where(eq(orders.id, id)).limit(1);
    res.status(existing ? 409 : 404).json({
      error: existing
        ? "El servicio debe estar en curso y todavía no tener un ayudante"
        : "Orden no encontrada",
    });
    return;
  }
  await addAudit(
    actor.userId,
    "AYUDANTE_AGREGADO",
    `Se agregó a ${partnerName} a la orden ${orderNumber(id)}; tiempo estimado recalculado`,
    id,
  );
  res.json(serializeWorkerOrder(updated));
});

router.post("/worker/orders/:id/finish", async (req, res) => {
  const actor = await requireWorkerDevice(req, res);
  if (!actor) return;
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) {
    res.status(404).json({ error: "Orden no encontrada" });
    return;
  }
  const finishedAt = new Date();
  const [finished] = await db
    .update(orders)
    .set({
      status: "LISTO",
      serviceFinishedAt: finishedAt,
      lastActionBy: actor.userId,
      updatedAt: finishedAt,
    })
    .where(and(
      eq(orders.id, id),
      eq(orders.status, "EN_SERVICIO"),
      or(isNull(orders.workerUserId), eq(orders.workerUserId, actor.userId)),
      isNotNull(orders.serviceStartedAt),
      isNull(orders.serviceFinishedAt),
    ))
    .returning();
  if (!finished) {
    const [existing] = await db.select().from(orders).where(eq(orders.id, id)).limit(1);
    res.status(existing ? 409 : 404).json({
      error: existing ? "La orden no tiene un servicio activo para finalizar" : "Orden no encontrada",
    });
    return;
  }
  const duration = finished.serviceStartedAt
    ? Math.max(0, Math.round((finishedAt.getTime() - finished.serviceStartedAt.getTime()) / 60_000))
    : null;
  await addAudit(
    actor.userId,
    "SERVICIO_FINALIZADO",
    `Orden ${orderNumber(id)} finalizada${duration === null ? "" : ` en ${duration} minutos`}`,
    id,
  );
  await notifyCustomerOfWorkerStage(finished, "FINALIZADO", actor.userId, req);
  const responseOrder = await deliverBackupNotification(id, actor.userId, req) ?? finished;
  res.json(serializeWorkerOrder(responseOrder));
});

router.get("/customer-status/:token", async (req, res) => {
  const rawToken = Array.isArray(req.params.token) ? req.params.token[0] : req.params.token;
  if (!rawToken || !/^[a-f0-9]{64}$/i.test(rawToken)) {
    res.status(404).json({ error: "Enlace de seguimiento no válido" });
    return;
  }
  const [issuedToken] = await db
    .select()
    .from(customerStatusTokens)
    .where(eq(customerStatusTokens.tokenHash, trackingTokenHash(rawToken)))
    .limit(1);
  const [order] = issuedToken
    ? await db.select().from(orders).where(eq(orders.id, issuedToken.orderId)).limit(1)
    : await db.select().from(orders).where(eq(orders.customerStatusTokenHash, trackingTokenHash(rawToken))).limit(1);
  const expiresAt = issuedToken?.expiresAt
    ?? trackingTokenExpiresAt(issuedToken?.createdAt ?? order?.createdAt ?? new Date(0));
  if (!order || expiresAt <= new Date()) {
    res.status(404).json({ error: "Enlace de seguimiento no válido" });
    return;
  }
  res.set("Cache-Control", "no-store, private");
  res.json({
    serviceName: order.serviceName,
    status: order.status,
    estimatedMinutes: order.estimatedMinutes,
    serviceStartedAt: order.serviceStartedAt?.toISOString() ?? null,
    estimatedFinishAt: estimatedFinish(order)?.toISOString() ?? null,
    serviceFinishedAt: order.serviceFinishedAt?.toISOString() ?? null,
    updatedAt: order.updatedAt.toISOString(),
  });
});

router.post("/orders/:id/tracking-link", async (req, res) => {
  const actor = requireActor(req, res);
  if (!actor) return;
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) {
    res.status(404).json({ error: "Orden no encontrada" });
    return;
  }
  const [existing] = await db.select().from(orders).where(eq(orders.id, id)).limit(1);
  if (!existing) {
    res.status(404).json({ error: "Orden no encontrada" });
    return;
  }
  const token = newTrackingToken();
  await db.insert(customerStatusTokens).values({
    orderId: id,
    tokenHash: token.hash,
    expiresAt: trackingTokenExpiresAt(),
  });
  await addAudit(actor, "ENLACE_CLIENTE_GENERADO", `Enlace de seguimiento generado para ${orderNumber(id)}`, id);
  res.json({ url: customerStatusUrl(req, token.token) });
});

router.get("/orders/barcode/:barcode", async (req, res) => {
  if (!requireActor(req, res)) return;
  const rawBarcode = Array.isArray(req.params.barcode) ? req.params.barcode[0] : req.params.barcode;
  const normalized = rawBarcode?.trim().toUpperCase().replace(/[\s-]+/g, "") ?? "";
  const idText = normalized.match(/^EC0*(\d+)$/)?.[1];
  const id = Number(idText);
  if (!idText || !Number.isSafeInteger(id) || id <= 0) {
    res.status(404).json({ error: "No encontramos una orden con ese código" });
    return;
  }
  const [order] = await db.select().from(orders).where(eq(orders.id, id)).limit(1);
  if (!order || orderNumber(order.id) !== `EC${idText.padStart(6, "0")}`) {
    res.status(404).json({ error: "No encontramos una orden con ese código" });
    return;
  }
  res.json(serializeOrder(order));
});

router.get("/orders/:id", async (req, res) => {
  if (!requireActor(req, res)) return;
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) {
    res.status(404).json({ error: "Orden no encontrada" });
    return;
  }
  const [order] = await db.select().from(orders).where(eq(orders.id, id)).limit(1);
  if (!order) {
    res.status(404).json({ error: "Orden no encontrada" });
    return;
  }
  res.json(serializeOrder(order));
});

router.get("/orders/:id/barcode.png", async (req, res) => {
  if (!requireActor(req, res)) return;
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) {
    res.status(404).json({ error: "Orden no encontrada" });
    return;
  }
  const [order] = await db.select({ id: orders.id }).from(orders).where(eq(orders.id, id)).limit(1);
  if (!order) {
    res.status(404).json({ error: "Orden no encontrada" });
    return;
  }
  const png = await createOrderBarcodePng(orderNumber(id));
  res
    .set("Content-Type", "image/png")
    .set("Cache-Control", "private, max-age=300")
    .send(png);
});

router.patch("/orders/:id", async (req, res) => {
  const actor = requireActor(req, res);
  if (!actor) return;
  const id = Number(req.params.id);
  const input = UpdateOrderBody.parse(req.body);
  const [existing] = await db.select().from(orders).where(eq(orders.id, id)).limit(1);
  if (!existing) {
    res.status(404).json({ error: "Orden no encontrada" });
    return;
  }
  const emailProvided = input.customerEmail !== undefined;
  const nextEmail = emailProvided ? input.customerEmail?.trim() || null : existing.customerEmail;
  const emailChanged = emailProvided && nextEmail !== existing.customerEmail;
  const previousSubtotal = existing.subtotal ?? existing.price;
  const basePrice = input.priceOverride !== undefined && input.priceOverride !== null
    ? input.priceOverride
    : previousSubtotal;
  const priceChanged = input.priceOverride !== undefined && input.priceOverride !== null;
  const existingDiscountType = existing.discountType === "PORCENTAJE" || existing.discountType === "MONTO"
    ? existing.discountType
    : null;
  const existingDiscountValue = existingDiscountType ? existing.discountValue : null;
  const pricing = recalculateOrderDiscount(basePrice, existingDiscountType, existingDiscountValue);
  if (!pricing.ok) {
    res.status(409).json({ error: "No se pudo recalcular el descuento guardado para esta orden" });
    return;
  }
  const { discountAmount, discountType, discountValue, total: updatedPrice } = pricing;
  const [updated] = await db
    .update(orders)
    .set({
      customer: input.customer ?? existing.customer,
      phone: input.phone ?? existing.phone,
      customerEmail: nextEmail,
      ...(emailChanged ? { receiptEmailStatus: "NO_ENVIADO", receiptSentAt: null } : {}),
      ...(priceChanged ? {
        subtotal: basePrice,
        discountType,
        discountValue,
        discountAmount,
        price: updatedPrice,
      } : {}),
      lastActionBy: actor,
      updatedAt: new Date(),
    })
    .where(eq(orders.id, id))
    .returning();
  if (priceChanged && basePrice !== previousSubtotal) {
    await addAudit(
      actor,
      "CAMBIO_DE_PRECIO",
      `Orden ${orderNumber(id)}: subtotal $${previousSubtotal.toLocaleString("es-CL")} → $${basePrice.toLocaleString("es-CL")}; descuento $${existing.discountAmount.toLocaleString("es-CL")} → $${discountAmount.toLocaleString("es-CL")}; total $${existing.price.toLocaleString("es-CL")} → $${updatedPrice.toLocaleString("es-CL")}`,
      id,
      "WARNING",
    );
  }
  if (input.reason) {
    await addAudit(actor, "ORDEN_EDITADA", input.reason, id);
  }
  const responseOrder = emailChanged && nextEmail
    ? (await deliverOrderReceipt(id, actor, req)) ?? updated!
    : updated!;
  res.json(serializeOrder(responseOrder));
});

router.post("/orders/:id/receipt", async (req, res) => {
  const actor = requireActor(req, res);
  if (!actor) return;
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) {
    res.status(404).json({ error: "Orden no encontrada" });
    return;
  }
  const [existing] = await db.select().from(orders).where(eq(orders.id, id)).limit(1);
  if (!existing) {
    res.status(404).json({ error: "Orden no encontrada" });
    return;
  }
  if (!existing.customerEmail) {
    res.status(400).json({ error: "Agrega el correo del cliente antes de enviar el comprobante" });
    return;
  }
  if (existing.receiptEmailStatus === "ENVIADO") {
    res.status(409).json({ error: "El comprobante ya fue enviado a este correo" });
    return;
  }
  if (existing.receiptEmailStatus === "ENVIANDO") {
    res.status(409).json({ error: "El comprobante ya se está enviando" });
    return;
  }
  const updated = await deliverOrderReceipt(id, actor, req);
  if (!updated) {
    res.status(500).json({ error: "No se pudo actualizar el estado del comprobante" });
    return;
  }
  res.json(serializeOrder(updated));
});

router.post("/orders/:id/backup-notification", async (req, res) => {
  const actor = requireActor(req, res);
  if (!actor) return;
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) {
    res.status(404).json({ error: "Orden no encontrada" });
    return;
  }
  const [existing] = await db.select().from(orders).where(eq(orders.id, id)).limit(1);
  if (!existing) {
    res.status(404).json({ error: "Orden no encontrada" });
    return;
  }
  if (existing.status !== "LISTO") {
    res.status(409).json({ error: "La notificación está disponible al finalizar el servicio" });
    return;
  }
  if (existing.backupNotificationStatus === "ENVIADO") {
    res.status(409).json({ error: "La notificación de respaldo ya fue enviada" });
    return;
  }
  if (existing.backupNotificationStatus === "ENVIANDO") {
    res.status(409).json({ error: "La notificación de respaldo ya se está enviando" });
    return;
  }
  const [settings] = await db.select().from(notificationSettings).limit(1);
  if (!settings?.backupNotificationsEnabled || !settings.backupEmail) {
    res.status(400).json({ error: "Configura y activa el correo de respaldo antes de reintentar" });
    return;
  }
  const updated = await deliverBackupNotification(id, actor, req);
  if (!updated) {
    res.status(500).json({ error: "No se pudo actualizar el estado de la notificación" });
    return;
  }
  res.json(serializeOrder(updated));
});

router.post("/orders/:id/status", async (req, res) => {
  const actor = requireActor(req, res);
  if (!actor) return;
  const id = Number(req.params.id);
  const input = UpdateOrderStatusBody.parse(req.body);
  if (input.status === "EN_SERVICIO" || input.status === "LISTO") {
    res.status(409).json({ error: "Usa la tablet del trabajador para iniciar o finalizar el servicio" });
    return;
  }
  const [existing] = await db.select().from(orders).where(eq(orders.id, id)).limit(1);
  if (!existing) {
    res.status(404).json({ error: "Orden no encontrada" });
    return;
  }
  const status = input.status as OrderStatus;
  const legacyRequeue =
    existing.status === "EN_SERVICIO" &&
    existing.serviceStartedAt === null &&
    status === "INGRESADO" &&
    ["ADMIN", "SUPERVISOR"].includes(requestActors.get(req)?.role ?? "");
  if (existing.status === "EN_SERVICIO" && !legacyRequeue) {
    res.status(409).json({ error: "El cronómetro activo solo se cierra desde la tablet del trabajador" });
    return;
  }
  if (existing.serviceStartedAt && status === "INGRESADO") {
    res.status(409).json({ error: "No se puede reiniciar ni pausar un servicio que ya comenzó" });
    return;
  }
  const [updated] = await db
    .update(orders)
    .set({ status, lastActionBy: actor, updatedAt: new Date() })
    .where(eq(orders.id, id))
    .returning();
  await addAudit(
    actor,
    status === "ANULADO" ? "ORDEN_ANULADA" : "ESTADO_ACTUALIZADO",
    input.reason ?? `Orden ${orderNumber(id)} pasó de ${existing.status} a ${status}`,
    id,
    status === "ANULADO" ? "CRITICAL" : legacyRequeue ? "WARNING" : "INFO",
  );
  const responseOrder = existing.status !== "LISTO" && status === "LISTO"
    ? (await deliverBackupNotification(id, actor, req)) ?? updated!
    : updated!;
  res.json(serializeOrder(responseOrder));
});

router.post("/orders/:id/payment", async (req, res) => {
  const actor = requireActor(req, res);
  if (!actor) return;
  const id = Number(req.params.id);
  const input = RecordPaymentBody.parse(req.body);
  const method = input.method as PaymentMethod;
  const [existing] = await db.select().from(orders).where(eq(orders.id, id)).limit(1);
  if (!existing) {
    res.status(404).json({ error: "Orden no encontrada" });
    return;
  }
  if (input.amount !== null && input.amount !== undefined && input.amount !== existing.price) {
    res.status(400).json({ error: "El monto recibido debe coincidir con el total de la orden" });
    return;
  }
  const [updated] = await db
    .update(orders)
    .set({
      status: "PAGADO",
      paymentMethod: method,
      lastActionBy: actor,
      updatedAt: new Date(),
    })
    .where(eq(orders.id, id))
    .returning();
  await addAudit(
    actor,
    "PAGO_REGISTRADO",
    `Pago de $${existing.price.toLocaleString("es-CL")} registrado con ${method.toLowerCase()}`,
    id,
  );
  res.json(serializeOrder(updated!));
});

router.get("/audit", async (req, res) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  const rows = await db.select().from(auditEvents).orderBy(desc(auditEvents.timestamp)).limit(100);
  res.json(rows.map(serializeAudit));
});

router.get("/settings/branch", async (req, res): Promise<void> => {
  const branch = await currentBranch(req);
  res.set("Cache-Control", "no-store");
  res.json(GetBranchSettingsResponse.parse(branch));
});

router.put("/settings/branch", async (req, res): Promise<void> => {
  const actor = await requireAdmin(req, res);
  if (!actor) return;
  const parsed = UpdateBranchSettingsBody.safeParse(req.body);
  if (!parsed.success || !parsed.data.name.trim()) {
    res.status(400).json({ error: "Indica un nombre válido para la sucursal" });
    return;
  }
  if (parsed.data.id !== undefined && parsed.data.id !== requestBranchIds.get(req)) {
    res.status(409).json({ error: "La sucursal de trabajo cambió. Reabre la edición para confirmar la ubicación." });
    return;
  }
  const data = { name: parsed.data.name.trim(), address: parsed.data.address.trim(), updatedAt: new Date() };
  const [saved] = await db.update(branches).set(data).where(eq(branches.id, requestBranchIds.get(req) ?? 1)).returning();
  await addAudit(actor.userId, "SUCURSAL_ACTUALIZADA", `Sucursal configurada: ${saved.name}`);
  res.json(GetBranchSettingsResponse.parse(saved));
});

router.get("/settings/notifications", async (req, res) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  const [settings] = await db.select().from(notificationSettings).limit(1);
  res.json(serializeNotificationSettings(settings));
});

router.put("/settings/notifications", async (req, res) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  const input = UpdateNotificationSettingsBody.parse(req.body);
  const backupEmail = input.backupEmail?.trim().toLowerCase() || null;
  if (input.backupNotificationsEnabled && !backupEmail) {
    res.status(400).json({ error: "Agrega un correo antes de activar los avisos de respaldo" });
    return;
  }
  const [updated] = await db
    .insert(notificationSettings)
    .values({
      id: 1,
      backupEmail,
      backupNotificationsEnabled: input.backupNotificationsEnabled,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: notificationSettings.id,
      set: {
        backupEmail,
        backupNotificationsEnabled: input.backupNotificationsEnabled,
        updatedAt: new Date(),
      },
    })
    .returning();
  if (!updated) {
    res.status(500).json({ error: "No se pudo guardar la configuración de notificaciones" });
    return;
  }
  await addAudit(
    admin.userId,
    "CORREO_RESPALDO_ACTUALIZADO",
    input.backupNotificationsEnabled
      ? "Avisos de servicio finalizado activados"
      : "Avisos de servicio finalizado desactivados",
  );
  res.json(serializeNotificationSettings(updated));
});

router.get("/bootstrap", async (_req, res) => {
  try {
    const users = await clerkClient.users.getUserList({ limit: 1 });
    res.json({ allowed: users.totalCount === 0 });
  } catch {
    res.status(503).json({ error: "No se pudo verificar el estado inicial de Clerk" });
  }
});

router.get("/users", async (req, res) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;

  try {
    const [users, invitations] = await Promise.all([
      clerkClient.users.getUserList({ limit: 100, orderBy: "-created_at" }),
      clerkClient.invitations.getInvitationList({ limit: 100, status: "pending", orderBy: "-created_at" }),
    ]);
    const accounts = users.data.map(serializeUser);
    const knownEmails = new Set(accounts.map((account) => account.email.toLowerCase()));
    const pending = invitations.data
      .filter((invitation) => !knownEmails.has(invitation.emailAddress.toLowerCase()))
      .map((invitation) => ({
        id: invitation.id,
        email: invitation.emailAddress,
        firstName: typeof invitation.publicMetadata?.firstName === "string" ? invitation.publicMetadata.firstName : "",
        lastName: typeof invitation.publicMetadata?.lastName === "string" ? invitation.publicMetadata.lastName : "",
        role: userRole(invitation.publicMetadata),
        status: "INVITADO" as const,
        createdAt: new Date(invitation.createdAt).toISOString(),
        invitationId: invitation.id,
      }));
    const assignments = await db.select().from(staffBranchAssignments);
    const branchByEmail = new Map(assignments.map(assignment => [assignment.email, assignment.branchId]));
    res.json([...accounts, ...pending].map(account => ({
      ...account, branchId: branchByEmail.get(account.email.toLowerCase()) ?? 1,
    })));
  } catch {
    res.status(503).json({ error: "No se pudo cargar el equipo desde Clerk" });
  }
});

router.post("/users", async (req, res) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  const input = InviteUserBody.parse(req.body);

  try {
    const invitation = await clerkClient.invitations.createInvitation({
      emailAddress: input.email.toLowerCase().trim(),
      notify: true,
      publicMetadata: {
        role: input.role,
        branchId: requestBranchIds.get(req) ?? 1,
        firstName: input.firstName.trim(),
        lastName: input.lastName.trim(),
      },
    });
    await setStaffBranch(input.email, requestBranchIds.get(req) ?? 1);
    await addAudit(
      admin.userId,
      "USUARIO_INVITADO",
      `Invitación creada para ${input.email} con rol ${input.role}`,
      undefined,
      "INFO",
    );
    res.status(201).json({
      id: invitation.id,
      email: invitation.emailAddress,
      firstName: input.firstName.trim(),
      lastName: input.lastName.trim(),
      role: input.role,
      status: "INVITADO",
      createdAt: new Date(invitation.createdAt).toISOString(),
      invitationId: invitation.id,
    });
  } catch {
    res.status(400).json({ error: "No se pudo crear la invitación. Verifica que el correo no esté registrado." });
  }
});

router.delete("/users/:id", async (req, res) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;
  const userId = req.params.id;
  if (userId === admin.userId) {
    res.status(400).json({ error: "No puedes eliminar tu propio acceso de administrador" });
    return;
  }

  try {
    const user = await clerkClient.users.getUser(userId);
    const email = primaryEmail(user).toLowerCase();
    const now = new Date();
    await db.update(workerDeviceBindings).set({ revokedAt: now, updatedAt: now })
      .where(and(eq(workerDeviceBindings.userId, userId), isNull(workerDeviceBindings.revokedAt)));
    await db.update(workerPairingCodes).set({ usedAt: now })
      .where(and(eq(workerPairingCodes.email, email), isNull(workerPairingCodes.usedAt)));
    await clerkClient.users.deleteUser(userId);
    actorCache.delete(userId);
    await db.delete(staffBranchAssignments).where(eq(staffBranchAssignments.email, email));
    await addAudit(admin.userId, "USUARIO_ELIMINADO", `Acceso ${userId} eliminado por el administrador`, undefined, "WARNING");
    res.status(204).send();
  } catch {
    res.status(404).json({ error: "Usuario no encontrado o ya eliminado" });
  }
});

const workforceErrors: ErrorRequestHandler = (error, _req, res, next) => {
  if (error instanceof WorkforceError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  next(error);
};
router.use(workforceErrors);
export default router;