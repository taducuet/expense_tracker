/**
 * Offline branded SVG badges for Vietnamese banks / e-wallets and colorful tonal category badges.
 */

import { icon } from './icons.js';

export const WALLET_ICON_OPTIONS = [
  'landmark',
  'creditCard',
  'wallet',
  'banknote',
  'piggyBank',
  'gem',
  'smartphone',
  'coins',
  'trendUp',
  'briefcase',
];

export const CATEGORY_ICON_OPTIONS = [
  'utensils',
  'coffee',
  'car',
  'fuel',
  'bike',
  'bag',
  'shirt',
  'receipt',
  'bolt',
  'wifi',
  'smartphone',
  'house',
  'film',
  'gamepad',
  'music',
  'plane',
  'heart',
  'pill',
  'dumbbell',
  'gift',
  'graduation',
  'book',
  'paw',
  'wrench',
  'coins',
  'piggyBank',
  'repeat',
  'sparkles',
  'trendUp',
  'briefcase',
  'laptop',
  'creditCard',
  'arrowDownLeft',
  'percent',
  'tag',
];

export const CATEGORY_COLOR_SWATCHES = [
  '#F97316',
  '#0EA5E9',
  '#EC4899',
  '#8B5CF6',
  '#14B8A6',
  '#6366F1',
  '#EF4444',
  '#D946EF',
  '#06B6D4',
  '#10B981',
  '#F59E0B',
  '#3B82F6',
  '#64748B',
];

const DEFAULT_WALLET_TYPE_ICONS = {
  bank: 'landmark',
  ewallet: 'smartphone',
  cash: 'banknote',
  savings: 'piggyBank',
  investment: 'gem',
};

const DEFAULT_WALLET_TYPE_COLORS = {
  bank: '#2563EB',
  ewallet: '#A855F7',
  cash: '#F59E0B',
  savings: '#10B981',
  investment: '#8B5CF6',
};

