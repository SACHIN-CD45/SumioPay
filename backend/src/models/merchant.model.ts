import mongoose, { Schema, Document } from 'mongoose';
import crypto from 'crypto';

export type PlanTier =
  | 'FREE'
  | 'TRIAL'
  | 'MONTHLY'
  | 'HALF_YEARLY'
  | 'CUSTOM'
  | 'STARTER'
  | 'GROWTH'
  | 'PRO'
  | 'BUSINESS'
  | 'ENTERPRISE';

export type UpiRoutingMode = 'PRIMARY_ONLY' | 'ROUND_ROBIN' | 'FAILOVER';

export interface IUpiAccount {
  id: string;
  label: string;
  upiId: string;
  upiName: string;
  bankName?: string;
  isActive: boolean;
  isPrimary: boolean;
  dailyLimitInr: number;
  todayVolumeInr: number;
  todayVolumeDate: string;
  totalVolumeInr: number;
  totalTransactions: number;
  createdAt: Date;
}

export interface IBankAccount {
  id: string;
  accountHolderName: string;
  bankName: string;
  branchName?: string;
  accountNumber: string;
  accountNumberLast4: string;
  ifscCode: string;
  accountType: 'CURRENT' | 'SAVINGS';
  upiBridgeVpa?: string;
  isPrimary: boolean;
  createdAt: Date;
}

export interface IMerchant extends Document {
  name: string;
  email: string;
  passwordHash: string;
  businessName: string;
  websiteName?: string;
  websiteUrl?: string;
  websiteLogoUrl?: string;
  brandColor?: string;
  phone?: string;
  upiId: string; // Active Primary UPI e.g. sumiotech@okaxis
  upiName: string; // Active Merchant Display Name in UPI
  upiAccounts: IUpiAccount[];
  bankAccounts?: IBankAccount[];
  upiRoutingMode: UpiRoutingMode;
  upiRotationIndex: number;
  apiKey: string; // sp_live_xxxx
  apiSecret: string; // sp_sec_xxxx
  webhookUrl?: string; // Merchant's callback endpoint
  webhookSecret: string; // Used for HMAC-SHA256 signature
  planTier: PlanTier;
  gstin?: string;
  allowedIps?: string[];
  reliabilitySettings?: {
    pauseCheckoutWhenOffline?: boolean;
    offlineAlertMinutes?: number;
    lastOfflineAlertAt?: Date | null;
    webhookAutoRetryEnabled?: boolean;
    telegramAlertsEnabled?: boolean;
    telegramBotToken?: string;
    telegramChatId?: string;
    discordAlertsEnabled?: boolean;
    discordWebhookUrl?: string;
    slackAlertsEnabled?: boolean;
    slackWebhookUrl?: string;
  };
  twoFactorEnabled?: boolean;
  twoFactorSecret?: string;
  twoFactorBackupHashes?: string[];
  referralCode?: string;
  referredByMerchantId?: mongoose.Types.ObjectId | null;
  referralBonusCredited?: boolean;
  isActive: boolean;
  totalVolume: number;
  totalTransactions: number;
  createdAt: Date;
  updatedAt: Date;
}

