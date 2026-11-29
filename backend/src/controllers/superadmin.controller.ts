import { Request, Response } from 'express';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { SuperAdmin } from '../models/superadmin.model';
import { Merchant } from '../models/merchant.model';
import { Order } from '../models/order.model';
import { Device } from '../models/device.model';
import { Organization } from '../models/organization.model';
import { SecurityEvent } from '../models/securityEvent.model';
import { AuditLog } from '../models/auditLog.model';
import { Subscription } from '../models/subscription.model';
import { SystemSetting } from '../models/systemSetting.model';
import { UnmappedPayment } from '../models/unmappedPayment.model';
import { WebhookLog } from '../models/webhookLog.model';
import { config } from '../config';
import { allocateUniquePaise, buildUpiIntentUrl } from '../utils/paiseAllocator';
import { dispatchMerchantWebhook } from '../utils/hmacSigner';
import { sanitizeSafeUrl } from '../utils/checkoutBranding';
import { escapeRegex, getClientIp } from '../utils/securityGuards';
import {
  generateTotpSecret,
  verifyTotpToken,
  buildOtpAuthUri,
  generateBackupCodes,
  consumeBackupCode,
} from '../utils/totp';
import {
  PLATFORM_SUBSCRIPTION_METADATA_TYPE,
  getSubscriptionPlanCatalog,
  resolvePlatformCollectorMerchant,
  computeTrialPeriodEnd,
  computeExtendedPeriodEnd,
  activatePlatformSubscriptionFromOrder,
} from '../services/subscriptionActivation.service';
import { finalizePaidOrderSideEffects } from '../services/paymentSettlement.service';