function normalizeBrandText(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const BRAND_MATCHERS = [
  ['bidv', ['bidv', 'wallet bidv']],
  ['vcb', ['vcb', 'vietcombank', 'wallet vcb']],
  ['techcombank', ['techcombank', 'tcb', 'techcom', 'tech', 'wallet tcb']],
  ['cake', ['cake', 'cake by vpbank', 'wallet cake']],
  ['momo', ['momo', 'vi momo', 'wallet momo']],
  ['viettel_money', ['viettel money', 'viettelpay', 'viettel money', 'viettel', 'wallet viettel']],
  ['mbbank', ['mb', 'mb bank', 'mbbank', 'quan doi']],
  ['vpbank', ['vpbank', 'vp bank']],
  ['acb', ['acb', 'a chau']],
  ['tpbank', ['tpbank', 'tp bank', 'tien phong']],
  ['vietinbank', ['vietinbank', 'vietin', 'ctg']],
  ['agribank', ['agribank', 'agri']],
  ['sacombank', ['sacombank', 'stb']],
  ['vib', ['vib']],
  ['zalopay', ['zalopay', 'zalo pay']],
  ['shopeepay', ['shopeepay', 'airpay']],
];

export function resolveWalletBrand(wallet) {
  if (!wallet) return null;
  const rawIcon = String(wallet.icon || '').trim();
  if (rawIcon && !rawIcon.startsWith('brand:')) {
    return null;
  }

  const candidates = [
    rawIcon.startsWith('brand:') ? rawIcon.slice(6) : '',
    wallet.id || '',
    wallet.slug || '',
    wallet.name || '',
  ]
    .map(normalizeBrandText)
    .filter(Boolean);

  for (const [brandKey, aliases] of BRAND_MATCHERS) {
    for (const candidate of candidates) {
      if (candidate === brandKey.replace(/_/g, ' ')) return brandKey;
      for (const alias of aliases) {
        if (
          candidate === alias ||
          candidate.split(' ').includes(alias) ||
          (alias.length >= 4 && candidate.includes(alias))
        ) {
          return brandKey;
        }
      }
    }
  }

  return null;
}

function renderBrandSvg(brand, size) {
  switch (brand) {
    case 'bidv':
      return `<svg width="${size}" height="${size}" viewBox="0 0 40 40" aria-hidden="true">
        <rect width="40" height="40" rx="11" fill="#006B68"/>
        <circle cx="30" cy="10" r="4.2" fill="#FACC15"/>
        <circle cx="30" cy="10" r="1.6" fill="#006B68"/>
        <text x="20" y="25.5" text-anchor="middle" fill="#FFFFFF" font-family="Plus Jakarta Sans, Roboto, sans-serif" font-size="11.5" font-weight="900" letter-spacing="0.2">BIDV</text>
      </svg>`;
    case 'cake':
      return `<svg width="${size}" height="${size}" viewBox="0 0 40 40" aria-hidden="true">
        <rect width="40" height="40" rx="11" fill="#EC4899"/>
        <circle cx="31.5" cy="9.5" r="2.6" fill="#FDE047"/>
        <text x="20" y="24.5" text-anchor="middle" fill="#FFFFFF" font-family="Plus Jakarta Sans, Roboto, sans-serif" font-size="11.5" font-weight="900" letter-spacing="0.3">CAKE</text>
      </svg>`;
    case 'vcb':
      return `<svg width="${size}" height="${size}" viewBox="0 0 40 40" aria-hidden="true">
        <rect width="40" height="40" rx="11" fill="#006D3E"/>
        <path d="M26 4h10v10a10 10 0 0 1-10-10Z" fill="#84CC16"/>
        <text x="20" y="25" text-anchor="middle" fill="#FFFFFF" font-family="Plus Jakarta Sans, Roboto, sans-serif" font-size="12" font-weight="900" letter-spacing="0.3">VCB</text>
      </svg>`;
    case 'techcombank':
      return `<svg width="${size}" height="${size}" viewBox="0 0 40 40" aria-hidden="true">
        <rect width="40" height="40" rx="11" fill="#D91E2A"/>
        <path d="M20 7 25 12 20 17 15 12Z" fill="#FFFFFF" opacity="0.92"/>
        <text x="20" y="30" text-anchor="middle" fill="#FFFFFF" font-family="Plus Jakarta Sans, Roboto, sans-serif" font-size="11.5" font-weight="900" letter-spacing="0.4">TCB</text>
      </svg>`;
    case 'momo':
      return `<svg width="${size}" height="${size}" viewBox="0 0 40 40" aria-hidden="true">
        <rect width="40" height="40" rx="11" fill="#A50064"/>
        <text x="20" y="18.5" text-anchor="middle" fill="#FFFFFF" font-family="Plus Jakarta Sans, Roboto, sans-serif" font-size="11.5" font-weight="900">mo</text>
        <text x="20" y="30" text-anchor="middle" fill="#FFFFFF" font-family="Plus Jakarta Sans, Roboto, sans-serif" font-size="11.5" font-weight="900">mo</text>
      </svg>`;
    case 'viettel_money':
      return `<svg width="${size}" height="${size}" viewBox="0 0 40 40" aria-hidden="true">
        <rect width="40" height="40" rx="11" fill="#EE0033"/>
        <path d="M7 11c5-3 21-3 26 0" fill="none" stroke="#FACC15" stroke-width="2.4" stroke-linecap="round"/>
        <text x="20" y="27" text-anchor="middle" fill="#FFFFFF" font-family="Plus Jakarta Sans, Roboto, sans-serif" font-size="12.5" font-weight="900">VT</text>
      </svg>`;
    case 'mbbank':
      return `<svg width="${size}" height="${size}" viewBox="0 0 40 40" aria-hidden="true">
        <rect width="40" height="40" rx="11" fill="#141ED2"/>
        <path d="m20 7 1.6 3.3 3.6.5-2.6 2.5.6 3.6-3.2-1.7-3.2 1.7.6-3.6-2.6-2.5 3.6-.5Z" fill="#EF4444"/>
        <text x="20" y="30" text-anchor="middle" fill="#FFFFFF" font-family="Plus Jakarta Sans, Roboto, sans-serif" font-size="12.5" font-weight="900">MB</text>
      </svg>`;
    case 'vpbank':
      return `<svg width="${size}" height="${size}" viewBox="0 0 40 40" aria-hidden="true">
        <rect width="40" height="40" rx="11" fill="#00884E"/>
        <circle cx="30" cy="10" r="3" fill="#EF4444"/>
        <text x="20" y="25.5" text-anchor="middle" fill="#FFFFFF" font-family="Plus Jakarta Sans, Roboto, sans-serif" font-size="11.5" font-weight="900">VPB</text>
      </svg>`;
    case 'acb':
      return `<svg width="${size}" height="${size}" viewBox="0 0 40 40" aria-hidden="true">
        <rect width="40" height="40" rx="11" fill="#0052A5"/>
        <text x="20" y="24.5" text-anchor="middle" fill="#FFFFFF" font-family="Plus Jakarta Sans, Roboto, sans-serif" font-size="12" font-weight="900" letter-spacing="0.4">ACB</text>
      </svg>`;
    case 'tpbank':
      return `<svg width="${size}" height="${size}" viewBox="0 0 40 40" aria-hidden="true">
        <rect width="40" height="40" rx="11" fill="#5E2D91"/>
        <path d="M27 4h9v9l-9-9Z" fill="#F97316"/>
        <text x="20" y="25" text-anchor="middle" fill="#FFFFFF" font-family="Plus Jakarta Sans, Roboto, sans-serif" font-size="12" font-weight="900">TPB</text>
      </svg>`;
    case 'vietinbank':
      return `<svg width="${size}" height="${size}" viewBox="0 0 40 40" aria-hidden="true">
        <rect width="40" height="40" rx="11" fill="#005BAA"/>
        <path d="M12 12a8 8 0 0 1 16 0" fill="none" stroke="#EF4444" stroke-width="2.6" stroke-linecap="round"/>
        <text x="20" y="27" text-anchor="middle" fill="#FFFFFF" font-family="Plus Jakarta Sans, Roboto, sans-serif" font-size="11.5" font-weight="900">CTG</text>
      </svg>`;
    case 'agribank':
      return `<svg width="${size}" height="${size}" viewBox="0 0 40 40" aria-hidden="true">
        <rect width="40" height="40" rx="11" fill="#AE1C3F"/>
        <text x="20" y="24.5" text-anchor="middle" fill="#FFFFFF" font-family="Plus Jakarta Sans, Roboto, sans-serif" font-size="10.5" font-weight="900">AGRI</text>
      </svg>`;
    case 'sacombank':
      return `<svg width="${size}" height="${size}" viewBox="0 0 40 40" aria-hidden="true">
        <rect width="40" height="40" rx="11" fill="#005DA9"/>
        <text x="20" y="24.5" text-anchor="middle" fill="#FDE047" font-family="Plus Jakarta Sans, Roboto, sans-serif" font-size="12" font-weight="900">STB</text>
      </svg>`;
    case 'vib':
      return `<svg width="${size}" height="${size}" viewBox="0 0 40 40" aria-hidden="true">
        <rect width="40" height="40" rx="11" fill="#003B73"/>
        <circle cx="30" cy="10" r="2.8" fill="#F59E0B"/>
        <text x="20" y="25" text-anchor="middle" fill="#FFFFFF" font-family="Plus Jakarta Sans, Roboto, sans-serif" font-size="12.5" font-weight="900">VIB</text>
      </svg>`;
    case 'zalopay':
      return `<svg width="${size}" height="${size}" viewBox="0 0 40 40" aria-hidden="true">
        <rect width="40" height="40" rx="11" fill="#0068FF"/>
        <text x="20" y="24.5" text-anchor="middle" fill="#FFFFFF" font-family="Plus Jakarta Sans, Roboto, sans-serif" font-size="10.5" font-weight="900">ZPay</text>
      </svg>`;
    case 'shopeepay':
      return `<svg width="${size}" height="${size}" viewBox="0 0 40 40" aria-hidden="true">
        <rect width="40" height="40" rx="11" fill="#EE4D2D"/>
        <text x="20" y="24.5" text-anchor="middle" fill="#FFFFFF" font-family="Plus Jakarta Sans, Roboto, sans-serif" font-size="10.5" font-weight="900">SPay</text>
      </svg>`;
    default:
      return '';
  }
}

/**
 * Render a branded bank/e-wallet icon badge or a tinted squircle icon for generic wallets.
 * @param {object|null} wallet
 * @param {number} [size=40]
 * @returns {string}
 */
export function renderWalletIcon(wallet, size = 40) {
  const brand = resolveWalletBrand(wallet);
  const radius = Math.max(4, Math.round(size * 0.275));
  if (brand) {
    return `<span class="wallet-brand-icon" data-brand="${brand}" style="width:${size}px;height:${size}px;border-radius:${radius}px;">${renderBrandSvg(brand, size)}</span>`;
  }

  const typeKey = wallet?.type || 'wallet';
  const color = wallet?.color || DEFAULT_WALLET_TYPE_COLORS[typeKey] || '#0EA5E9';
  const iconName = (wallet?.icon && !wallet.icon.startsWith('brand:') ? wallet.icon : null) || DEFAULT_WALLET_TYPE_ICONS[typeKey] || 'wallet';
  const iconSize = Math.max(11, Math.round(size * 0.54));

  return `<span class="wallet-brand-icon is-generic" style="width:${size}px;height:${size}px;border-radius:${radius}px;background:${color}22;color:${color};border:1px solid ${color}33;">${icon(iconName, iconSize)}</span>`;
}

/**
 * Render a colorful tonal category icon badge.
 * @param {object|null} category
 * @param {number} [size=36]
 * @param {string|null} [overrideIconName]
 * @returns {string}
 */
export function renderCategoryIcon(category, size = 36, overrideIconName = null) {
  const color = category?.color || '#64748B';
  const iconName = overrideIconName || category?.icon || 'tag';
  const iconSize = Math.max(11, Math.round(size * 0.52));
  return `<span class="cat-badge-icon" style="width:${size}px;height:${size}px;background:${color}22;color:${color};border:1px solid ${color}30;">${icon(iconName, iconSize)}</span>`;
}

/**
 * Render a tonal transfer icon badge.
 * @param {number} [size=36]
 * @returns {string}
 */
export function renderTransferIcon(size = 36) {
  const iconSize = Math.max(12, Math.round(size * 0.52));
  return `<span class="cat-badge-icon is-transfer" style="width:${size}px;height:${size}px;">${icon('arrows', iconSize)}</span>`;
}
