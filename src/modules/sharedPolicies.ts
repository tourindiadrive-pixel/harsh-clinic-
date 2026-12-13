/**
 * Shared booking, slot capacity, money (integer paise), UTC/Asia-Kolkata dates,
 * and Cashfree reference policies. Imported across modules—never duplicated.
 */

export const BUSINESS_TIMEZONE = 'Asia/Kolkata' as const;

export type PaiseAmount = number;

export interface PriceTaxSnapshot {
  currency: 'INR';
  subtotalPaise: PaiseAmount;
  discountPaise: PaiseAmount;
  taxPaise: PaiseAmount;
  totalPaise: PaiseAmount;
  taxRateBasisPoints: number;
  taxConfigurationVerified: boolean;
  capturedAtUtcIso: string;
}

export interface SlotCapacityAllocation {
  windowMinutes: 30;
  averageVisitMinutes: number;
  capacityPerWindow: number;
  requiresExplicitMultiWindow: boolean;
}

const KOLKATA_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: BUSINESS_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const KOLKATA_DATETIME_FORMATTER = new Intl.DateTimeFormat('en-IN', {
  timeZone: BUSINESS_TIMEZONE,
  year: 'numeric',
  month: 'short',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const INR_DECIMAL_FORMATTER = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const INR_WHOLE_FORMATTER = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

const CASHFREE_PG_REF_REGEX = /^PG\d{6}_[0-9A-F]{12}$/;

export function toUtcIso(date: Date = new Date()): string {
  return date.toISOString();
}

export function toKolkataBusinessDate(utcInput: string | Date): string {
  const date = typeof utcInput === 'string' ? new Date(utcInput) : utcInput;
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid UTC date input: ${String(utcInput)}`);
  }
  return KOLKATA_DATE_FORMATTER.format(date);
}

export function getKolkataCompactDateYYMMDD(utcInput: string | Date = new Date()): string {
  const yyyyMmDd = toKolkataBusinessDate(utcInput);
  return yyyyMmDd.slice(2, 4) + yyyyMmDd.slice(5, 7) + yyyyMmDd.slice(8, 10);
}

export function formatKolkataDateTime(utcInput: string | Date): string {
  const date = typeof utcInput === 'string' ? new Date(utcInput) : utcInput;
  if (Number.isNaN(date.getTime())) {
    return 'Invalid Date';
  }
  return `${KOLKATA_DATETIME_FORMATTER.format(date)} IST`;
}

export function computeSlotCapacity(averageVisitMinutes: number): SlotCapacityAllocation {
  if (!Number.isFinite(averageVisitMinutes) || averageVisitMinutes <= 0) {
    throw new Error('averageVisitMinutes must be a positive number.');
  }
  if (averageVisitMinutes > 30) {
    return {
      windowMinutes: 30,
      averageVisitMinutes,
      capacityPerWindow: 1,
      requiresExplicitMultiWindow: true,
    };
  }
  return {
    windowMinutes: 30,
    averageVisitMinutes,
    capacityPerWindow: Math.floor(30 / averageVisitMinutes),
    requiresExplicitMultiWindow: false,
  };
}

export function assertIntegerPaise(value: number, fieldName = 'amountPaise'): PaiseAmount {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${fieldName} must be a non-negative safe integer in paise.`);
  }
  return value;
}

export function rupeesToPaise(rupees: number): PaiseAmount {
  if (!Number.isFinite(rupees) || rupees < 0) {
    throw new Error('Rupee amount must be a finite non-negative number.');
  }
  return Math.round(rupees * 100);
}

export function formatInrFromPaise(
  paise: PaiseAmount,
  options: { includeDecimals?: boolean } = {}
): string {
  const safePaise = assertIntegerPaise(paise, 'paise');
  const rupees = safePaise / 100;
  const includeDecimals = options.includeDecimals ?? safePaise % 100 !== 0;
  return includeDecimals
    ? INR_DECIMAL_FORMATTER.format(rupees)
    : INR_WHOLE_FORMATTER.format(rupees);
}

export function computePercentagePaise(
  totalPaise: PaiseAmount,
  percentage: 30 | 100
): PaiseAmount {
  const safeTotal = assertIntegerPaise(totalPaise, 'totalPaise');
  if (percentage === 100) return safeTotal;
  return Math.round((safeTotal * 30) / 100);
}

export function isCashfreeStandardReference(reference: string): boolean {
  return CASHFREE_PG_REF_REGEX.test(reference);
}

export function isValidOrLegacyPaymentReference(reference: string): boolean {
  if (isCashfreeStandardReference(reference)) return true;
  return typeof reference === 'string' && reference.trim().length >= 4 && reference.trim().length <= 64;
}

export function generateCashfreeReference(utcDate: Date = new Date()): string {
  const yymmdd = getKolkataCompactDateYYMMDD(utcDate);
  const bytes = new Uint8Array(6);
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
  return `PG${yymmdd}_${hex}`;
}

// Example booking windows are relative to the clinic's business date, not the device timezone.
export function upcomingClinicDates(now = Date.now()) {
  return [1, 2, 3].map(days => {
    const datePrefix = toKolkataBusinessDate(new Date(now + days * 86_400_000));
    return { datePrefix, label: days === 1 ? `${datePrefix} (Tomorrow)` : datePrefix };
  });
}

export function indianMobile(value: string) {
  const digits = value.trim().replace(/^\+91[ -]?/, '').replace(/[ -]/g, '');
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}
