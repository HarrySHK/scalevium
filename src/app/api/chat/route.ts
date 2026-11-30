import { NextResponse } from "next/server";
import { buildChatSystemPrompt } from "@/lib/chatKnowledge";
import { checkRateLimit, getClientIp } from "@/lib/rateLimit";
import { CONTACT_EMAIL } from "@/lib/site";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DEFAULT_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai";
const DEFAULT_MODEL = "gemini-3.5-flash-lite";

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

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    console.error("[chat] GEMINI_API_KEY is not set.");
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

  const baseUrl = (process.env.GEMINI_BASE_URL?.trim() || DEFAULT_BASE_URL).replace(/\/+$/, "");
  const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_MODEL;

  const payload = {
    model,
    messages: [{ role: "system", content: buildChatSystemPrompt() }, ...messages],
    stream: true,
    temperature: 0.4,
    max_tokens: MAX_OUTPUT_TOKENS,
  };

  const abort = new AbortController();
  const onClientAbort = () => abort.abort();
  request.signal.addEventListener("abort", onClientAbort);
  const timeout = setTimeout(() => abort.abort(), UPSTREAM_TIMEOUT_MS);
  const cleanup = () => {
    clearTimeout(timeout);
    request.signal.removeEventListener("abort", onClientAbort);
  };

  let upstream: Response;
  try {
    upstream = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
        Accept: "text/event-stream",
      },
      body: JSON.stringify(payload),
      signal: abort.signal,
      cache: "no-store",
    });
  } catch (err) {
    cleanup();
    console.error("[chat] Could not reach the model API:", err instanceof Error ? err.message : err);
    return json(`The assistant is unavailable right now. Please try again or email ${CONTACT_EMAIL}.`, 502);
  }

  if (!upstream.ok || !upstream.body) {
    cleanup();
    const detail = await upstream.text().catch(() => "");
    console.error(`[chat] Model API returned ${upstream.status}:`, detail.slice(0, 500));
    if (upstream.status === 429) {
      return json("The assistant is busy right now. Please try again in a moment.", 503);
    }
    return json(`The assistant is unavailable right now. Please try again or email ${CONTACT_EMAIL}.`, 502);
  }

  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let buffer = "";

      const handleLine = (line: string) => {
        if (!line.startsWith("data:")) return;
        const data = line.slice(5).trim();
        if (!data || data === "[DONE]") return;

        let event: {
          choices?: { delta?: { content?: unknown } }[];
          error?: unknown;
        };
        try {
          event = JSON.parse(data);
        } catch {
          return;
        }

        if (event.error) {
          console.error("[chat] Model stream reported an error:", JSON.stringify(event).slice(0, 500));
          return;
        }

        const delta = event.choices?.[0]?.delta?.content;
        if (typeof delta === "string" && delta) {
          try {
            controller.enqueue(encoder.encode(delta));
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
