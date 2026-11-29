import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeWebhookRetryDelayMs,
  WEBHOOK_RETRY_DELAYS_MS,
} from '../src/utils/hmacSigner';
import {
  normalizeIp,
  sanitizeIpAllowlist,
  isIpAllowlisted,
} from '../src/utils/securityGuards';
import { applyPaymentLinkCoupon } from '../src/services/orderCreation.service';
import {
  computeEntitlementRenewalExpiry,
  evaluateDeviceBinding,
  formatEntitlementSummary,
  generateLicenseKey,
} from '../src/services/saasEntitlement.service';
import {
  checkMerchantListenerAvailability,
  isValidDiscordWebhookUrl,
  isValidSlackWebhookUrl,
  isValidTelegramBotToken,
  isValidTelegramChatId,
} from '../src/services/reliability.service';
import { REFERRAL_BONUS_DAYS } from '../src/services/subscriptionActivation.service';
import { buildAppSpecificUpiLinks } from '../src/utils/paiseAllocator';
import {
  buildOtpAuthUri,
  consumeBackupCode,
  generateBackupCodes,
  generateTotpSecret,
  generateTotpToken,
  verifyTotpToken,
} from '../src/utils/totp';
import { Merchant } from '../src/models/merchant.model';
import { SuperAdmin } from '../src/models/superadmin.model';
import { injectSeoIntoHtml } from '../src/utils/seoRoutes';
import { Device } from '../src/models/device.model';
import { PaymentLink } from '../src/models/paymentLink.model';
import { SaasPlan } from '../src/models/saasPlan.model';
import { CustomerEntitlement } from '../src/models/customerEntitlement.model';
import {
  buildIfscUpiBridgeVpa,
  inferBankNameFromIfsc,
  isValidBankAccountNumber,
  isValidIfscCode,
  maskBankAccountNumber,
  validateAndNormalizeBankAccount,
} from '../src/utils/bankAccountUtils';
import { inferBankFromUpiHandle, isValidUpiVpa } from '../src/services/upiRouter.service';

