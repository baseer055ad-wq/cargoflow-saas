import "server-only";

/**
 * Provider-independent LLM abstraction.
 *
 * DESIGN CONSTRAINTS (hard requirements from the AI master upgrade):
 *  - The system MUST be fully functional with NO LLM provider configured.
 *    Every capability has a deterministic, rule-based implementation; the
 *    optional provider only improves fuzzy field extraction quality.
 *  - No paid subscriptions or credits may be started autonomously. Providers
 *    are configured ONLY through server-side environment variables. If none
 *    are configured, `isProviderConfigured()` returns false and callers use
 *    the deterministic path.
 *  - Credentials never leave the server. Client code only ever talks to
 *    /api/ai/* routes.
 *  - Genuine customer documents are NOT sent to any external provider unless
 *    the workspace explicitly opts in (flag `max_llm_tokens_per_day` > 0 AND
 *    a provider is configured). Tests use synthetic documents only.
 *
 * Supported provider wire format: OpenAI-compatible /chat/completions
 * (works with any self-hosted or open-weight model server exposing that API,
 * e.g. llama.cpp server, vLLM, Ollama's OpenAI-compatible endpoint).
 */

export interface LlmMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface LlmRequest {
  messages: LlmMessage[];
  maxTokens?: number;
  temperature?: number;
}

export interface LlmResponse {
  text: string;
  tokensIn: number;
  tokensOut: number;
  provider: string;
  model: string;
}

export interface LlmProviderConfig {
  provider: string;
  baseUrl: string;
  apiKey: string;
  model: string;
}

/**
 * Reads provider config from the server environment. Returns null when no
 * provider is configured (the normal, deterministic-only mode).
 */
export function getProviderConfig(): LlmProviderConfig | null {
  const baseUrl = process.env.AI_LLM_BASE_URL?.trim();
  const apiKey = process.env.AI_LLM_API_KEY?.trim();
  const model = process.env.AI_LLM_MODEL?.trim() || "local-model";
  const provider = process.env.AI_LLM_PROVIDER?.trim() || "openai-compatible";
  if (!baseUrl || !apiKey) return null;
  return { provider, baseUrl: baseUrl.replace(/\/+$/, ""), apiKey, model };
}

export function isProviderConfigured(): boolean {
  return getProviderConfig() !== null;
}

/**
 * Calls an OpenAI-compatible chat completions endpoint.
 * Never throws for expected provider failures — returns null and lets the
 * caller fall back to deterministic extraction.
 */
export async function callLlm(request: LlmRequest): Promise<LlmResponse | null> {
  const config = getProviderConfig();
  if (!config) return null;

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 60_000);
    const res = await fetch(`${config.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        messages: request.messages,
        max_tokens: request.maxTokens ?? 1024,
        temperature: request.temperature ?? 0,
        stream: false,
      }),
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (!res.ok) return null;
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const text = json.choices?.[0]?.message?.content;
    if (typeof text !== "string" || text.length === 0) return null;
    return {
      text,
      tokensIn: json.usage?.prompt_tokens ?? 0,
      tokensOut: json.usage?.completion_tokens ?? 0,
      provider: config.provider,
      model: config.model,
    };
  } catch {
    return null;
  }
}
