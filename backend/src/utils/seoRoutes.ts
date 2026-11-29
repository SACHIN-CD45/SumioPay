export interface RouteSeoMeta {
  path: string;
  title: string;
  description: string;
  keywords: string;
}

const SITE_ORIGIN = 'https://sumiopay.sumiotech.in';

export const PUBLIC_SEO_ROUTES: Record<string, RouteSeoMeta> = {
  '/': {
    path: '/',
    title: 'SumioPay — 0% Fee UPI Payment Gateway & Direct Bank Settlement India',
    description:
      'Accept instant GPay, PhonePe, Paytm & UPI QR payments straight into your bank with 0% commission, instant UTR verification, Digital Soundbox & Payment Links. Start free trial — ₹399/mo.',
    keywords:
      'SumioPay, Sumio Pay, Sumipay, 0% fee UPI payment gateway India, direct UPI payment gateway, UPI auto verification API, dynamic UPI QR checkout, SaaS billing UPI India, payment links zero commission, digital UPI soundbox, Razorpay 0 percent alternative',
  },
  '/pricing': {
    path: '/pricing',
    title: 'SumioPay Pricing — ₹399/mo 0% Fee UPI Payment Gateway Plans',
    description:
      'Transparent flat-rate plans for SumioPay (Sumio Pay / Sumipay) Direct UPI Payment Gateway. Start with a 3-day free trial, then ₹399/mo or ₹1,999/6-months. Zero per-transaction fee forever.',
    keywords:
      'SumioPay pricing, Sumio Pay pricing, Sumipay plans, 0 percent fee UPI gateway pricing India, UPI payment automation subscription, direct bank UPI gateway cost',
  },
  '/guide': {
    path: '/guide',
    title: 'SumioPay Developer Docs — 5-Min UPI API, MERN, PHP, Payment Links & SDK',
    description:
      'Step-by-step developer guide to integrate SumioPay (Sumio Pay / Sumipay) Direct UPI gateway in Node.js, MERN, Next.js, PHP/Laravel, Python, React, WooCommerce, or 1-Click Payment Links.',
    keywords:
      'SumioPay integration guide, UPI payment gateway API Node.js MERN, WooCommerce 0 percent fee UPI plugin, SaaS subscription billing UPI API, Payment Links no code UPI',
  },
  '/enterprise': {
    path: '/enterprise',
    title: 'SumioPay Enterprise — High-Volume Multi-UPI Gateway & Bank Failover',
    description:
      'High-volume Direct UPI payment orchestration for Indian diagnostic labs, ERPs, SaaS platforms & multi-branch businesses. Multi-UPI failover, unlimited orders, Digital Soundbox & 0% commission.',
    keywords:
      'SumioPay Enterprise, enterprise UPI gateway India, multi UPI failover, high volume UPI API, 0% MDR enterprise payment gateway, Sumio Pay Enterprise',
  },
  '/security': {
    path: '/security',
    title: 'Security & Zero-Escrow Architecture — SumioPay',
    description:
      'Verified security architecture for SumioPay (HMAC-SHA256 webhooks, TOTP 2FA, SSRF defense, dual-token JWT rotation, and direct bank-to-bank ₹0 escrow settlement).',
    keywords:
      'SumioPay security, zero escrow UPI gateway India, HMAC SHA256 payment webhook security, direct bank UPI security',
  },
};

function escapeAttr(val: string): string {
  return String(val || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function replaceMetaTag(html: string, attr: 'name' | 'property', key: string, content: string): string {
  const escaped = escapeAttr(content);
  const pattern = new RegExp(`<meta\\s+${attr}="${key}"[^>]*content="[^"]*"[^>]*>`, 'i');
  if (pattern.test(html)) {
    return html.replace(pattern, `<meta ${attr}="${key}" content="${escaped}" />`);
  }
  return html.replace('</head>', `  <meta ${attr}="${key}" content="${escaped}" />\n  </head>`);
}

/**
 * Injects route-exact SEO tags (or strict noindex meta for private/legal routes) into built SPA HTML
 * so search crawlers and link previews receive accurate per-URL tags before JS execution.
 */
export function injectSeoIntoHtml(baseHtml: string, reqPath: string, isNoIndex: boolean): string {
  const cleanPath = reqPath.length > 1 ? reqPath.replace(/\/+$/, '') : '/';
  let out = baseHtml;

  if (isNoIndex) {
    out = replaceMetaTag(out, 'name', 'robots', 'noindex, nofollow, noarchive, nosnippet');
    out = replaceMetaTag(out, 'name', 'googlebot', 'noindex, nofollow, noarchive, nosnippet');
    return out;
  }

  const routeMeta = PUBLIC_SEO_ROUTES[cleanPath] || PUBLIC_SEO_ROUTES['/'];
  const canonicalUrl = `${SITE_ORIGIN}${routeMeta.path === '/' ? '/' : routeMeta.path}`;

  out = out.replace(/<title>[^<]*<\/title>/i, `<title>${escapeAttr(routeMeta.title)}</title>`);
  out = replaceMetaTag(out, 'name', 'description', routeMeta.description);
  out = replaceMetaTag(out, 'name', 'keywords', routeMeta.keywords);
  out = replaceMetaTag(out, 'property', 'og:site_name', 'SumioPay');
  out = replaceMetaTag(out, 'property', 'og:title', routeMeta.title);
  out = replaceMetaTag(out, 'property', 'og:description', routeMeta.description);
  out = replaceMetaTag(out, 'property', 'og:url', canonicalUrl);
  out = replaceMetaTag(out, 'name', 'twitter:title', routeMeta.title);
  out = replaceMetaTag(out, 'name', 'twitter:description', routeMeta.description);

  const canonicalTag = `<link rel="canonical" href="${escapeAttr(canonicalUrl)}" />`;
  if (/<link\s+rel="canonical"[^>]*>/i.test(out)) {
    out = out.replace(/<link\s+rel="canonical"[^>]*>/i, canonicalTag);
  } else {
    out = out.replace('</head>', `  ${canonicalTag}\n  </head>`);
  }

  return out;
}
