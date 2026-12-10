import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

const SUPPORTED_CURRENCIES = ["PKR", "USD", "AED", "SAR", "EUR", "GBP"];
const BASE_CURRENCY = "USD";

// In-memory cache for exchange rates (5 minutes)
let rateCache: { rates: Record<string, number>; timestamp: number } | null = null;
const CACHE_DURATION = 5 * 60 * 1000; // 5 minutes

async function fetchLiveRates(): Promise<Record<string, number>> {
  // Try multiple free APIs with fallback
  const apis = [
    `https://api.exchangerate.host/latest?base=${BASE_CURRENCY}`,
    `https://open.er-api.com/v6/latest/${BASE_CURRENCY}`,
    `https://api.frankfurter.dev/v1/latest?base=${BASE_CURRENCY}`,
  ];

  for (const apiUrl of apis) {
    try {
      const response = await fetch(apiUrl, { 
        next: { revalidate: 300 },
        headers: { 'Accept': 'application/json' }
      });
      
      if (!response.ok) continue;
      
      const data = await response.json();
      
      // Handle different API response formats
      let rates: Record<string, number> = {};
      if (data.rates) {
        rates = data.rates;
      } else if (data.data) {
        rates = data.data;
      }
      
      // Ensure all supported currencies are present
      const filteredRates: Record<string, number> = {};
      for (const currency of SUPPORTED_CURRENCIES) {
        if (currency === BASE_CURRENCY) {
          filteredRates[currency] = 1;
        } else if (rates[currency]) {
          filteredRates[currency] = rates[currency];
        }
      }
      
      // Verify we have all required currencies
      if (Object.keys(filteredRates).length === SUPPORTED_CURRENCIES.length) {
        return filteredRates;
      }
    } catch (error) {
      console.warn(`Failed to fetch from ${apiUrl}:`, error);
      continue;
    }
  }
  
  // Fallback to static rates if all APIs fail
  return getFallbackRates();
}

function getFallbackRates(): Record<string, number> {
  // Approximate rates as of 2024 (used when APIs are unavailable)
  return {
    PKR: 278.50,
    USD: 1.00,
    AED: 3.67,
    SAR: 3.75,
    EUR: 0.92,
    GBP: 0.79,
  };
}

async function getCachedRates(): Promise<Record<string, number>> {
  const now = Date.now();
  
  if (rateCache && (now - rateCache.timestamp) < CACHE_DURATION) {
    return rateCache.rates;
  }
  
  const rates = await fetchLiveRates();
  rateCache = { rates, timestamp: now };
  return rates;
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const action = searchParams.get("action") || "rates";
    const from = searchParams.get("from") || "USD";
    const to = searchParams.get("to");
    const amount = parseFloat(searchParams.get("amount") || "1");
    const date = searchParams.get("date"); // For historical rates
    
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    switch (action) {
      case "rates": {
        const rates = await getCachedRates();
        return NextResponse.json({
          base: BASE_CURRENCY,
          rates,
          timestamp: rateCache?.timestamp || Date.now(),
          supported: SUPPORTED_CURRENCIES,
        });
      }
      
      case "convert": {
        if (!to) {
          return NextResponse.json({ error: "Target currency required" }, { status: 400 });
        }
        
        const rates = await getCachedRates();
        const fromRate = rates[from] || 1;
        const toRate = rates[to] || 1;
        const convertedAmount = (amount / fromRate) * toRate;
        
        return NextResponse.json({
          from,
          to,
          amount,
          converted: convertedAmount,
          rate: toRate / fromRate,
          timestamp: rateCache?.timestamp || Date.now(),
        });
      }
      
      case "historical": {
        // For historical rates, we store snapshots in the database
        // This is used for invoice historical rate locking
        if (!date) {
          return NextResponse.json({ error: "Date required for historical rates" }, { status: 400 });
        }
        
        // Check if we have a stored snapshot for this date
        const { data: snapshot } = await supabase
          .from("currency_rate_snapshots")
          .select("*")
          .eq("rate_date", date)
          .eq("base_currency", BASE_CURRENCY)
          .maybeSingle();
        
        if (snapshot) {
          return NextResponse.json({
            date,
            base: BASE_CURRENCY,
            rates: snapshot.rates,
            source: "database",
          });
        }
        
        // Fetch historical from API
        try {
          const response = await fetch(
            `https://api.exchangerate.host/${date}?base=${BASE_CURRENCY}`,
            { next: { revalidate: 86400 } }
          );
          
          if (response.ok) {
            const data = await response.json();
            if (data.rates) {
              const rates: Record<string, number> = {};
              for (const currency of SUPPORTED_CURRENCIES) {
                if (currency === BASE_CURRENCY) {
                  rates[currency] = 1;
                } else if (data.rates[currency]) {
                  rates[currency] = data.rates[currency];
                }
              }
              
              // Store snapshot for future use
              await supabase
                .from("currency_rate_snapshots")
                .upsert({
                  base_currency: BASE_CURRENCY,
                  rate_date: date,
                  rates,
                  created_at: new Date().toISOString(),
                });
              
              return NextResponse.json({
                date,
                base: BASE_CURRENCY,
                rates,
                source: "api",
              });
            }
          }
        } catch (error) {
          console.warn("Historical rate fetch failed:", error);
        }
        
        // Fallback to current rates
        const currentRates = await getCachedRates();
        return NextResponse.json({
          date,
          base: BASE_CURRENCY,
          rates: currentRates,
          source: "fallback_current",
          warning: "Historical rate not available, using current rates",
        });
      }
      
      case "snapshot": {
        // Manually create a rate snapshot (admin use)
        const { data: { user } } = await supabase.auth.getUser();
        const { data: profile } = await supabase
          .from("profiles")
          .select("role")
          .eq("id", user?.id)
          .single();
        
        if (profile?.role !== "admin") {
          return NextResponse.json({ error: "Admin only" }, { status: 403 });
        }
        
        const rates = await getCachedRates();
        const today = new Date().toISOString().split("T")[0];
        
        const { data, error } = await supabase
          .from("currency_rate_snapshots")
          .upsert({
            base_currency: BASE_CURRENCY,
            rate_date: today,
            rates,
            created_at: new Date().toISOString(),
          })
          .select()
          .single();
        
        if (error) throw error;
        
        return NextResponse.json({ 
          success: true, 
          snapshot: data,
          message: `Rate snapshot created for ${today}` 
        });
      }
      
      default:
        return NextResponse.json({ error: "Invalid action" }, { status: 400 });
    }
  } catch (error: any) {
    console.error("Currency API error:", error);
    return NextResponse.json({ error: error.message || "Failed to process request" }, { status: 500 });
  }
}