import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, '../dist');
const seoOutDir = path.join(distDir, '_seo');
const baseIndexFile = path.join(distDir, 'index.html');

if (!fs.existsSync(baseIndexFile)) {
  console.error('[generate-seo-routes] dist/index.html missing');
  process.exit(1);
}

const SITE_ORIGIN = 'https://sumiopay.sumiotech.in';
const ROUTES = [
  {
    slug: 'pricing',
    path: '/pricing',
    title: 'SumioPay Pricing — ₹399/mo 0% Fee UPI Payment Gateway Plans',
    description:
      'Transparent flat-rate plans for SumioPay (Sumio Pay / Sumipay) Direct UPI Payment Gateway. Start with a 3-day free trial, then ₹399/mo or ₹1,999/6-months. Zero per-transaction fee forever.',
    keywords:
      'SumioPay pricing, Sumio Pay pricing, Sumipay plans, 0 percent fee UPI gateway pricing India, UPI payment automation subscription, direct bank UPI gateway cost',
  },
  {
    slug: 'guide',
    path: '/guide',
    title: 'SumioPay Developer Docs — 5-Min UPI API, MERN, PHP, Payment Links & SDK',
    description:
      'Step-by-step developer guide to integrate SumioPay (Sumio Pay / Sumipay) Direct UPI gateway in Node.js, MERN, Next.js, PHP/Laravel, Python, React, WooCommerce, or 1-Click Payment Links.',
    keywords:
      'SumioPay integration guide, UPI payment gateway API Node.js MERN, WooCommerce 0 percent fee UPI plugin, SaaS subscription billing UPI API, Payment Links no code UPI',
  },
  {
    slug: 'enterprise',
    path: '/enterprise',
    title: 'SumioPay Enterprise — High-Volume Multi-UPI Gateway & Bank Failover',
    description:
      'High-volume Direct UPI payment orchestration for Indian diagnostic labs, ERPs, SaaS platforms & multi-branch businesses. Multi-UPI failover, unlimited orders, Digital Soundbox & 0% commission.',
    keywords:
      'SumioPay Enterprise, enterprise UPI gateway India, multi UPI failover, high volume UPI API, 0% MDR enterprise payment gateway, Sumio Pay Enterprise',
  },
  {
    slug: 'security',
    path: '/security',
    title: 'Security & Zero-Escrow Architecture — SumioPay',
    description:
      'Verified security architecture for SumioPay (HMAC-SHA256 webhooks, TOTP 2FA, SSRF defense, dual-token JWT rotation, and direct bank-to-bank ₹0 escrow settlement).',
    keywords:
      'SumioPay security, zero escrow UPI gateway India, HMAC SHA256 payment webhook security, direct bank UPI security',
  },
];

const esc = (s) =>
  String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

const replaceMeta = (html, attr, key, content) => {
  const re = new RegExp(`<meta\\s+${attr}="${key}"[^>]*content="[^"]*"[^>]*>`, 'i');
  const tag = `<meta ${attr}="${key}" content="${esc(content)}" />`;
  return re.test(html) ? html.replace(re, tag) : html.replace('</head>', `  ${tag}\n  </head>`);
};

const baseHtml = fs.readFileSync(baseIndexFile, 'utf8');
fs.mkdirSync(seoOutDir, { recursive: true });

// Ensure root dist/index.html also includes explicit canonical tag
const rootHtmlWithCanonical = /<link\s+rel="canonical"/i.test(baseHtml)
  ? baseHtml
  : baseHtml.replace('</head>', `  <link rel="canonical" href="${SITE_ORIGIN}/" />\n  </head>`);
fs.writeFileSync(baseIndexFile, rootHtmlWithCanonical, 'utf8');

for (const route of ROUTES) {
  const canonicalUrl = `${SITE_ORIGIN}${route.path}`;
  let html = baseHtml.replace(/<title>[^<]*<\/title>/i, `<title>${esc(route.title)}</title>`);
  html = replaceMeta(html, 'name', 'description', route.description);
  html = replaceMeta(html, 'name', 'keywords', route.keywords);
  html = replaceMeta(html, 'property', 'og:site_name', 'SumioPay');
  html = replaceMeta(html, 'property', 'og:title', route.title);
  html = replaceMeta(html, 'property', 'og:description', route.description);
  html = replaceMeta(html, 'property', 'og:url', canonicalUrl);
  html = replaceMeta(html, 'name', 'twitter:title', route.title);
  html = replaceMeta(html, 'name', 'twitter:description', route.description);
  html = html.replace('</head>', `  <link rel="canonical" href="${esc(canonicalUrl)}" />\n  </head>`);

  fs.writeFileSync(path.join(seoOutDir, `${route.slug}.html`), html, 'utf8');
}

console.log(`[generate-seo-routes] Wrote canonical & ${ROUTES.length} route HTML files under dist/_seo/`);
