export const PRECURE_COLORS = {
  navy: '#082447',
  navyHover: '#0D3466',
  navyDeep: '#051933',
  gold: '#C99A38',
  /** Darkened gold ink for small text on #F9F7F1 / #FFFFFF to guarantee >= 4.5:1 WCAG AA contrast */
  goldAccessibleInk: '#7A5912',
  ivory: '#F9F7F1',
  ivorySurface: '#F3EFE4',
  white: '#FFFFFF',
  inkPrimary: '#082447',
  inkSecondary: '#334E68',
  inkMuted: '#4A5D75',
  borderHairline: '#E2DDD0',
  borderNavySubtle: 'rgba(8, 36, 71, 0.14)',
  semantic: {
    successInk: '#14532D',
    successSurface: '#ECFDF5',
    successBorder: '#A7F3D0',
    warningInk: '#78350F',
    warningSurface: '#FFFBEB',
    warningBorder: '#FDE68A',
    dangerInk: '#7F1D1D',
    dangerSurface: '#FEF2F2',
    dangerBorder: '#FECACA',
  },
} as const;

export const PRECURE_TYPOGRAPHY = {
  displayFont: '"Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif',
  bodyFont: '"Public Sans", ui-sans-serif, system-ui, sans-serif',
  monoFont: '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace',
  scale: {
    heroDesktop: 'clamp(2rem, 3.6vw, 2.5rem)', // 32px -> 40px
    sectionHeading: 'clamp(1.5rem, 2.4vw, 2.25rem)', // 24px -> 36px
    bodyBase: '1rem', // 16px
    metaSmall: '0.8125rem', // 13px
  },
} as const;

export const PRECURE_SPACING = {
  unitPx: 4,
  scale: {
    xs: '4px',
    sm: '8px',
    md: '16px',
    lg: '24px',
    xl: '32px',
    sectionDesktop: '64px',
    sectionMobile: '40px',
  },
} as const;

export const PRECURE_RADII = {
  control: '12px',
  card: '16px',
  innerNested: '12px',
} as const;

export const PRECURE_SHADOWS = {
  subtle: '0 1px 3px rgba(8, 36, 71, 0.06), 0 1px 2px rgba(8, 36, 71, 0.04)',
  elevated: '0 10px 28px -6px rgba(8, 36, 71, 0.10), 0 4px 10px -4px rgba(8, 36, 71, 0.05)',
} as const;

function parseHexChannel(hex: string, offset: number): number {
  const val = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
  return val <= 0.03928 ? val / 12.92 : ((val + 0.055) / 1.055) ** 2.4;
}

export function getRelativeLuminance(hexColor: string): number {
  const normalized = hexColor.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(normalized)) {
    throw new Error(`Invalid 6-digit hex color: ${hexColor}`);
  }
  const r = parseHexChannel(normalized, 0);
  const g = parseHexChannel(normalized, 2);
  const b = parseHexChannel(normalized, 4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function getContrastRatio(foregroundHex: string, backgroundHex: string): number {
  const l1 = getRelativeLuminance(foregroundHex);
  const l2 = getRelativeLuminance(backgroundHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return Number(((lighter + 0.05) / (darker + 0.05)).toFixed(2));
}

export function verifyWcagAaContrast(
  foregroundHex: string,
  backgroundHex: string,
  isLargeText = false
): { ratio: number; passesAa: boolean; requiredMinimum: number } {
  const ratio = getContrastRatio(foregroundHex, backgroundHex);
  const requiredMinimum = isLargeText ? 3.0 : 4.5;
  return {
    ratio,
    passesAa: ratio >= requiredMinimum,
    requiredMinimum,
  };
}

export interface FloatingWhatsAppVisibilityInput {
  viewMode: 'public' | 'workspace';
  isBookingOrCheckoutOpen: boolean;
  isMobileNavOpen: boolean;
  isContactFormActive: boolean;
  isAnyModalOpen: boolean;
}

/**
 * Floating WhatsApp control is hidden whenever it would obstruct forms,
 * checkout, mobile navigation, modals, or clinical/operations workspace screens.
 */
export function shouldShowFloatingWhatsApp(input: FloatingWhatsAppVisibilityInput): boolean {
  if (input.viewMode !== 'public') return false;
  if (input.isBookingOrCheckoutOpen) return false;
  if (input.isMobileNavOpen) return false;
  if (input.isContactFormActive) return false;
  if (input.isAnyModalOpen) return false;
  return true;
}
