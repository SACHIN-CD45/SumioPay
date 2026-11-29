import crypto from 'crypto';
import { IMerchant } from '../models/merchant.model';
import { IOrder } from '../models/order.model';
import { SaasPlan, ISaasPlan } from '../models/saasPlan.model';
import { CustomerEntitlement, ICustomerEntitlement } from '../models/customerEntitlement.model';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function generateLicenseKey(): string {
  const seg = () => crypto.randomBytes(2).toString('hex').toUpperCase();
  return `SUMIO-${seg()}-${seg()}-${seg()}-${seg()}`;
}

export function computeEntitlementRenewalExpiry(params: {
  now?: Date;
  currentStatus?: string;
  currentExpiresAt?: Date | null;
  durationDays: number;
}): Date {
  const now = params.now || new Date();
  const days = Math.max(1, Math.round(params.durationDays || 30));
  const existing = params.currentExpiresAt ? new Date(params.currentExpiresAt) : null;
  const preserveRemaining =
    params.currentStatus === 'ACTIVE' && existing && existing.getTime() > now.getTime();
  const baseMs = preserveRemaining ? existing!.getTime() : now.getTime();
  return new Date(baseMs + days * MS_PER_DAY);
}

export function formatEntitlementSummary(
  entitlement: ICustomerEntitlement | null,
  now: Date = new Date()
) {
  if (!entitlement) {
    return {
      active: false,
      status: 'NONE',
      planCode: '',
      planName: '',
      daysRemaining: 0,
      expiresAt: null as Date | null,
      lastOrderId: '',
      licenseKey: '',
      maxDevices: 1,
      usedDevices: 0,
    };
  }

  const expiresMs = new Date(entitlement.expiresAt).getTime();
  const msLeft = expiresMs - now.getTime();
  const isActive = msLeft > 0 && entitlement.status !== 'EXPIRED';
  const daysRemaining = isActive ? Math.max(1, Math.ceil(msLeft / MS_PER_DAY)) : 0;

  return {
    active: isActive,
    status: isActive ? entitlement.status : 'EXPIRED',
    planCode: entitlement.planCode,
    planName: entitlement.planName,
    daysRemaining,
    expiresAt: entitlement.expiresAt,
    lastOrderId: entitlement.lastOrderId || '',
    licenseKey: entitlement.licenseKey || '',
    maxDevices: entitlement.maxDevices || 1,
    usedDevices: Array.isArray(entitlement.boundDevices) ? entitlement.boundDevices.length : 0,
  };
}

/**
 * Pure device binding helper for unit tests and atomic verification.
 */
export function evaluateDeviceBinding(params: {
  boundDevices?: Array<{ deviceId: string; deviceName?: string; activatedAt: Date; lastSeenAt: Date }>;
  maxDevices: number;
  deviceId: string;
}): {
  allowed: boolean;
  alreadyBound: boolean;
  reason?: string;
} {
  const cleanId = String(params.deviceId || '').trim();
  const list = Array.isArray(params.boundDevices) ? params.boundDevices : [];
  const cap = Math.max(1, Number(params.maxDevices || 1));

  if (!cleanId) {
    return { allowed: false, alreadyBound: false, reason: 'deviceId is required' };
  }

  const existing = list.find((d) => d.deviceId === cleanId);
  if (existing) {
    return { allowed: true, alreadyBound: true };
  }

  if (list.length >= cap) {
    return {
      allowed: false,
      alreadyBound: false,
      reason: `Device limit reached (${list.length}/${cap} machines already activated). Deactivate an old device first.`,
    };
  }

  return { allowed: true, alreadyBound: false };
}

/**
 * Checks or auto-provisions an initial free trial for a SaaS merchant's end-customer.
 */
