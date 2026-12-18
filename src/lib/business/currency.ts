export type SupportedCurrency = "PKR" | "USD" | "AED" | "SAR" | "EUR" | "GBP";

export const CURRENCY_CONFIG: Record<SupportedCurrency, {
  code: string;
  symbol: string;
  locale: string;
  rtl?: boolean;
}> = {
  PKR: { code: "PKR", symbol: "PKR", locale: "en-PK" },
  USD: { code: "USD", symbol: "$", locale: "en-US" },
  AED: { code: "AED", symbol: "AED", locale: "ar-AE", rtl: true },
  SAR: { code: "SAR", symbol: "SAR", locale: "ar-SA", rtl: true },
  EUR: { code: "EUR", symbol: "EUR", locale: "de-DE" },
  GBP: { code: "GBP", symbol: "GBP", locale: "en-GB" },
};

export function formatCurrency(amount: number, currency: SupportedCurrency = "PKR"): string {
  const config = CURRENCY_CONFIG[currency] || CURRENCY_CONFIG.PKR;
  const formatted = amount.toLocaleString(config.locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    useGrouping: true,
  });
  return `${config.code} ${formatted}`;
}

export function formatCurrencyCompact(amount: number, currency: SupportedCurrency = "PKR"): string {
  const config = CURRENCY_CONFIG[currency] || CURRENCY_CONFIG.PKR;
  const formatted = amount.toLocaleString(config.locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    useGrouping: true,
  });
  return `${config.symbol} ${formatted}`;
}

export function getCurrencyLocale(currency: SupportedCurrency = "PKR"): string {
  return CURRENCY_CONFIG[currency]?.locale || CURRENCY_CONFIG.PKR.locale;
}

export function isRTLCurrency(currency: SupportedCurrency = "PKR"): boolean {
  return CURRENCY_CONFIG[currency]?.rtl === true;
}