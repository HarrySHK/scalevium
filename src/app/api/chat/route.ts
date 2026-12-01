import { NextResponse } from "next/server";
import { buildChatSystemPrompt } from "@/lib/chatKnowledge";
import { checkRateLimit, getClientIp } from "@/lib/rateLimit";
import { CONTACT_EMAIL } from "@/lib/site";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_CHARS = 40_000;
const MAX_MESSAGES = 12;
const MAX_USER_CHARS = 1000;
const MAX_ASSISTANT_CHARS = 2500;
const MAX_OUTPUT_TOKENS = 700;
const UPSTREAM_TIMEOUT_MS = 60_000;

const RATE_LIMIT_REQUESTS = 20;
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;

type ChatRole = "user" | "assistant";
type ChatMessage = { role: ChatRole; content: string };

const ALLOWED_HOSTS = new Set(["scalevium.com", "www.scalevium.com"]);

/* ---------- Model providers ---------- */

/** Fields we read from any provider's streaming events. */
type StreamEvent = {
  type?: string;
  delta?: unknown;
  error?: unknown;
  choices?: { delta?: { content?: unknown } }[];
};

type ProviderId = "groq" | "gemini" | "grok";

type ChatProvider = {
  id: ProviderId;
  /** Used in server logs only. Visitors are never told which provider answered. */
  label: string;
  url: string;
  apiKey: string;
  buildPayload: (system: string, messages: ChatMessage[]) => Record<string, unknown>;
  /** Returns visible answer text from one streaming event (reasoning is never returned). */
  extractText: (event: StreamEvent) => string | null;
  isError: (event: StreamEvent) => boolean;
};

function trimBase(value: string | undefined, fallback: string): string {
  return (value?.trim() || fallback).replace(/\/+$/, "");
}

/** Chat-completions text extraction, shared by Groq and Gemini (both are OpenAI-compatible). */
const extractChatCompletionText = (event: StreamEvent): string | null => {
  const text = event.choices?.[0]?.delta?.content;
  return typeof text === "string" && text ? text : null;
};

/** Groq (free plan with daily and per-minute token limits). */
function groqProvider(apiKey: string): ChatProvider {
  const base = trimBase(process.env.GROQ_BASE_URL, "https://api.groq.com/openai/v1");
  const model = process.env.GROQ_MODEL?.trim() || "openai/gpt-oss-120b";

  return {
    id: "groq",
    label: "Groq",
    url: `${base}/chat/completions`,
    apiKey,
    buildPayload: (system, messages) => ({
      model,
      messages: [{ role: "system", content: system }, ...messages],
      stream: true,
      temperature: 0.4,
      max_completion_tokens: MAX_OUTPUT_TOKENS,
      // Keeps hidden reasoning short so answers stay fast and use fewer tokens of the free quota.
      reasoning_effort: "low",
    }),
    extractText: extractChatCompletionText,
    isError: (event) => Boolean(event.error),
  };
}

/** Google Gemini (free tier) via its OpenAI-compatible chat/completions endpoint. */
function geminiProvider(apiKey: string): ChatProvider {
  const base = trimBase(process.env.GEMINI_BASE_URL, "https://generativelanguage.googleapis.com/v1beta/openai");
  const model = process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite";

  return {
    id: "gemini",
    label: "Gemini",
    url: `${base}/chat/completions`,
    apiKey,
    buildPayload: (system, messages) => ({
      model,
      messages: [{ role: "system", content: system }, ...messages],
      stream: true,
      temperature: 0.4,
      max_tokens: MAX_OUTPUT_TOKENS,
    }),
    extractText: extractChatCompletionText,
    isError: (event) => Boolean(event.error),
  };
}

