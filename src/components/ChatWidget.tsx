'use client';

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { MessageCircle, RotateCcw, SendHorizontal, Sparkles, X } from "lucide-react";
import { CONTACT_EMAIL } from "@/lib/site";

type ChatRole = "user" | "assistant";

type ChatMessage = {
  id: string;
  role: ChatRole;
  content: string;
  error?: boolean;
};

const STORAGE_KEY = "scalevium-chat-v1";
const MAX_STORED_MESSAGES = 30;
const MAX_INPUT_CHARS = 600;
const GENERIC_ERROR = `Sorry, I couldn't answer that just now. Please try again, or email ${CONTACT_EMAIL}.`;

const WELCOME_QUESTIONS = [
  "What does Scalevium do?",
  "Which AI services do you offer?",
  "Can I see some of your work?",
  "How do I book a consultation?",
];

function uid() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/* ---------- Lightweight, safe markdown rendering (no raw HTML) ---------- */

function safeHref(href: string): string | null {
  if (href.startsWith("/") && !href.startsWith("//")) return href;
  if (/^https?:\/\//i.test(href) || /^mailto:/i.test(href)) return href;
  return null;
}

const INLINE_RE =
  /(\*\*[^*\n]+\*\*|\[[^\]\n]+\]\([^)\s]+\)|https?:\/\/[^\s<>()]+|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/g;

function renderInline(text: string, onNavigate: () => void, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let last = 0;
  let n = 0;

  const pushLink = (label: string, href: string) => {
    const safe = safeHref(href);
    const key = `${keyPrefix}-${n++}`;
    if (!safe) {
      nodes.push(label);
      return;
    }
    if (safe.startsWith("/")) {
      nodes.push(
        <Link key={key} href={safe} onClick={onNavigate}>
          {label}
        </Link>
      );
    } else {
      nodes.push(
        <a key={key} href={safe} target={safe.startsWith("mailto:") ? undefined : "_blank"} rel="noopener noreferrer">
          {label}
        </a>
      );
    }
  };

  for (const match of Array.from(text.matchAll(INLINE_RE))) {
    const token = match[0];
    const index = match.index ?? 0;
    if (index > last) nodes.push(text.slice(last, index));
    last = index + token.length;

    if (token.startsWith("**")) {
      nodes.push(<strong key={`${keyPrefix}-${n++}`}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith("[")) {
      const split = token.indexOf("](");
      pushLink(token.slice(1, split), token.slice(split + 2, -1));
    } else if (/^https?:/i.test(token)) {
      const url = token.replace(/[.,;:!?]+$/, "");
      pushLink(url, url);
      if (url.length < token.length) nodes.push(token.slice(url.length));
    } else {
      pushLink(token, `mailto:${token}`);
    }
  }

  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

type Block =
  | { type: "p"; text: string }
  | { type: "ul"; items: string[] }
  | { type: "ol"; items: string[] };

function parseBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let list: { type: "ul" | "ol"; items: string[] } | null = null;

  const flushParagraph = () => {
    if (paragraph.length) blocks.push({ type: "p", text: paragraph.join(" ") });
    paragraph = [];
  };
  const flushList = () => {
    if (list) blocks.push(list);
    list = null;
  };

  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    const bullet = line.match(/^[-*•]\s+(.*)$/);
    const numbered = line.match(/^\d+[.)]\s+(.*)$/);

    if (!line) {
      flushParagraph();
      flushList();
    } else if (bullet || numbered) {
      flushParagraph();
      const type = bullet ? "ul" : "ol";
      if (!list || list.type !== type) {
        flushList();
        list = { type, items: [] };
      }
      list.items.push((bullet ?? numbered)![1]);
    } else {
      flushList();
      paragraph.push(line);
    }
  }
  flushParagraph();
  flushList();
  return blocks;
}

function RichText({ text, onNavigate }: { text: string; onNavigate: () => void }) {
  const blocks = parseBlocks(text);
  return (
    <>
      {blocks.map((block, i) => {
        if (block.type === "p") {
          return <p key={i}>{renderInline(block.text, onNavigate, `p${i}`)}</p>;
        }
        const Tag = block.type;
        return (
          <Tag key={i}>
            {block.items.map((item, j) => (
              <li key={j}>{renderInline(item, onNavigate, `l${i}-${j}`)}</li>
            ))}
          </Tag>
        );
      })}
    </>
  );
}