const MerchantSchema = new Schema<IMerchant>(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    businessName: { type: String, required: true, trim: true },
    websiteName: { type: String, trim: true, default: '' },
    websiteUrl: { type: String, trim: true, default: '' },
    websiteLogoUrl: { type: String, trim: true, default: '' },
    brandColor: { type: String, trim: true, default: '#4F3DF5' },
    phone: { type: String, trim: true },
    upiId: { type: String, required: true, trim: true },
    upiName: { type: String, required: true, trim: true },
    upiAccounts: [
      {
        id: { type: String, required: true },
        label: { type: String, default: 'Primary UPI Account', trim: true },
        upiId: { type: String, required: true, trim: true },
        upiName: { type: String, required: true, trim: true },
        bankName: { type: String, default: '', trim: true },
        isActive: { type: Boolean, default: true },
        isPrimary: { type: Boolean, default: false },
        dailyLimitInr: { type: Number, default: 0 },
        todayVolumeInr: { type: Number, default: 0 },
        todayVolumeDate: { type: String, default: '' },
        totalVolumeInr: { type: Number, default: 0 },
        totalTransactions: { type: Number, default: 0 },
        createdAt: { type: Date, default: Date.now },
      },
    ],
    bankAccounts: [
      {
        id: { type: String, required: true },
        accountHolderName: { type: String, required: true, trim: true },
        bankName: { type: String, required: true, trim: true },
        branchName: { type: String, default: '', trim: true },
        accountNumber: { type: String, required: true, trim: true },
        accountNumberLast4: { type: String, required: true, trim: true },
        ifscCode: { type: String, required: true, uppercase: true, trim: true },
        accountType: { type: String, enum: ['CURRENT', 'SAVINGS'], default: 'CURRENT' },
        upiBridgeVpa: { type: String, default: '', trim: true },
        isPrimary: { type: Boolean, default: false },
        createdAt: { type: Date, default: Date.now },
      },
    ],
    upiRoutingMode: {
      type: String,
      enum: ['PRIMARY_ONLY', 'ROUND_ROBIN', 'FAILOVER'],
      default: 'PRIMARY_ONLY',
    },
    upiRotationIndex: { type: Number, default: 0 },
    apiKey: {
      type: String,
      unique: true,
      default: () => `sp_live_${crypto.randomBytes(16).toString('hex')}`,
    },
    apiSecret: {
      type: String,
      default: () => `sp_sec_${crypto.randomBytes(24).toString('hex')}`,
    },
    webhookUrl: { type: String, trim: true, default: '' },
    webhookSecret: {
      type: String,
      default: () => crypto.randomBytes(20).toString('hex'),
    },
    planTier: {
      type: String,
      enum: [
        'FREE',
        'TRIAL',
        'MONTHLY',
        'HALF_YEARLY',
        'CUSTOM',
        'STARTER',
        'GROWTH',
        'PRO',
        'BUSINESS',
        'ENTERPRISE',
      ],
      default: 'TRIAL',
    },
    gstin: { type: String, trim: true, uppercase: true, default: '' },
    allowedIps: { type: [String], default: [] },
    reliabilitySettings: {
      pauseCheckoutWhenOffline: { type: Boolean, default: false },
      offlineAlertMinutes: { type: Number, default: 5, min: 3, max: 120 },
      lastOfflineAlertAt: { type: Date, default: null },
      webhookAutoRetryEnabled: { type: Boolean, default: true },
      telegramAlertsEnabled: { type: Boolean, default: false },
      telegramBotToken: { type: String, trim: true, default: '' },
      telegramChatId: { type: String, trim: true, default: '' },
      discordAlertsEnabled: { type: Boolean, default: false },
      discordWebhookUrl: { type: String, trim: true, default: '' },
      slackAlertsEnabled: { type: Boolean, default: false },
      slackWebhookUrl: { type: String, trim: true, default: '' },
    },
    twoFactorEnabled: { type: Boolean, default: false },
    twoFactorSecret: { type: String, default: '' },
    twoFactorBackupHashes: { type: [String], default: [] },
    referralCode: {
      type: String,
      unique: true,
      sparse: true,
      uppercase: true,
      trim: true,
      default: () => `SUMIO-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
    },
    referredByMerchantId: { type: Schema.Types.ObjectId, ref: 'Merchant', default: null },
    referralBonusCredited: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true },
    totalVolume: { type: Number, default: 0 },
    totalTransactions: { type: Number, default: 0 },
  },
  { timestamps: true }
);

MerchantSchema.index({ email: 1 });
MerchantSchema.index({ apiKey: 1 });

export const Merchant = mongoose.model<IMerchant>('Merchant', MerchantSchema);
export default Merchant;