// SuperAdmin Login
export const superadminLogin = async (req: Request, res: Response): Promise<void> => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      res.status(400).json({ success: false, message: 'Email and password are required' });
      return;
    }

    const admin = await SuperAdmin.findOne({ email: String(email).toLowerCase().trim() });
    if (!admin) {
      res.status(401).json({ success: false, message: 'Invalid superadmin credentials' });
      return;
    }

    if (!admin.isActive) {
      res.status(403).json({ success: false, message: 'Superadmin account is deactivated.' });
      return;
    }

    const isMatch = await admin.comparePassword(password);
    if (!isMatch) {
      res.status(401).json({ success: false, message: 'Invalid superadmin credentials' });
      return;
    }

    if (admin.twoFactorEnabled && admin.twoFactorSecret) {
      const code = String(req.body?.totpCode || '').trim();
      if (!code) {
        res.status(200).json({
          success: false,
          code: 'TWO_FACTOR_REQUIRED',
          twoFactorRequired: true,
          message: 'Enter your 6-digit SuperAdmin Authenticator 2FA code or a backup code.',
        });
        return;
      }
      const totpOk = verifyTotpToken(admin.twoFactorSecret, code);
      if (!totpOk) {
        const backupRes = consumeBackupCode(admin.twoFactorBackupHashes, code);
        if (!backupRes.matched) {
          res.status(401).json({ success: false, message: 'Invalid 2FA authenticator or backup code.' });
          return;
        }
        admin.twoFactorBackupHashes = backupRes.remainingHashes;
        await admin.save();
      }
    }

    const token = jwt.sign(
      { id: admin._id, email: admin.email, role: 'SUPERADMIN', tokenType: 'ACCESS' },
      config.jwt.accessSecret,
      {
        expiresIn: '24h',
        issuer: config.jwt.issuer,
        audience: config.jwt.audience,
      }
    );

    AuditLog.create({
      actorType: 'SUPERADMIN',
      actorEmail: admin.email,
      action: 'SUPERADMIN_LOGIN',
      resourceType: 'AUTH',
      resourceId: admin._id.toString(),
      ipAddress: getClientIp(req.headers as Record<string, any>, req.ip),
      userAgent: req.get('user-agent'),
    }).catch(() => {});

    res.status(200).json({
      success: true,
      token,
      admin: {
        id: admin._id,
        email: admin.email,
        name: admin.name,
        twoFactorEnabled: Boolean(admin.twoFactorEnabled),
      },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
};

export const getSuperAdminTwoFactorStatus = async (req: Request, res: Response): Promise<void> => {
  try {
    const reqAdmin = (req as any).superAdmin || (req as any).superadmin;
    const adminId = reqAdmin?._id?.toString() || reqAdmin?.id;
    const admin = await SuperAdmin.findById(adminId).select('email twoFactorEnabled twoFactorBackupHashes');
    if (!admin) {
      res.status(404).json({ success: false, message: 'SuperAdmin not found' });
      return;
    }
    res.status(200).json({
      success: true,
      data: {
        twoFactorEnabled: Boolean(admin.twoFactorEnabled),
        backupCodesRemaining: Array.isArray(admin.twoFactorBackupHashes) ? admin.twoFactorBackupHashes.length : 0,
      },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
};

export const setupSuperAdminTwoFactor = async (req: Request, res: Response): Promise<void> => {
  try {
    const reqAdmin = (req as any).superAdmin || (req as any).superadmin;
    const adminId = reqAdmin?._id?.toString() || reqAdmin?.id;
    const admin = await SuperAdmin.findById(adminId);
    if (!admin) {
      res.status(404).json({ success: false, message: 'SuperAdmin not found' });
      return;
    }
    const secret = generateTotpSecret();
    const setupToken = jwt.sign(
      { id: admin._id.toString(), secret, purpose: 'SUPERADMIN_2FA_SETUP' },
      config.jwt.accessSecret,
      { expiresIn: '10m', issuer: config.jwt.issuer, audience: config.jwt.audience }
    );
    res.status(200).json({
      success: true,
      data: {
        secret,
        otpauthUri: buildOtpAuthUri({ secret, email: admin.email, issuer: 'SumioPay Admin' }),
        setupToken,
      },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
};

export const enableSuperAdminTwoFactor = async (req: Request, res: Response): Promise<void> => {
  try {
    const reqAdmin = (req as any).superAdmin || (req as any).superadmin;
    const adminId = reqAdmin?._id?.toString() || reqAdmin?.id;
    const { setupToken, code } = req.body;
    const decoded: any = jwt.verify(String(setupToken || ''), config.jwt.accessSecret, {
      issuer: config.jwt.issuer,
      audience: config.jwt.audience,
    });
    if (decoded?.purpose !== 'SUPERADMIN_2FA_SETUP' || decoded?.id !== adminId) {
      res.status(400).json({ success: false, message: 'Invalid or expired 2FA setup token' });
      return;
    }
    if (!verifyTotpToken(decoded.secret, String(code || ''))) {
      res.status(400).json({ success: false, message: 'Invalid 6-digit code. Check your phone clock & retry.' });
      return;
    }
    const { plainCodes, hashedCodes } = generateBackupCodes(8);
    await SuperAdmin.findByIdAndUpdate(adminId, {
      $set: {
        twoFactorEnabled: true,
        twoFactorSecret: decoded.secret,
        twoFactorBackupHashes: hashedCodes,
      },
    });
    res.status(200).json({
      success: true,
      message: 'SuperAdmin 2FA enabled!',
      data: { backupCodes: plainCodes },
    });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message || '2FA setup failed' });
  }
};

export const disableSuperAdminTwoFactor = async (req: Request, res: Response): Promise<void> => {
  try {
    const reqAdmin = (req as any).superAdmin || (req as any).superadmin;
    const adminId = reqAdmin?._id?.toString() || reqAdmin?.id;
    const { password, code } = req.body;
    const admin = await SuperAdmin.findById(adminId);
    if (!admin) {
      res.status(404).json({ success: false, message: 'SuperAdmin not found' });
      return;
    }
    if (!(await admin.comparePassword(String(password || '')))) {
      res.status(401).json({ success: false, message: 'Incorrect SuperAdmin password' });
      return;
    }
    if (admin.twoFactorEnabled && admin.twoFactorSecret) {
      const ok =
        verifyTotpToken(admin.twoFactorSecret, String(code || '')) ||
        consumeBackupCode(admin.twoFactorBackupHashes, String(code || '')).matched;
      if (!ok) {
        res.status(400).json({ success: false, message: 'Valid 2FA or backup code is required to disable 2FA' });
        return;
      }
    }
    admin.twoFactorEnabled = false;
    admin.twoFactorSecret = '';
    admin.twoFactorBackupHashes = [];
    await admin.save();
    res.status(200).json({ success: true, message: 'SuperAdmin 2FA disabled.' });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// Global Platform GMV and Health Metrics
export const getGlobalMetrics = async (_req: Request, res: Response): Promise<void> => {
  try {
    const threeMinutesAgo = new Date(Date.now() - 3 * 60 * 1000);

    const [
      totalMerchants,
      activeMerchants,
      totalOrders,
      paidOrdersCount,
      totalGmvAggregate,
      totalDevices,
      onlineDevicesCount,
      todayGmvAggregate,
      openRiskAlertsCount,
      pendingKycCount,
    ] = await Promise.all([
      Merchant.countDocuments(),
      Merchant.countDocuments({ isActive: true }),
      Order.countDocuments(),
      Order.countDocuments({ status: 'PAID' }),
      Order.aggregate([
        { $match: { status: 'PAID' } },
        { $group: { _id: null, total: { $sum: '$exactAmount' } } },
      ]),
      Device.countDocuments(),
      Device.countDocuments({ lastPingAt: { $gt: threeMinutesAgo } }),
      Order.aggregate([
        {
          $match: {
            status: 'PAID',
            paidAt: { $gte: new Date(new Date().setHours(0, 0, 0, 0)) },
          },
        },
        { $group: { _id: null, total: { $sum: '$exactAmount' } } },
      ]),
      SecurityEvent.countDocuments({ isResolved: false }),
      Organization.countDocuments({ kycStatus: { $in: ['SUBMITTED', 'UNDER_REVIEW'] } }),
    ]);

    const totalGMV = totalGmvAggregate[0]?.total || 0;
    const todayGMV = todayGmvAggregate[0]?.total || 0;
    const conversionRate = totalOrders > 0 ? ((paidOrdersCount / totalOrders) * 100).toFixed(1) : '0';

    res.status(200).json({
      success: true,
      data: {
        totalMerchants,
        activeMerchants,
        totalOrders,
        paidOrdersCount,
        totalGMV: Math.round(totalGMV * 100) / 100,
        todayGMV: Math.round(todayGMV * 100) / 100,
        conversionRate: `${conversionRate}%`,
        totalDevices,
        onlineDevicesCount,
        offlineDevicesCount: totalDevices - onlineDevicesCount,
        openRiskAlertsCount,
        pendingKycCount,
      },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// List all merchant accounts
export const listAllMerchants = async (req: Request, res: Response): Promise<void> => {
  try {
    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 20;
    const search = req.query.search as string;
    const status = req.query.status as string;

    const filter: any = {};
    if (status === 'ACTIVE') filter.isActive = true;
    if (status === 'SUSPENDED') filter.isActive = false;

    if (search) {
      const safeSearch = escapeRegex(String(search).trim().slice(0, 80));
      if (safeSearch) {
        filter.$or = [
          { businessName: { $regex: safeSearch, $options: 'i' } },
          { email: { $regex: safeSearch, $options: 'i' } },
          { upiId: { $regex: safeSearch, $options: 'i' } },
        ];
      }
    }

    const [merchants, total] = await Promise.all([
      Merchant.find(filter)
        .select('-passwordHash -apiSecret')
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit),
      Merchant.countDocuments(filter),
    ]);

    const merchantIds = merchants.map((m: any) => m._id);
    const [devicesCountByMerchant, paidCountByMerchant] = await Promise.all([
      Device.aggregate([
        { $match: { merchantId: { $in: merchantIds } } },
        { $group: { _id: '$merchantId', count: { $sum: 1 } } },
      ]),
      Order.aggregate([
        { $match: { merchantId: { $in: merchantIds }, status: 'PAID' } },
        { $group: { _id: '$merchantId', gmv: { $sum: '$exactAmount' }, count: { $sum: 1 } } },
      ]),
    ]);

    const deviceMap = new Map(devicesCountByMerchant.map((d: any) => [d._id.toString(), d.count]));
    const orderMap = new Map(paidCountByMerchant.map((o: any) => [o._id.toString(), { gmv: o.gmv, count: o.count }]));

    const enrichedMerchants = merchants.map((m: any) => {
      const devCount = deviceMap.get(m._id.toString()) || 0;
      const orderData = orderMap.get(m._id.toString()) || { gmv: 0, count: 0 };
      const plain = m.toObject();
      const maskedBanks = Array.isArray(plain.bankAccounts)
        ? plain.bankAccounts.map((b: any) => ({
            id: b.id,
            accountHolderName: b.accountHolderName,
            bankName: b.bankName,
            branchName: b.branchName || '',
            maskedAccountNumber: b.accountNumberLast4 ? `••••••${b.accountNumberLast4}` : '••••',
            accountNumberLast4: b.accountNumberLast4,
            ifscCode: b.ifscCode,
            accountType: b.accountType || 'CURRENT',
            upiBridgeVpa: b.upiBridgeVpa || '',
            isPrimary: Boolean(b.isPrimary),
          }))
        : [];
      return {
        ...plain,
        bankAccounts: maskedBanks,
        deviceCount: devCount,
        totalGmv: Math.round(orderData.gmv * 100) / 100,
        paidOrders: orderData.count,
      };
    });

    res.status(200).json({
      success: true,
      data: {
        merchants: enrichedMerchants,
        pagination: {
          page,
          limit,
          total,
          pages: Math.ceil(total / limit),
        },
      },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// Toggle Merchant Status (ACTIVE <-> SUSPENDED)
export const toggleMerchantStatus = async (req: Request, res: Response): Promise<void> => {
  try {
    const merchantId = String(req.params.merchantId || '');
    if (!mongoose.Types.ObjectId.isValid(merchantId)) {
      res.status(400).json({ success: false, message: 'Invalid merchant ID' });
      return;
    }

    const target = await Merchant.findById(merchantId).select('isActive');
    if (!target) {
      res.status(404).json({ success: false, message: 'Merchant not found' });
      return;
    }

    const nextActive =
      req.body && typeof req.body.isActive === 'boolean' ? req.body.isActive : !target.isActive;

    const merchant = await Merchant.findByIdAndUpdate(
      merchantId,
      { isActive: nextActive },
      { new: true }
    ).select('-passwordHash -apiSecret -webhookSecret');

    if (!merchant) {
      res.status(404).json({ success: false, message: 'Merchant not found' });
      return;
    }

    res.status(200).json({
      success: true,
      message: `Merchant status updated to ${merchant.isActive ? 'ACTIVE' : 'SUSPENDED'}`,
      data: merchant,
      merchant,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// Global Orders Ledger
export const listAllOrders = async (req: Request, res: Response): Promise<void> => {
  try {
    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 25;
    const status = req.query.status as string;
    const appName = req.query.appName as string;
    const search = req.query.search as string;

    const filter: any = {};
    if (status) filter.status = status;
    if (appName) filter.appName = appName;
    if (search) {
      const safeSearch = escapeRegex(String(search).trim().slice(0, 80));
      if (safeSearch) {
        filter.$or = [
          { orderId: { $regex: safeSearch, $options: 'i' } },
          { utrNumber: { $regex: safeSearch, $options: 'i' } },
          { customerUserId: { $regex: safeSearch, $options: 'i' } },
        ];
      }
    }

    const [orders, total] = await Promise.all([
      Order.find(filter)
        .populate('merchantId', 'businessName email upiId')
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit),
      Order.countDocuments(filter),
    ]);

    res.status(200).json({
      success: true,
      data: {
        orders,
        pagination: {
          page,
          limit,
          total,
          pages: Math.ceil(total / limit),
        },
      },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// Global Devices Health Monitor
export const listAllDevices = async (_req: Request, res: Response): Promise<void> => {
  try {
    const threeMinutesAgo = new Date(Date.now() - 3 * 60 * 1000);

    const devices = await Device.find()
      .populate('merchantId', 'businessName email upiId')
      .sort({ lastPingAt: -1 });

    const formatted = devices.map((d: any) => {
      const isOnline = d.lastPingAt && d.lastPingAt > threeMinutesAgo;
      return {
        _id: d._id,
        id: d._id,
        merchant: d.merchantId,
        deviceName: d.deviceName,
        deviceModel: d.deviceModel,
        androidVersion: d.androidVersion,
        batteryPercent: d.batteryPercent,
        isCharging: d.isCharging,
        status: isOnline ? 'ONLINE' : 'OFFLINE',
        lastPingAt: d.lastPingAt,
        createdAt: d.createdAt,
      };
    });

    res.status(200).json({
      success: true,
      data: formatted,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// KYC Workflow Management
export const listKycWorkflows = async (_req: Request, res: Response): Promise<void> => {
  try {
    const organizations = await Organization.find().sort({ updatedAt: -1 }).limit(50);
    res.status(200).json({
      success: true,
      data: organizations,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
};

export const updateKycStatus = async (req: Request, res: Response): Promise<void> => {
  try {
    const { orgId } = req.params;
    const { kycStatus, kycRejectionReason } = req.body;

    const allowedStatuses = ['NOT_SUBMITTED', 'SUBMITTED', 'UNDER_REVIEW', 'VERIFIED', 'REJECTED'];
    if (!allowedStatuses.includes(kycStatus)) {
      res.status(400).json({ success: false, message: 'Invalid KYC status value' });
      return;
    }

    const org = await Organization.findById(orgId);
    if (!org) {
      res.status(404).json({ success: false, message: 'Organization not found' });
      return;
    }

    org.kycStatus = kycStatus;
    if (kycStatus === 'VERIFIED') {
      org.kycRejectionReason = '';
    } else if (kycRejectionReason !== undefined) {
      org.kycRejectionReason = String(kycRejectionReason).trim();
    }
    await org.save();

    await AuditLog.create({
      actorType: 'SUPERADMIN',
      actorEmail: (req as any).superAdmin?.email || 'superadmin@sumiotech.in',
      action: 'KYC_STATUS_UPDATED',
      resourceType: 'ORGANIZATION',
      resourceId: orgId,
      newState: { kycStatus, kycRejectionReason: org.kycRejectionReason },
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    });

    res.status(200).json({
      success: true,
      message: `KYC status updated to ${kycStatus}`,
      data: org,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// Risk Management & Security Alerts
export const listSecurityAlerts = async (_req: Request, res: Response): Promise<void> => {
  try {
    const alerts = await SecurityEvent.find()
      .populate('merchantId', 'businessName email')
      .sort({ createdAt: -1 })
      .limit(50);

    res.status(200).json({
      success: true,
      data: alerts,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
};

export const resolveSecurityAlert = async (req: Request, res: Response): Promise<void> => {
  try {
    const { alertId } = req.params;
    const alert = await SecurityEvent.findByIdAndUpdate(
      alertId,
      {
        isResolved: true,
        resolvedAt: new Date(),
        resolvedBy: (req as any).superAdmin?.email || 'SUPERADMIN',
      },
      { new: true }
    );

    res.status(200).json({
      success: true,
      message: 'Security alert marked resolved',
      data: alert,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// Audit Logs
export const listAuditLogs = async (_req: Request, res: Response): Promise<void> => {
  try {
    const logs = await AuditLog.find().sort({ createdAt: -1 }).limit(100);
    res.status(200).json({
      success: true,
      data: logs,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// Provider & System Health
export const getSystemHealth = async (_req: Request, res: Response): Promise<void> => {
  try {
    const dbState = mongoose.connection.readyState;
    const mongoConnected = dbState === 1;
    let dbLatencyMs: number | null = null;
    if (mongoConnected && mongoose.connection.db) {
      const start = Date.now();
      await mongoose.connection.db.admin().ping();
      dbLatencyMs = Date.now() - start;
    }

    const [activeMerchants, onlineDevicesCount] = await Promise.all([
      Merchant.countDocuments({ isActive: true }),
      Device.countDocuments({ lastPingAt: { $gte: new Date(Date.now() - 2 * 60 * 1000) } }),
    ]);

    res.status(200).json({
      success: true,
      data: {
        version: 'v2.6 Enterprise',
        uptime: process.uptime(),
        memoryUsage: process.memoryUsage(),
        mongoConnected,
        mongoState: dbState,
        dbLatencyMs,
        activeMerchants,
        onlineDevicesCount,
        providers: [
          {
            name: 'MongoDB Primary Ledger',
            status: mongoConnected ? 'HEALTHY' : 'DEGRADED',
            latencyMs: dbLatencyMs ?? 0,
          },
          {
            name: 'UPI Intent & Paise Allocator',
            status: 'HEALTHY',
            latencyMs: dbLatencyMs ?? 0,
          },
          {
            name: 'Android Listener Ingestion Engine',
            status: onlineDevicesCount > 0 ? 'HEALTHY' : 'IDLE',
            latencyMs: dbLatencyMs ?? 0,
          },
        ],
        timestamp: new Date().toISOString(),
      },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// Platform Subscription & Pricing Tier Management (SuperAdmin Control)
export const listAllSubscriptions = async (_req: Request, res: Response): Promise<void> => {
  try {
    const [merchants, settings] = await Promise.all([
      Merchant.find().select('businessName name email upiId planTier createdAt').sort({ createdAt: -1 }),
      SystemSetting.findOne(),
    ]);
    const catalog = getSubscriptionPlanCatalog(settings);
    const merchantIds = merchants.map((m) => m._id);

    const subscriptions = await Subscription.find({ merchantId: { $in: merchantIds } });
    const subMap = new Map(subscriptions.map((s) => [s.merchantId.toString(), s]));

    const result = merchants.map((m) => {
      const sub = subMap.get(m._id.toString());
      const planTier = sub?.planTier || m.planTier || 'TRIAL';
      const status = sub?.status || 'TRIAL';
      const periodEnd =
        sub?.currentPeriodEnd ||
        computeTrialPeriodEnd(catalog.trialDays, m.createdAt ? new Date(m.createdAt) : new Date());
      const daysRemaining = Math.max(
        0,
        Math.ceil((new Date(periodEnd).getTime() - Date.now()) / (24 * 60 * 60 * 1000))
      );
      const totalCollectedPaise = (sub?.invoiceHistory || []).reduce(
        (sum, inv) => sum + (inv.amountInPaise || 0),
        0
      );

      return {
        merchantId: m._id,
        businessName: m.businessName,
        email: m.email,
        upiId: m.upiId,
        planTier,
        status,
        currentPeriodEnd: periodEnd,
        daysRemaining,
        monthlyPriceInPaise: sub?.monthlyPriceInPaise ?? 0,
        totalCollectedPaise,
        invoicesCount: sub?.invoiceHistory?.length || 0,
        invoiceHistory: sub?.invoiceHistory || [],
        lastInvoiceUtr:
          sub?.invoiceHistory && sub.invoiceHistory.length > 0
            ? sub.invoiceHistory[sub.invoiceHistory.length - 1].utrNumber || ''
            : '',
        createdAt: m.createdAt,
      };
    });

    res.status(200).json({
      success: true,
      data: result,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
};

export const updateMerchantSubscriptionTier = async (req: Request, res: Response): Promise<void> => {
  try {
    const { merchantId } = req.params;
    const { planTier, status, customPriceInPaise, durationDays } = req.body;

    const merchant = await Merchant.findById(merchantId);
    if (!merchant) {
      res.status(404).json({ success: false, message: 'Merchant not found' });
      return;
    }

    const settings = await SystemSetting.findOne();
    const catalog = getSubscriptionPlanCatalog(settings);

    const previousTier = merchant.planTier;
    merchant.planTier = planTier;
    await merchant.save();

    let sub = await Subscription.findOne({ merchantId });
    if (!sub) {
      sub = new Subscription({ merchantId });
    }

    const tierPriceMap: Record<string, number> = {
      TRIAL: 0,
      MONTHLY: catalog.monthlyPrice * 100,
      HALF_YEARLY: Math.round((catalog.halfYearlyPrice * 100) / 6),
      CUSTOM: catalog.customPrice * 100,
      STARTER: catalog.monthlyPrice * 100,
      GROWTH: catalog.halfYearlyPrice * 100,
      BUSINESS: 499900,
      ENTERPRISE: 2999900,
    };

    const tierDurationMap: Record<string, number> = {
      TRIAL: catalog.trialDays || 3,
      MONTHLY: catalog.monthlyDurationDays || 30,
      HALF_YEARLY: catalog.halfYearlyDurationDays || 180,
      CUSTOM: 365,
      STARTER: 30,
      GROWTH: 180,
      BUSINESS: 30,
      ENTERPRISE: 365,
    };

    const parsedDuration =
      durationDays !== undefined && Number(durationDays) > 0
        ? Number(durationDays)
        : tierDurationMap[planTier] || 30;

    sub.planTier = planTier;
    if (status) sub.status = status;
    sub.monthlyPriceInPaise =
      customPriceInPaise !== undefined && customPriceInPaise !== null && !isNaN(Number(customPriceInPaise))
        ? Math.max(0, Number(customPriceInPaise))
        : (tierPriceMap[planTier] ?? 0);
    sub.currentPeriodStart = new Date();
    sub.currentPeriodEnd = new Date(Date.now() + parsedDuration * 24 * 60 * 60 * 1000);
    await sub.save();

    await AuditLog.create({
      actorType: 'SUPERADMIN',
      actorEmail: (req as any).superAdmin?.email || 'admin@sumiotech.in',
      action: 'MERCHANT_SUBSCRIPTION_OVERRIDDEN',
      resourceType: 'MERCHANT',
      resourceId: merchantId,
      previousState: { planTier: previousTier },
      newState: {
        planTier,
        monthlyPriceInPaise: sub.monthlyPriceInPaise,
        status: sub.status,
        durationDays: parsedDuration,
      },
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    });

    const safeMerchant = merchant.toObject() as any;
    delete safeMerchant.passwordHash;
    delete safeMerchant.apiSecret;
    delete safeMerchant.webhookSecret;

    res.status(200).json({
      success: true,
      message: `Merchant ${merchant.businessName} updated to ${planTier} (${parsedDuration} days)`,
      data: {
        merchant: safeMerchant,
        subscription: sub,
      },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
};

export const getSubscriptionMetrics = async (_req: Request, res: Response): Promise<void> => {
  try {
    const [merchants, subscriptions, settings] = await Promise.all([
      Merchant.find().select('planTier'),
      Subscription.find(),
      SystemSetting.findOne(),
    ]);

    const subMap = new Map(subscriptions.map((s) => [s.merchantId.toString(), s]));
    const collector = await resolvePlatformCollectorMerchant(settings);

    const counts: Record<string, number> = {
      TRIAL: 0,
      MONTHLY: 0,
      HALF_YEARLY: 0,
      CUSTOM: 0,
      STARTER: 0,
      GROWTH: 0,
      BUSINESS: 0,
      ENTERPRISE: 0,
    };

    let activeSubscriptions = 0;
    let trialSubscriptions = 0;
    let mrrPaise = 0;
    let totalCollectedPaise = 0;

    merchants.forEach((m) => {
      const sub = subMap.get(m._id.toString());
      const tier = sub?.planTier || m.planTier || 'TRIAL';
      counts[tier] = (counts[tier] || 0) + 1;

      const status = sub?.status || 'TRIAL';
      if (status === 'ACTIVE') {
        activeSubscriptions++;
        mrrPaise += sub?.monthlyPriceInPaise || 0;
      } else if (status === 'TRIAL') {
        trialSubscriptions++;
      }

      if (sub?.invoiceHistory?.length) {
        totalCollectedPaise += sub.invoiceHistory.reduce((acc, inv) => acc + (inv.amountInPaise || 0), 0);
      }
    });

    const estimatedMRR = Math.round(mrrPaise / 100);

    res.status(200).json({
      success: true,
      data: {
        totalSubscribers: merchants.length,
        activeSubscriptions,
        trialSubscriptions,
        tierCounts: counts,
        estimatedMRR,
        estimatedARR: estimatedMRR * 12,
        totalCollectedRevenueInr: Math.round(totalCollectedPaise / 100),
        currency: 'INR',
        subscriptionPlans: getSubscriptionPlanCatalog(settings),
        collectorStatus: {
          enabled: collector.enabled,
          configured: collector.configured,
          reason: collector.reason || null,
          merchantId: collector.merchantId || null,
          businessName: collector.businessName || null,
          email: collector.email || null,
          upiId: collector.upiId || null,
          upiName: collector.upiName || null,
          onlineDevicesCount: collector.onlineDevicesCount,
          totalDevicesCount: collector.totalDevicesCount,
        },
      },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// Global Platform Settings & Feature Flags (SuperAdmin Control)
export const getPlatformSettings = async (_req: Request, res: Response): Promise<void> => {
  try {
    let settings = await SystemSetting.findOne();
    if (!settings) {
      settings = await SystemSetting.create({});
    }
    const [collector, availableMerchants] = await Promise.all([
      resolvePlatformCollectorMerchant(settings),
      Merchant.find({ isActive: true })
        .select('businessName name email upiId upiName createdAt')
        .sort({ createdAt: -1 }),
    ]);

    res.status(200).json({
      success: true,
      data: {
        ...settings.toObject(),
        subscriptionPlans: getSubscriptionPlanCatalog(settings),
        platformBilling: {
          collectorMerchantEmail: settings.platformBilling?.collectorMerchantEmail || '',
          collectorApiKey: settings.platformBilling?.collectorApiKey || '',
          isEnabled: settings.platformBilling?.isEnabled !== false,
        },
        collectorStatus: {
          enabled: collector.enabled,
          configured: collector.configured,
          reason: collector.reason || null,
          merchantId: collector.merchantId || null,
          businessName: collector.businessName || null,
          email: collector.email || null,
          upiId: collector.upiId || null,
          upiName: collector.upiName || null,
          onlineDevicesCount: collector.onlineDevicesCount,
          totalDevicesCount: collector.totalDevicesCount,
        },
        availableMerchants,
      },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
};

export const updatePlatformSettings = async (req: Request, res: Response): Promise<void> => {
  try {
    const adminEmail = (req as any).superAdmin?.email || 'admin@sumiotech.in';
    let settings = await SystemSetting.findOne();
    if (!settings) {
      settings = new SystemSetting({});
    }

    const previousState = settings.toObject();

    // Update allowable fields
    const {
      announcementText,
      announcementLink,
      isAnnouncementActive,
      maintenanceMode,
      maintenanceMessage,
      allowNewMerchantRegistrations,
      totalPlatformGMVFormatted,
      totalBusinessesCount,
      slaGuaranteePercent,
      enterpriseContactEmail,
      supportPhone,
      featureFlags,
      pricingTiers,
      subscriptionPlans,
      platformBilling,
    } = req.body;

    if (announcementText !== undefined) settings.announcementText = String(announcementText || '');
    if (announcementLink !== undefined) {
      settings.announcementLink = sanitizeSafeUrl(announcementLink) || '/login?register=true';
    }
    if (isAnnouncementActive !== undefined) settings.isAnnouncementActive = isAnnouncementActive;
    if (maintenanceMode !== undefined) settings.maintenanceMode = maintenanceMode;
    if (maintenanceMessage !== undefined) settings.maintenanceMessage = maintenanceMessage;
    if (allowNewMerchantRegistrations !== undefined) settings.allowNewMerchantRegistrations = allowNewMerchantRegistrations;
    if (totalPlatformGMVFormatted !== undefined) settings.totalPlatformGMVFormatted = String(totalPlatformGMVFormatted);
    if (totalBusinessesCount !== undefined && !isNaN(Number(totalBusinessesCount))) {
      settings.totalBusinessesCount = Number(totalBusinessesCount);
    }
    if (slaGuaranteePercent !== undefined && !isNaN(Number(slaGuaranteePercent))) {
      settings.slaGuaranteePercent = Number(slaGuaranteePercent);
    }
    if (enterpriseContactEmail !== undefined) settings.enterpriseContactEmail = String(enterpriseContactEmail);
    if (supportPhone !== undefined) settings.supportPhone = String(supportPhone);
    if (featureFlags && typeof featureFlags === 'object') {
      settings.featureFlags = { ...(previousState.featureFlags || {}), ...featureFlags };
    }
    if (pricingTiers && typeof pricingTiers === 'object') {
      const prevTiers = previousState.pricingTiers || {};
      settings.pricingTiers = {
        STARTER: { ...(prevTiers.STARTER || {}), ...(pricingTiers.STARTER || {}) },
        GROWTH: { ...(prevTiers.GROWTH || {}), ...(pricingTiers.GROWTH || {}) },
        BUSINESS: { ...(prevTiers.BUSINESS || {}), ...(pricingTiers.BUSINESS || {}) },
        ENTERPRISE: { ...(prevTiers.ENTERPRISE || {}), ...(pricingTiers.ENTERPRISE || {}) },
      };
    }
    if (subscriptionPlans && typeof subscriptionPlans === 'object') {
      const currentCatalog = getSubscriptionPlanCatalog(previousState);
      settings.subscriptionPlans = {
        ...currentCatalog,
        ...subscriptionPlans,
        trialDays: Math.max(0, Number(subscriptionPlans.trialDays ?? currentCatalog.trialDays) || 0),
        monthlyPrice: Math.max(1, Number(subscriptionPlans.monthlyPrice ?? currentCatalog.monthlyPrice) || 399),
        monthlyDurationDays: Math.max(1, Number(subscriptionPlans.monthlyDurationDays ?? currentCatalog.monthlyDurationDays) || 30),
        monthlyDeviceLimit: Math.max(1, Number(subscriptionPlans.monthlyDeviceLimit ?? currentCatalog.monthlyDeviceLimit) || 2),
        halfYearlyPrice: Math.max(1, Number(subscriptionPlans.halfYearlyPrice ?? currentCatalog.halfYearlyPrice) || 1999),
        halfYearlyDurationDays: Math.max(1, Number(subscriptionPlans.halfYearlyDurationDays ?? currentCatalog.halfYearlyDurationDays) || 180),
        halfYearlyDeviceLimit: Math.max(1, Number(subscriptionPlans.halfYearlyDeviceLimit ?? currentCatalog.halfYearlyDeviceLimit) || 5),
        customPrice: Math.max(0, Number(subscriptionPlans.customPrice ?? currentCatalog.customPrice) || 0),
      };
    }
    if (platformBilling && typeof platformBilling === 'object') {
      settings.platformBilling = {
        collectorMerchantEmail:
          platformBilling.collectorMerchantEmail !== undefined
            ? String(platformBilling.collectorMerchantEmail).toLowerCase().trim()
            : (previousState.platformBilling?.collectorMerchantEmail || ''),
        collectorApiKey:
          platformBilling.collectorApiKey !== undefined
            ? String(platformBilling.collectorApiKey).trim()
            : (previousState.platformBilling?.collectorApiKey || ''),
        isEnabled:
          platformBilling.isEnabled !== undefined
            ? Boolean(platformBilling.isEnabled)
            : previousState.platformBilling?.isEnabled !== false,
      };
    }

    settings.updatedBy = adminEmail;
    await settings.save();

    const [collector, availableMerchants] = await Promise.all([
      resolvePlatformCollectorMerchant(settings),
      Merchant.find({ isActive: true })
        .select('businessName name email upiId upiName createdAt')
        .sort({ createdAt: -1 }),
    ]);

    // Log privileged audit event (non-blocking if logging fails)
    await AuditLog.create({
      actorType: 'SUPERADMIN',
      actorEmail: adminEmail,
      action: 'PLATFORM_SETTINGS_UPDATED',
      resourceType: 'PLATFORM',
      resourceId: settings._id.toString(),
      previousState,
      newState: settings.toObject(),
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    }).catch((auditErr: any) => {
      console.error('[SuperAdmin AuditLog Warning]', auditErr?.message);
    });

    res.status(200).json({
      success: true,
      message: 'Global platform settings updated successfully',
      data: {
        ...settings.toObject(),
        subscriptionPlans: getSubscriptionPlanCatalog(settings),
        platformBilling: {
          collectorMerchantEmail: settings.platformBilling?.collectorMerchantEmail || '',
          collectorApiKey: settings.platformBilling?.collectorApiKey || '',
          isEnabled: settings.platformBilling?.isEnabled !== false,
        },
        collectorStatus: {
          enabled: collector.enabled,
          configured: collector.configured,
          reason: collector.reason || null,
          merchantId: collector.merchantId || null,
          businessName: collector.businessName || null,
          email: collector.email || null,
          upiId: collector.upiId || null,
          upiName: collector.upiName || null,
          onlineDevicesCount: collector.onlineDevicesCount,
          totalDevicesCount: collector.totalDevicesCount,
        },
        availableMerchants,
      },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// Global Unmapped / Delayed Payments Monitor
export const listUnmappedPayments = async (_req: Request, res: Response): Promise<void> => {
  try {
    const unmapped = await UnmappedPayment.find()
      .populate('merchantId', 'businessName email upiId')
      .sort({ createdAt: -1 })
      .limit(100);

    res.status(200).json({
      success: true,
      data: unmapped,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// Global Webhook Delivery Logs Monitor
export const listWebhookLogs = async (_req: Request, res: Response): Promise<void> => {
  try {
    const logs = await WebhookLog.find()
      .populate('merchantId', 'businessName email')
      .sort({ createdAt: -1 })
      .limit(100);

    res.status(200).json({
      success: true,
      data: logs,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// Create Subscription Bill (Paid Invoice + Plan Activation OR Pending SumioPay UPI Payment Link)
export const createSubscriptionBill = async (req: Request, res: Response): Promise<void> => {
  try {
    const { merchantId } = req.params;
    const {
      mode = 'MARK_PAID',
      planTier = 'MONTHLY',
      amountInr,
      durationDays = 30,
      utrNumber = '',
    } = req.body;

    const merchant = await Merchant.findById(merchantId);
    if (!merchant) {
      res.status(404).json({ success: false, message: 'Merchant not found' });
      return;
    }

    const parsedAmount = Number(amountInr);
    const parsedDays = Math.max(1, Number(durationDays) || 30);
    if (isNaN(parsedAmount) || parsedAmount < 0) {
      res.status(400).json({ success: false, message: 'Valid non-negative amountInr is required' });
      return;
    }

    const adminEmail = (req as any).superAdmin?.email || 'admin@sumiotech.in';

    if (mode === 'GENERATE_UPI_BILL') {
      if (parsedAmount <= 0) {
        res.status(400).json({ success: false, message: 'UPI payment bill requires amountInr > 0' });
        return;
      }

      const settings = await SystemSetting.findOne();
      const collector = await resolvePlatformCollectorMerchant(settings);
      if (!collector.configured || !collector.merchant || !collector.upiId) {
        res.status(503).json({
          success: false,
          message:
            collector.reason ||
            'Platform Collector Merchant is not configured yet in SuperAdmin Settings.',
        });
        return;
      }

      const { exactAmount, paiseOffset } = await allocateUniquePaise(
        collector.merchant._id,
        parsedAmount
      );

      const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const randomSuffix = crypto.randomBytes(3).toString('hex').toUpperCase();
      const orderId = `SUB-BILL-${dateStr}-${randomSuffix}`;
      const displayName = collector.upiName || collector.businessName || 'SumioTech';
      const upiIntentUrl = buildUpiIntentUrl(collector.upiId, displayName, exactAmount, orderId);
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24h payable window for admin bills

      const order = new Order({
        orderId,
        merchantId: collector.merchant._id,
        appName: 'SUMIOPAY_SAAS',
        customerUserId: merchant._id.toString(),
        customerPhone: merchant.phone || '',
        customerEmail: merchant.email,
        baseAmount: parsedAmount,
        paiseOffset,
        exactAmount,
        isTest: false,
        status: 'PENDING',
        upiIntentUrl,
        expiresAt,
        callbackWebhookUrl: '',
        metadata: {
          type: PLATFORM_SUBSCRIPTION_METADATA_TYPE,
          subscriberMerchantId: merchant._id.toString(),
          subscriberEmail: merchant.email,
          subscriberBusinessName: merchant.businessName,
          planTier,
          planLabel: `${planTier} (${parsedDays} days)`,
          durationDays: parsedDays,
          basePriceInr: parsedAmount,
          createdBySuperAdmin: adminEmail,
        },
      });
      await order.save();

      const frontendBase = (process.env.PUBLIC_URL || 'https://sumiopay.sumiotech.in').replace(/\/+$/, '');
      const hostedCheckoutUrl = `${frontendBase}/pay/${order.orderId}`;

      await AuditLog.create({
        actorType: 'SUPERADMIN',
        actorEmail: adminEmail,
        action: 'SUBSCRIPTION_UPI_BILL_GENERATED',
        resourceType: 'SUBSCRIPTION',
        resourceId: orderId,
        newState: { merchantId, planTier, exactAmount, durationDays: parsedDays, hostedCheckoutUrl },
      });

      res.status(201).json({
        success: true,
        message: `Payable UPI bill created (₹${exactAmount.toFixed(2)}) for ${merchant.businessName}`,
        data: {
          mode: 'GENERATE_UPI_BILL',
          orderId,
          exactAmount,
          upiId: collector.upiId,
          upiIntentUrl,
          hostedCheckoutUrl,
          expiresAt,
        },
      });
      return;
    }

    // Default mode: MARK_PAID (record manual/offline bill and activate/extend plan)
    let sub = await Subscription.findOne({ merchantId });
    if (!sub) {
      sub = new Subscription({ merchantId });
    }

    const now = new Date();
    const newPeriodEnd = computeExtendedPeriodEnd(sub.currentPeriodEnd, sub.status, parsedDays, now);
    const invoiceId = `INV-ADM-${Date.now().toString().slice(-6)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const amountPaise = Math.round(parsedAmount * 100);
    const monthlyEqPaise =
      planTier === 'HALF_YEARLY' ? Math.round(amountPaise / 6) : amountPaise;

    sub.planTier = planTier;
    sub.status = 'ACTIVE';
    sub.currentPeriodStart = now;
    sub.currentPeriodEnd = newPeriodEnd;
    sub.monthlyPriceInPaise = monthlyEqPaise;
    sub.invoiceHistory.push({
      invoiceId,
      orderId: 'MANUAL-BILL',
      planTier,
      durationDays: parsedDays,
      utrNumber: (utrNumber || 'ADMIN_RECORDED').trim(),
      amountInPaise: amountPaise,
      paidAt: now,
    });
    await sub.save();

    merchant.planTier = planTier;
    await merchant.save();

    await AuditLog.create({
      actorType: 'SUPERADMIN',
      actorEmail: adminEmail,
      action: 'SUBSCRIPTION_BILL_CREATED',
      resourceType: 'SUBSCRIPTION',
      resourceId: invoiceId,
      newState: { merchantId, planTier, amountPaise, durationDays: parsedDays, utrNumber },
    });

    res.status(201).json({
      success: true,
      message: `Bill ${invoiceId} recorded & ${planTier} activated for ${parsedDays} days`,
      data: {
        mode: 'MARK_PAID',
        invoiceId,
        subscription: sub,
      },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// Edit / Update an existing Subscription Bill / Invoice in Merchant's Invoice History
export const updateSubscriptionBill = async (req: Request, res: Response): Promise<void> => {
  try {
    const { merchantId, invoiceId } = req.params;
    const { amountInr, utrNumber, planTier, durationDays } = req.body;

    const sub = await Subscription.findOne({ merchantId });
    if (!sub) {
      res.status(404).json({ success: false, message: 'Subscription not found' });
      return;
    }

    const inv = sub.invoiceHistory.find((i) => i.invoiceId === invoiceId);
    if (!inv) {
      res.status(404).json({ success: false, message: 'Invoice bill not found' });
      return;
    }

    if (amountInr !== undefined && !isNaN(Number(amountInr)) && Number(amountInr) >= 0) {
      inv.amountInPaise = Math.round(Number(amountInr) * 100);
    }
    if (utrNumber !== undefined) inv.utrNumber = String(utrNumber).trim();
    if (planTier !== undefined) inv.planTier = planTier;
    if (durationDays !== undefined && Number(durationDays) > 0) inv.durationDays = Number(durationDays);

    await sub.save();

    res.status(200).json({
      success: true,
      message: `Invoice ${invoiceId} updated`,
      data: sub,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// Delete / Void a Subscription Bill / Invoice
export const deleteSubscriptionBill = async (req: Request, res: Response): Promise<void> => {
  try {
    const { merchantId, invoiceId } = req.params;
    const sub = await Subscription.findOne({ merchantId });
    if (!sub) {
      res.status(404).json({ success: false, message: 'Subscription not found' });
      return;
    }

    const beforeCount = sub.invoiceHistory.length;
    sub.invoiceHistory = sub.invoiceHistory.filter((i) => i.invoiceId !== invoiceId);
    if (sub.invoiceHistory.length === beforeCount) {
      res.status(404).json({ success: false, message: 'Invoice bill not found' });
      return;
    }

    await sub.save();

    res.status(200).json({
      success: true,
      message: `Invoice ${invoiceId} voided & removed`,
      data: sub,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// Force-revoke / disconnect an Android Listener device (SuperAdmin emergency control)
export const revokeDevice = async (req: Request, res: Response): Promise<void> => {
  try {
    const deviceId = String(req.params.deviceId || '');
    if (!mongoose.Types.ObjectId.isValid(deviceId)) {
      res.status(400).json({ success: false, message: 'Invalid device ID' });
      return;
    }

    const device = await Device.findById(deviceId);
    if (!device) {
      res.status(404).json({ success: false, message: 'Device not found' });
      return;
    }

    await Device.deleteOne({ _id: device._id });

    await AuditLog.create({
      actorType: 'SUPERADMIN',
      actorEmail: (req as any).superAdmin?.email || 'superadmin@sumiotech.in',
      merchantId: device.merchantId,
      action: 'DEVICE_REVOKED_BY_SUPERADMIN',
      resourceType: 'DEVICE',
      resourceId: deviceId,
      previousState: {
        deviceName: device.deviceName,
        deviceModel: device.deviceModel,
        androidVersion: device.androidVersion,
      },
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    }).catch(() => {});

    res.status(200).json({
      success: true,
      message: `Device ${device.deviceName} revoked and disconnected`,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// Resolve or refund an Unmapped / Orphaned Bank Payment, optionally linking to a pending Order
export const resolveUnmappedPayment = async (req: Request, res: Response): Promise<void> => {
  try {
    const unmappedId = String(req.params.unmappedId || '');
    const { status, resolvedOrderId, notes } = req.body || {};

    if (!mongoose.Types.ObjectId.isValid(unmappedId)) {
      res.status(400).json({ success: false, message: 'Invalid unmapped payment ID' });
      return;
    }

    const targetStatus: 'RESOLVED' | 'REFUNDED' =
      status === 'REFUNDED' ? 'REFUNDED' : 'RESOLVED';

    const unmapped = await UnmappedPayment.findById(unmappedId);
    if (!unmapped) {
      res.status(404).json({ success: false, message: 'Unmapped payment record not found' });
      return;
    }

    let linkedOrder: any = null;
    const cleanOrderId = resolvedOrderId ? String(resolvedOrderId).trim() : '';

    if (cleanOrderId && targetStatus === 'RESOLVED') {
      linkedOrder = await Order.findOne({ orderId: cleanOrderId });
      if (!linkedOrder) {
        res.status(404).json({ success: false, message: `Order ${cleanOrderId} not found` });
        return;
      }

      if (linkedOrder.merchantId.toString() !== unmapped.merchantId.toString()) {
        res.status(400).json({
          success: false,
          message: 'Order belongs to a different merchant than the unmapped bank credit',
        });
        return;
      }

      if (linkedOrder.status !== 'PAID') {
        const updated = await Order.findOneAndUpdate(
          { orderId: linkedOrder.orderId, status: { $ne: 'PAID' } },
          {
            $set: {
              status: 'PAID',
              utrNumber: linkedOrder.utrNumber || unmapped.utrNumber || '',
              senderName: linkedOrder.senderName || unmapped.senderName || '',
              bankAppName: linkedOrder.bankAppName || unmapped.bankAppName || '',
              paidAt: linkedOrder.paidAt || new Date(),
            },
          },
          { new: true }
        );
        if (updated) {
          linkedOrder = updated;
          await finalizePaidOrderSideEffects({ order: updated });
        }
      }
    }

    unmapped.status = targetStatus;
    if (cleanOrderId) unmapped.resolvedOrderId = cleanOrderId;
    if (notes !== undefined) unmapped.notes = String(notes).trim();
    await unmapped.save();

    await AuditLog.create({
      actorType: 'SUPERADMIN',
      actorEmail: (req as any).superAdmin?.email || 'superadmin@sumiotech.in',
      merchantId: unmapped.merchantId,
      action: 'UNMAPPED_PAYMENT_RESOLVED',
      resourceType: 'RECONCILIATION',
      resourceId: unmappedId,
      newState: {
        status: unmapped.status,
        resolvedOrderId: unmapped.resolvedOrderId,
        notes: unmapped.notes,
        amount: unmapped.amount,
        utrNumber: unmapped.utrNumber,
      },
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    }).catch(() => {});

    res.status(200).json({
      success: true,
      message: cleanOrderId
        ? `Unmapped payment ${targetStatus.toLowerCase()} and linked to ${cleanOrderId}`
        : `Unmapped payment marked ${targetStatus}`,
      data: {
        unmapped,
        linkedOrder,
      },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
};