/** xAI Grok via the Responses API (paid; needs prepaid credits). Only used when chosen explicitly. */
function grokProvider(apiKey: string): ChatProvider {
  const base = trimBase(process.env.XAI_BASE_URL, "https://api.x.ai/v1");
  const model = process.env.XAI_MODEL?.trim() || "grok-4.7";
  const reasoningEffort = process.env.XAI_REASONING_EFFORT?.trim();

  return {
    id: "grok",
    label: "Grok",
    url: `${base}/responses`,
    apiKey,
    buildPayload: (system, messages) => {
      const payload: Record<string, unknown> = {
        model,
        input: [{ role: "system", content: system }, ...messages],
        stream: true,
        store: false,
        temperature: 0.4,
        max_output_tokens: MAX_OUTPUT_TOKENS,
      };
      if (reasoningEffort) payload.reasoning = { effort: reasoningEffort };
      return payload;
    },
    extractText: (event) =>
      event.type === "response.output_text.delta" && typeof event.delta === "string" && event.delta
        ? event.delta
        : null,
    isError: (event) => event.type === "response.failed" || event.type === "error",
  };
}

/**
 * Providers to try, in order. The first one that answers wins; if it is rate-limited
 * or unreachable, the next one is used automatically.
 *
 * - Default: Groq, then Gemini (Gemini is the fallback when Groq is out of quota).
 * - CHAT_PROVIDER=gemini: Gemini first, then Groq.
 * - CHAT_PROVIDER=grok: Grok only. It is paid, so it is never used as an automatic fallback.
 *
 * A provider is only included when its API key is set.
 */
function resolveProviders(): ChatProvider[] {
  const requested = process.env.CHAT_PROVIDER?.trim().toLowerCase();
  const keys: Record<ProviderId, string | undefined> = {
    groq: process.env.GROQ_API_KEY?.trim(),
    gemini: process.env.GEMINI_API_KEY?.trim(),
    grok: process.env.XAI_API_KEY?.trim(),
  };
  const build = (id: ProviderId): ChatProvider | null => {
    const key = keys[id];
    if (!key) return null;
    if (id === "groq") return groqProvider(key);
    if (id === "gemini") return geminiProvider(key);
    return grokProvider(key);
  };

  let order: ProviderId[];
  if (requested === "grok" || requested === "xai") order = ["grok"];
  else if (requested === "gemini") order = ["gemini", "groq"];
  else {
    if (requested && requested !== "groq") {
      console.warn(`[chat] Unknown CHAT_PROVIDER "${requested}". Use "groq", "gemini" or "grok". Using the default order.`);
    }
    order = ["groq", "gemini"];
  }

  const providers = order.map(build).filter((p): p is ChatProvider => p !== null);
  if (!providers.length) {
    console.error("[chat] No model API key is set. Add GROQ_API_KEY, GEMINI_API_KEY or XAI_API_KEY.");
  }
  return providers;
}

/* ---------- Request helpers ---------- */

function json(error: string, status: number, extraHeaders?: Record<string, string>) {
  return NextResponse.json({ error }, { status, headers: { "Cache-Control": "no-store", ...extraHeaders } });
}

/** Blocks browser requests that originate from another website. Non-browser clients send no Origin. */
function isAllowedOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;

  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    return false;
  }

  const requestHosts = [request.headers.get("host"), request.headers.get("x-forwarded-host")]
    .filter((h): h is string => Boolean(h))
    .map((h) => h.split(",")[0].trim());

  return requestHosts.includes(originHost) || ALLOWED_HOSTS.has(originHost);
}

function parseMessages(raw: unknown): ChatMessage[] | null {
  if (!Array.isArray(raw)) return null;

  const cleaned: ChatMessage[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") return null;
    const { role, content } = item as { role?: unknown; content?: unknown };
    if ((role !== "user" && role !== "assistant") || typeof content !== "string") return null;

    const limit = role === "user" ? MAX_USER_CHARS : MAX_ASSISTANT_CHARS;
    const text = content.trim().slice(0, limit);
    if (text) cleaned.push({ role, content: text });
  }

  const recent = cleaned.slice(-MAX_MESSAGES);
  while (recent.length && recent[0].role !== "user") recent.shift();

  if (!recent.length || recent[recent.length - 1].role !== "user") return null;
  return recent;
}