export async function checkOrProvisionCustomerEntitlement(params: {
  merchant: IMerchant;
  customerUserId: string;
  planCode?: string;
  customerEmail?: string;
  customerName?: string;
  now?: Date;
}) {
  const now = params.now || new Date();
  const cleanUserId = String(params.customerUserId || '').trim();
  if (!cleanUserId) {
    return {
      active: false,
      status: 'INVALID_USER',
      planCode: '',
      planName: '',
      daysRemaining: 0,
      expiresAt: null as Date | null,
      lastOrderId: '',
      licenseKey: '',
      maxDevices: 1,
      usedDevices: 0,
    };
  }

  let entitlement = await CustomerEntitlement.findOne({
    merchantId: params.merchant._id,
    customerUserId: cleanUserId,
  });

  if (!entitlement && params.planCode) {
    const plan: ISaasPlan | null = await SaasPlan.findOne({
      merchantId: params.merchant._id,
      planCode: String(params.planCode).toUpperCase().trim(),
      isActive: true,
    });

    if (plan && plan.trialDays > 0) {
      const trialEnd = new Date(now.getTime() + plan.trialDays * MS_PER_DAY);
      try {
        entitlement = await CustomerEntitlement.findOneAndUpdate(
          { merchantId: params.merchant._id, customerUserId: cleanUserId },
          {
            $setOnInsert: {
              merchantId: params.merchant._id,
              customerUserId: cleanUserId,
              customerEmail: String(params.customerEmail || '').trim(),
              customerName: String(params.customerName || '').trim(),
              planCode: plan.planCode,
              planName: plan.name,
              status: 'TRIAL',
              startedAt: now,
              expiresAt: trialEnd,
              trialGranted: true,
              activatedOrderIds: [],
              licenseKey: generateLicenseKey(),
              maxDevices: plan.maxDevices || 1,
              boundDevices: [],
            },
          },
          { upsert: true, new: true }
        );
      } catch {
        entitlement = await CustomerEntitlement.findOne({
          merchantId: params.merchant._id,
          customerUserId: cleanUserId,
        });
      }
    }
  }

  if (entitlement && entitlement.status !== 'EXPIRED' && new Date(entitlement.expiresAt).getTime() <= now.getTime()) {
    entitlement.status = 'EXPIRED';
    await entitlement.save().catch(() => {});
  }

  return formatEntitlementSummary(entitlement, now);
}

/**
 * Idempotently activates or extends an end-customer's SaaS subscription when a linked SumioPay order settles.
 */
export async function activateCustomerEntitlementFromOrder(order: IOrder): Promise<boolean> {
  const meta = (order.metadata && typeof order.metadata === 'object' ? order.metadata : {}) as Record<string, any>;
  const planCode = typeof meta.saasPlanCode === 'string' ? meta.saasPlanCode.toUpperCase().trim() : '';
  const customerUserId = String(order.customerUserId || '').trim();

  if (!planCode || !customerUserId || order.status !== 'PAID') {
    return false;
  }

  const plan = await SaasPlan.findOne({
    merchantId: order.merchantId,
    planCode,
  });
  if (!plan) {
    return false;
  }

  const now = order.paidAt ? new Date(order.paidAt) : new Date();
  const durationDays = Number(meta.saasDurationDays || plan.durationDays || 30);

  const existing = await CustomerEntitlement.findOne({
    merchantId: order.merchantId,
    customerUserId,
  });

  if (existing && Array.isArray(existing.activatedOrderIds) && existing.activatedOrderIds.includes(order.orderId)) {
    return false;
  }

  const newExpiry = computeEntitlementRenewalExpiry({
    now,
    currentStatus: existing?.status,
    currentExpiresAt: existing?.expiresAt,
    durationDays,
  });

  const licenseKey = existing?.licenseKey || generateLicenseKey();
  const maxDevices = Math.max(1, Number(plan.maxDevices || existing?.maxDevices || 1));

  if (!existing) {
    await CustomerEntitlement.findOneAndUpdate(
      { merchantId: order.merchantId, customerUserId, activatedOrderIds: { $ne: order.orderId } },
      {
        $set: {
          planCode: plan.planCode,
          planName: plan.name,
          status: 'ACTIVE',
          startedAt: now,
          expiresAt: newExpiry,
          lastOrderId: order.orderId,
          lastUtr: order.utrNumber || '',
          licenseKey,
          maxDevices,
          ...(order.customerEmail ? { customerEmail: order.customerEmail } : {}),
        },
        $setOnInsert: { boundDevices: [] },
        $addToSet: { activatedOrderIds: order.orderId },
      },
      { upsert: true, new: true }
    );
    return true;
  }

  const updated = await CustomerEntitlement.findOneAndUpdate(
    { _id: existing._id, activatedOrderIds: { $ne: order.orderId } },
    {
      $set: {
        planCode: plan.planCode,
        planName: plan.name,
        status: 'ACTIVE',
        expiresAt: newExpiry,
        lastOrderId: order.orderId,
        lastUtr: order.utrNumber || '',
        licenseKey,
        maxDevices,
        ...(order.customerEmail ? { customerEmail: order.customerEmail } : {}),
      },
      $addToSet: { activatedOrderIds: order.orderId },
    },
    { new: true }
  );

  return Boolean(updated);
}