/* ---------- Widget ---------- */

export default function ChatWidget() {
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);

  const messagesRef = useRef<ChatMessage[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);
  const stickToBottomRef = useRef(true);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  // Restore the conversation after a reload.
  useEffect(() => {
    setMounted(true);
    try {
      const saved = sessionStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as ChatMessage[];
        if (Array.isArray(parsed)) {
          const valid = parsed.filter(
            (m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content
          );
          setMessages(valid.slice(-MAX_STORED_MESSAGES));
        }
      }
    } catch {
      /* storage unavailable */
    }
  }, []);

  // Persist finished conversations only.
  useEffect(() => {
    if (!mounted || loading) return;
    try {
      const toStore = messages.filter((m) => !m.error && m.content).slice(-MAX_STORED_MESSAGES);
      if (toStore.length) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(toStore));
      else sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      /* storage unavailable */
    }
  }, [messages, loading, mounted]);

  // Keep the newest text in view unless the visitor scrolled up to read.
  useEffect(() => {
    const el = listRef.current;
    if (!open || !el || !stickToBottomRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [messages, open, loading]);

  const handleListScroll = () => {
    const el = listRef.current;
    if (!el) return;
    stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  // Focus handling, Escape to close, and no page scroll behind the full-screen mobile panel.
  useEffect(() => {
    if (!open) {
      if (wasOpenRef.current) launcherRef.current?.focus();
      wasOpenRef.current = false;
      return;
    }
    wasOpenRef.current = true;

    const focusTimer = window.setTimeout(() => inputRef.current?.focus(), 60);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);

    const fullScreen = window.matchMedia("(max-width: 640px)").matches;
    const previousOverflow = document.body.style.overflow;
    if (fullScreen) document.body.style.overflow = "hidden";
    stickToBottomRef.current = true;

    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const resizeInput = () => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 112)}px`;
  };

  const send = useCallback(async (raw: string, baseMessages?: ChatMessage[]) => {
    const text = raw.trim().slice(0, MAX_INPUT_CHARS);
    if (!text) return;

    const previous = baseMessages ?? messagesRef.current;
    const userMessage: ChatMessage = { id: uid(), role: "user", content: text };
    const assistantId = uid();

    // Never send failed replies back to the model.
    const history = [...previous.filter((m) => !m.error), userMessage];
    stickToBottomRef.current = true;
    setMessages([...previous, userMessage, { id: assistantId, role: "assistant", content: "" }]);
    setInput("");
    requestAnimationFrame(resizeInput);
    setLoading(true);

    const controller = new AbortController();
    abortRef.current = controller;

    const updateAssistant = (patch: Partial<ChatMessage>) =>
      setMessages((current) => current.map((m) => (m.id === assistantId ? { ...m, ...patch } : m)));

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: history.map(({ role, content }) => ({ role, content })) }),
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error || GENERIC_ERROR);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let answer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        answer += decoder.decode(value, { stream: true });
        updateAssistant({ content: answer });
      }
      answer += decoder.decode();

      if (!answer.trim()) throw new Error(GENERIC_ERROR);
      updateAssistant({ content: answer.trim() });
    } catch (err) {
      if (controller.signal.aborted) {
        setMessages((current) => current.filter((m) => !(m.id === assistantId && !m.content)));
      } else {
        updateAssistant({ content: err instanceof Error && err.message ? err.message : GENERIC_ERROR, error: true });
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setLoading(false);
    }
  }, []);

  const retry = () => {
    const current = messagesRef.current;
    const lastUserIndex = current.map((m) => m.role).lastIndexOf("user");
    if (lastUserIndex < 0 || loading) return;
    void send(current[lastUserIndex].content, current.slice(0, lastUserIndex));
  };

  const resetChat = () => {
    abortRef.current?.abort();
    setMessages([]);
    setInput("");
    setLoading(false);
    try {
      sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      /* storage unavailable */
    }
    inputRef.current?.focus();
  };

  const closeOnMobileNavigate = () => {
    if (window.matchMedia("(max-width: 640px)").matches) setOpen(false);
  };

  const onSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!loading) void send(input);
  };

  const onInputKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (!loading) void send(input);
    }
  };

  if (!mounted) return null;

  const showTyping = loading && messages.length > 0 && !messages[messages.length - 1].content;
  const canSend = input.trim().length > 0 && !loading;

  return (
    <aside aria-label="Scalevium assistant" className="chat-root">
      {!open && (
        <button
          ref={launcherRef}
          type="button"
          className="chat-launcher"
          onClick={() => setOpen(true)}
          aria-label="Open the Scalevium chat assistant"
          aria-expanded={false}
          aria-controls="scalevium-chat-panel"
        >
          <MessageCircle size={20} strokeWidth={2.2} aria-hidden="true" />
          <span className="chat-launcher-label">Ask Scalevium</span>
        </button>
      )}

      {open && (
        <section
          id="scalevium-chat-panel"
          className="chat-panel"
          role="dialog"
          aria-label="Scalevium assistant chat"
          data-lenis-prevent
        >
          <header className="chat-header">
            <span className="chat-avatar" aria-hidden="true">
              <Sparkles size={17} strokeWidth={2.2} />
            </span>
            <div className="chat-header-text">
              <h2 className="chat-title">Scalevium Assistant</h2>
              <p className="chat-subtitle">
                <span className="chat-status-dot" aria-hidden="true" />
                Powered by Gemini
              </p>
            </div>
            {messages.length > 0 && (
              <button type="button" className="chat-icon-btn" onClick={resetChat} aria-label="Start a new chat" title="New chat">
                <RotateCcw size={16} aria-hidden="true" />
              </button>
            )}
            <button type="button" className="chat-icon-btn" onClick={() => setOpen(false)} aria-label="Close chat" title="Close">
              <X size={18} aria-hidden="true" />
            </button>
          </header>

          <div
            ref={listRef}
            className="chat-messages"
            role="log"
            aria-live="polite"
            aria-busy={loading}
            onScroll={handleListScroll}
          >
            {messages.length === 0 ? (
              <div className="chat-welcome">
                <p className="chat-welcome-title">Hi, I&apos;m the Scalevium assistant.</p>
                <p className="chat-welcome-copy">
                  Ask me about our AI services, software engineering, past work, or how to get started.
                </p>
                <div className="chat-chips">
                  {WELCOME_QUESTIONS.map((question) => (
                    <button key={question} type="button" className="chat-chip" onClick={() => void send(question)}>
                      {question}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((message, index) => {
                if (message.role === "assistant" && !message.content) return null;
                const isLast = index === messages.length - 1;
                return (
                  <div
                    key={message.id}
                    className={`chat-row chat-row--${message.role}`}
                  >
                    <div
                      className={`chat-bubble chat-bubble--${message.role}${message.error ? " chat-bubble--error" : ""}`}
                    >
                      {message.role === "assistant" && !message.error ? (
                        <RichText text={message.content} onNavigate={closeOnMobileNavigate} />
                      ) : (
                        <p>{message.content}</p>
                      )}
                      {message.error && isLast && (
                        <button type="button" className="chat-retry" onClick={retry}>
                          Try again
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}

            {showTyping && (
              <div className="chat-row chat-row--assistant" aria-label="The assistant is typing">
                <div className="chat-bubble chat-bubble--assistant chat-typing" aria-hidden="true">
                  <span />
                  <span />
                  <span />
                </div>
              </div>
            )}
          </div>

          <form className="chat-form" onSubmit={onSubmit}>
            <div className="chat-input-wrap">
              <textarea
                ref={inputRef}
                className="chat-input"
                rows={1}
                value={input}
                maxLength={MAX_INPUT_CHARS}
                placeholder="Ask about Scalevium…"
                aria-label="Your message"
                onChange={(event) => {
                  setInput(event.target.value);
                  resizeInput();
                }}
                onKeyDown={onInputKeyDown}
              />
              <button type="submit" className="chat-send" disabled={!canSend} aria-label="Send message">
                <SendHorizontal size={17} strokeWidth={2.2} aria-hidden="true" />
              </button>
            </div>
            <p className="chat-disclaimer">
              AI answers can be wrong. For anything important, email{" "}
              <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
            </p>
          </form>
        </section>
      )}
    </aside>
  );
}