export async function POST(request: Request) {
  if (!isAllowedOrigin(request)) {
    return json("Forbidden.", 403);
  }

  const providers = resolveProviders();
  if (!providers.length) {
    return json(`The assistant isn't available right now. Please email ${CONTACT_EMAIL}.`, 503);
  }

  const limited = checkRateLimit(`chat:${getClientIp(request)}`, RATE_LIMIT_REQUESTS, RATE_LIMIT_WINDOW_MS);
  if (!limited.ok) {
    return json("You've sent a lot of messages in a short time. Please wait a few minutes and try again.", 429, {
      "Retry-After": String(limited.retryAfterSeconds),
    });
  }

  let rawBody: string;
  try {
    rawBody = await request.text();
  } catch {
    return json("Invalid request.", 400);
  }
  if (rawBody.length > MAX_BODY_CHARS) {
    return json("Request is too large.", 413);
  }

  let body: { messages?: unknown };
  try {
    body = JSON.parse(rawBody);
  } catch {
    return json("Invalid JSON body.", 400);
  }

  const messages = parseMessages(body?.messages);
  if (!messages) {
    return json("Please send a message to start the conversation.", 400);
  }

  const system = buildChatSystemPrompt();

  const abort = new AbortController();
  const onClientAbort = () => abort.abort();
  request.signal.addEventListener("abort", onClientAbort);
  const timeout = setTimeout(() => abort.abort(), UPSTREAM_TIMEOUT_MS);
  const cleanup = () => {
    clearTimeout(timeout);
    request.signal.removeEventListener("abort", onClientAbort);
  };

  // Try each provider in order. Nothing has been sent to the visitor yet, so switching is invisible.
  let upstream: Response | null = null;
  let provider: ChatProvider | null = null;
  let lastStatus: number | null = null;

  for (const candidate of providers) {
    try {
      const res = await fetch(candidate.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${candidate.apiKey}`,
          Accept: "text/event-stream",
        },
        body: JSON.stringify(candidate.buildPayload(system, messages)),
        signal: abort.signal,
        cache: "no-store",
      });

      if (res.ok && res.body) {
        upstream = res;
        provider = candidate;
        break;
      }

      lastStatus = res.status;
      const detail = await res.text().catch(() => "");
      console.error(`[chat] ${candidate.label} returned ${res.status}; trying next provider:`, detail.slice(0, 300));
    } catch (err) {
      if (abort.signal.aborted) break;
      console.error(`[chat] Could not reach ${candidate.label}; trying next provider:`, err instanceof Error ? err.message : err);
    }
  }

  if (!upstream || !provider) {
    cleanup();
    // Only show "busy" when every provider is out of quota.
    if (lastStatus === 429) {
      return json("The assistant is busy right now. Please try again in a moment.", 503);
    }
    return json(`The assistant is unavailable right now. Please try again or email ${CONTACT_EMAIL}.`, 502);
  }

  const activeProvider = provider;
  const reader = upstream.body!.getReader();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let buffer = "";

      const handleLine = (line: string) => {
        if (!line.startsWith("data:")) return;
        const data = line.slice(5).trim();
        if (!data || data === "[DONE]") return;

        let event: StreamEvent;
        try {
          event = JSON.parse(data);
        } catch {
          return;
        }

        if (activeProvider.isError(event)) {
          console.error(`[chat] ${activeProvider.label} stream reported an error:`, JSON.stringify(event).slice(0, 500));
          return;
        }

        const text = activeProvider.extractText(event);
        if (text) {
          try {
            controller.enqueue(encoder.encode(text));
          } catch {
            /* client disconnected */
          }
        }
      };

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          let newline: number;
          while ((newline = buffer.indexOf("\n")) >= 0) {
            handleLine(buffer.slice(0, newline).trimEnd());
            buffer = buffer.slice(newline + 1);
          }
        }
        buffer += decoder.decode();
        if (buffer.trim()) handleLine(buffer.trim());
      } catch (err) {
        if (!abort.signal.aborted) {
          console.error("[chat] Stream interrupted:", err instanceof Error ? err.message : err);
        }
      } finally {
        cleanup();
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      }
    },
    cancel() {
      abort.abort();
      cleanup();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}

export function GET() {
  return NextResponse.json({ error: "Method not allowed." }, { status: 405, headers: { Allow: "POST" } });
}