/**
 * Verifies a License Key for desktop/web software and binds a machine/device ID up to `maxDevices`.
 */
export async function verifyAndBindLicenseKey(params: {
  merchant: IMerchant;
  licenseKey: string;
  deviceId: string;
  deviceName?: string;
}) {
  const cleanKey = String(params.licenseKey || '').toUpperCase().trim();
  const cleanDevice = String(params.deviceId || '').trim().slice(0, 128);
  const cleanName = String(params.deviceName || '').trim().slice(0, 80);

  if (!cleanKey) {
    return { ok: false, statusCode: 400, code: 'LICENSE_KEY_REQUIRED', message: 'licenseKey is required' };
  }

  const ent = await CustomerEntitlement.findOne({
    merchantId: params.merchant._id,
    licenseKey: cleanKey,
  });

  if (!ent) {
    return { ok: false, statusCode: 404, code: 'INVALID_LICENSE', message: 'Invalid license key.' };
  }

  const now = new Date();
  if (ent.status === 'EXPIRED' || new Date(ent.expiresAt).getTime() <= now.getTime()) {
    if (ent.status !== 'EXPIRED') {
      ent.status = 'EXPIRED';
      await ent.save().catch(() => {});
    }
    return {
      ok: false,
      statusCode: 402,
      code: 'LICENSE_EXPIRED',
      message: 'This software license has expired. Renew to unlock.',
      data: formatEntitlementSummary(ent, now),
    };
  }

  if (cleanDevice) {
    const check = evaluateDeviceBinding({
      boundDevices: ent.boundDevices,
      maxDevices: ent.maxDevices || 1,
      deviceId: cleanDevice,
    });
    if (!check.allowed) {
      return {
        ok: false,
        statusCode: 403,
        code: 'DEVICE_LIMIT_REACHED',
        message: check.reason || 'Maximum device activations reached for this license.',
        data: formatEntitlementSummary(ent, now),
      };
    }

    if (check.alreadyBound) {
      const target = ent.boundDevices.find((d) => d.deviceId === cleanDevice);
      if (target) {
        target.lastSeenAt = now;
        if (cleanName) target.deviceName = cleanName;
      }
    } else {
      ent.boundDevices.push({
        deviceId: cleanDevice,
        deviceName: cleanName || 'Registered Machine',
        activatedAt: now,
        lastSeenAt: now,
      });
    }
    ent.markModified('boundDevices');
    await ent.save();
  }

  return {
    ok: true,
    statusCode: 200,
    data: {
      valid: true,
      ...formatEntitlementSummary(ent, now),
    },
  };
}