describe('Senior Differentiators: Zero-Drop Reliability, Payment Links, SaaS Engine & Security', () => {
  test('computes exponential webhook retry backoff delays safely within bounds', () => {
    assert.equal(computeWebhookRetryDelayMs(1), WEBHOOK_RETRY_DELAYS_MS[0]);
    assert.equal(computeWebhookRetryDelayMs(2), WEBHOOK_RETRY_DELAYS_MS[1]);
    assert.equal(computeWebhookRetryDelayMs(3), WEBHOOK_RETRY_DELAYS_MS[2]);
    assert.equal(computeWebhookRetryDelayMs(99), WEBHOOK_RETRY_DELAYS_MS[WEBHOOK_RETRY_DELAYS_MS.length - 1]);
  });

  test('normalizes IPv4/IPv6-mapped addresses and enforces server API IP allowlists strictly', () => {
    assert.equal(normalizeIp('::ffff:147.93.102.45'), '147.93.102.45');
    assert.equal(normalizeIp('147.93.102.45:54321'), '147.93.102.45');

    const cleaned = sanitizeIpAllowlist('147.93.102.45, invalid-host, ::ffff:203.0.113.10, 147.93.102.45');
    assert.deepEqual(cleaned, ['147.93.102.45', '203.0.113.10']);

    assert.equal(isIpAllowlisted('8.8.8.8', []), true);
    assert.equal(isIpAllowlisted('::ffff:147.93.102.45', cleaned), true);
    assert.equal(isIpAllowlisted('198.51.100.2', cleaned), false);
    assert.equal(isIpAllowlisted('', cleaned), false);
  });

  test('applies Payment Link coupons cleanly while keeping minimum payable >= ₹1.00', () => {
    const coupons = [
      { code: 'FLAT100', discountType: 'FLAT' as const, discountValue: 100, isActive: true },
      { code: 'HALF50', discountType: 'PERCENT' as const, discountValue: 50, isActive: true },
      { code: 'OLD', discountType: 'FLAT' as const, discountValue: 200, isActive: false },
    ];

    const flat = applyPaymentLinkCoupon(499, coupons, 'flat100');
    assert.equal(flat.appliedCouponCode, 'FLAT100');
    assert.equal(flat.discountInr, 100);
    assert.equal(flat.finalInr, 399);

    const pct = applyPaymentLinkCoupon(500, coupons, 'HALF50');
    assert.equal(pct.appliedCouponCode, 'HALF50');
    assert.equal(pct.discountInr, 250);
    assert.equal(pct.finalInr, 250);

    // Enforces UPI transfer ₹1 floor when flat discount >= subtotal
    const floored = applyPaymentLinkCoupon(50, coupons, 'FLAT100');
    assert.equal(floored.finalInr, 1);
    assert.equal(floored.discountInr, 49);

    // Ignores disabled coupons
    const inactive = applyPaymentLinkCoupon(500, coupons, 'OLD');
    assert.equal(inactive.appliedCouponCode, '');
    assert.equal(inactive.finalInr, 500);
  });

  test('computes SaaS customer entitlement renewals preserving remaining active balance', () => {
    const now = new Date('2026-11-27T00:00:00Z');
    const futureEnd = new Date('2026-12-07T00:00:00Z');

    const extended = computeEntitlementRenewalExpiry({
      now,
      currentStatus: 'ACTIVE',
      currentExpiresAt: futureEnd,
      durationDays: 30,
    });
    assert.equal(extended.toISOString(), new Date('2027-01-06T00:00:00Z').toISOString());

    const restarted = computeEntitlementRenewalExpiry({
      now,
      currentStatus: 'TRIAL',
      currentExpiresAt: futureEnd,
      durationDays: 30,
    });
    assert.equal(restarted.toISOString(), new Date('2026-12-27T00:00:00Z').toISOString());

    const expiredSummary = formatEntitlementSummary(
      {
        status: 'ACTIVE',
        planCode: 'LAB_MONTHLY',
        planName: 'Lab Pro',
        expiresAt: new Date('2026-11-20T00:00:00Z'),
      } as any,
      now
    );
    assert.equal(expiredSummary.active, false);
    assert.equal(expiredSummary.status, 'EXPIRED');
    assert.equal(expiredSummary.daysRemaining, 0);
  });

  test('validates Telegram bot formats and enforces Offline Listener Shield accurately', async () => {
    assert.equal(isValidTelegramBotToken('123456789:AAHbcdefghijklmnopqrstuvwxyz1234'), true);
    assert.equal(isValidTelegramBotToken('bad-token'), false);
    assert.equal(isValidTelegramChatId('987654321'), true);
    assert.equal(isValidTelegramChatId('-1001234567890'), true);
    assert.equal(isValidTelegramChatId('@sumio_alerts'), true);
    assert.equal(isValidTelegramChatId('invalid chat!'), false);

    // Test orders always allowed even when Offline Shield is active
    const testOrderRes = await checkMerchantListenerAvailability(
      { _id: 'm1', reliabilitySettings: { pauseCheckoutWhenOffline: true } } as any,
      true
    );
    assert.equal(testOrderRes.allowed, true);

    // Live order blocked when shield enabled and 0 devices online
    const originalCount = Device.countDocuments;
    (Device as any).countDocuments = async () => 0;
    try {
      const blocked = await checkMerchantListenerAvailability(
        { _id: 'm1', reliabilitySettings: { pauseCheckoutWhenOffline: true } } as any,
        false
      );
      assert.equal(blocked.allowed, false);
      assert.equal(blocked.onlineCount, 0);
    } finally {
      (Device as any).countDocuments = originalCount;
    }
  });

  test('exports valid PaymentLink, SaasPlan, and CustomerEntitlement Mongoose schemas', () => {
    assert.ok(PaymentLink.schema.path('slug'));
    assert.ok(SaasPlan.schema.path('planCode'));
    assert.ok(CustomerEntitlement.schema.path('customerUserId'));
  });

  test('validates Indian bank account numbers, IFSC codes, masking & NPCI IFSC-UPI bridge', () => {
    assert.equal(isValidBankAccountNumber('123456789012'), true);
    assert.equal(isValidBankAccountNumber('12345'), false);
    assert.equal(isValidIfscCode('hdfc0001234'), true);
    assert.equal(isValidIfscCode('HDFC1001234'), false); // 5th char must be 0
    assert.equal(inferBankNameFromIfsc('SBIN0000300'), 'State Bank of India');
    assert.equal(maskBankAccountNumber('123456789012'), '••••••••9012');

    const bridge = buildIfscUpiBridgeVpa('123456789012', 'hdfc0001234');
    assert.equal(bridge, '123456789012@HDFC0001234.ifsc.npci');
    assert.equal(isValidUpiVpa(bridge), true);
    assert.match(inferBankFromUpiHandle(bridge), /HDFC Bank/);

    const mismatch = validateAndNormalizeBankAccount({
      accountHolderName: 'City Lab',
      accountNumber: '123456789012',
      confirmAccountNumber: '123456789999',
      ifscCode: 'HDFC0001234',
    });
    assert.equal(mismatch.ok, false);

    const valid = validateAndNormalizeBankAccount({
      accountHolderName: 'City Diagnostics Lab',
      accountNumber: '1234 5678 9012',
      confirmAccountNumber: '123456789012',
      ifscCode: 'hdfc0001234',
      accountType: 'CURRENT',
    });
    assert.equal(valid.ok, true);
    if (valid.ok) {
      assert.equal(valid.data.bankName, 'HDFC Bank');
      assert.equal(valid.data.accountNumberLast4, '9012');
      assert.equal(valid.data.ifscCode, 'HDFC0001234');
    }
  });

  test('verifies RFC 6238 TOTP authenticator codes and single-use backup codes', () => {
    const secret = generateTotpSecret();
    assert.ok(secret.length >= 16);

    const nowMs = 1_796_000_000_000;
    const validCode = generateTotpToken(secret, nowMs);
    assert.match(validCode, /^\d{6}$/);
    assert.equal(verifyTotpToken(secret, validCode, 1, nowMs), true);
    assert.equal(verifyTotpToken(secret, validCode, 1, nowMs + 30_000), true);
    assert.equal(verifyTotpToken(secret, '000000', 0, nowMs), false);

    const uri = buildOtpAuthUri({ secret, email: 'founder@sumiolab.in', issuer: 'SumioPay' });
    assert.match(uri, /^otpauth:\/\/totp\//);
    assert.ok(uri.includes(secret));

    const { plainCodes, hashedCodes } = generateBackupCodes(8);
    assert.equal(plainCodes.length, 8);
    const firstUse = consumeBackupCode(hashedCodes, plainCodes[0]);
    assert.equal(firstUse.matched, true);
    assert.equal(firstUse.remainingHashes.length, 7);

    // Same backup code cannot be reused a second time
    const replayUse = consumeBackupCode(firstUse.remainingHashes, plainCodes[0]);
    assert.equal(replayUse.matched, false);
  });

  test('builds mobile app-specific GPay/PhonePe/Paytm/BHIM UPI deep links cleanly', () => {
    const baseUpi = 'upi://pay?pa=lab@okaxis&pn=CityLab&am=499.01&cu=INR&tn=ORD123';
    const links = buildAppSpecificUpiLinks(baseUpi);
    assert.equal(links.upi, baseUpi);
    assert.ok(links.gpay.startsWith('tez://upi/pay?pa=lab@okaxis'));
    assert.ok(links.phonepe.startsWith('phonepe://pay?pa=lab@okaxis'));
    assert.ok(links.paytm.startsWith('paytmmp://pay?pa=lab@okaxis'));
    assert.ok(links.bhim.startsWith('bhim://upi/pay?pa=lab@okaxis'));
  });

  test('generates software license keys and enforces maxDevices machine binding limits', () => {
    const lic = generateLicenseKey();
    assert.match(lic, /^SUMIO-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$/);

    const existingDevices = [
      { deviceId: 'PC-01', deviceName: 'Lab Counter 1', activatedAt: new Date(), lastSeenAt: new Date() },
    ];
    const rebound = evaluateDeviceBinding({ boundDevices: existingDevices, maxDevices: 1, deviceId: 'PC-01' });
    assert.equal(rebound.allowed, true);
    assert.equal(rebound.alreadyBound, true);

    const blocked = evaluateDeviceBinding({ boundDevices: existingDevices, maxDevices: 1, deviceId: 'PC-02' });
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.alreadyBound, false);

    const expanded = evaluateDeviceBinding({ boundDevices: existingDevices, maxDevices: 2, deviceId: 'PC-02' });
    assert.equal(expanded.allowed, true);
  });

  test('validates Discord and Slack webhook URLs safely against SSRF', () => {
    assert.equal(isValidDiscordWebhookUrl('https://discord.com/api/webhooks/123456/abcdef'), true);
    assert.equal(isValidDiscordWebhookUrl('http://discord.com/api/webhooks/123456/abcdef'), false);
    assert.equal(isValidDiscordWebhookUrl('https://127.0.0.1/api/webhooks/123456/abcdef'), false);

    assert.equal(isValidSlackWebhookUrl('https://hooks.slack.com/services/T000/B000/XXXX'), true);
    assert.equal(isValidSlackWebhookUrl('https://evil.example.com/services/T000/B000/XXXX'), false);
  });

  test('exposes 2FA, Discord/Slack alerts, and +15-day referral fields on Merchant/SuperAdmin schemas', () => {
    assert.equal(REFERRAL_BONUS_DAYS, 15);
    assert.ok(Merchant.schema.path('twoFactorEnabled'));
    assert.ok(Merchant.schema.path('referralCode'));
    assert.ok(Merchant.schema.path('referredByMerchantId'));
    assert.ok(Merchant.schema.path('reliabilitySettings.discordWebhookUrl'));
    assert.ok(Merchant.schema.path('reliabilitySettings.slackWebhookUrl'));
    assert.ok(SuperAdmin.schema.path('twoFactorEnabled'));
    assert.ok(CustomerEntitlement.schema.path('licenseKey'));
    assert.ok(SaasPlan.schema.path('maxDevices'));
  });

  test('injects commercial SumioPay SEO titles/canonicals per route and noindex on legal/admin routes', () => {
    const sampleHtml =
      '<!doctype html><html><head><meta name="robots" content="index, follow" /><title>Old</title><meta name="description" content="Old" /><meta name="keywords" content="Old" /><meta property="og:site_name" content="Old" /><meta property="og:title" content="Old" /><meta property="og:description" content="Old" /><meta property="og:url" content="https://sumiopay.sumiotech.in/" /><meta name="twitter:title" content="Old" /><meta name="twitter:description" content="Old" /></head><body></body></html>';

    const home = injectSeoIntoHtml(sampleHtml, '/', false);
    assert.match(home, /0% Fee UPI Payment Gateway/);
    assert.doesNotMatch(home, /Self-Hosted/i);
    assert.ok(home.includes('rel="canonical" href="https://sumiopay.sumiotech.in/"'));

    const pricing = injectSeoIntoHtml(sampleHtml, '/pricing', false);
    assert.match(pricing, /SumioPay Pricing/);
    assert.ok(pricing.includes('href="https://sumiopay.sumiotech.in/pricing"'));

    const termsNoIndex = injectSeoIntoHtml(sampleHtml, '/terms', true);
    assert.match(termsNoIndex, /noindex, nofollow, noarchive, nosnippet/);
  });
});
