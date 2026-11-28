"use client";

import {
  FormEvent,
  KeyboardEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import Link from "next/link";

type Source = {
  source: string;
  page: number | null;
  score: number;
};

type AgentReply = {
  answer: string;
  thread_id: string;
  sources: Source[];
  searches: string[];
};

type Message = {
  id: string;
  role: "assistant" | "user";
  content: string;
  sources?: Source[];
  searches?: string[];
  isError?: boolean;
};

const starterMessage: Message = {
  id: "welcome",
  role: "assistant",
  content:
    "Hi, I’m Clause. Ask me about orders, delivery, returns, payments, or anything else in the shop handbook. I’ll show you where each answer comes from.",
};

const suggestions = [
  "How do I return an item?",
  "When will my order arrive?",
  "What payment methods can I use?",
];

function LogoMark() {
  return (
    <span className="logo-mark" aria-hidden="true">
      <svg viewBox="0 0 32 32" fill="none">
        <path
          d="M8 16.3 13.1 21 24 10.5"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="2.7"
        />
        <circle cx="16" cy="16" r="13" stroke="currentColor" strokeWidth="1.5" />
      </svg>
    </span>
  );
}

function AssistantMark({ small = false }: { small?: boolean }) {
  return (
    <span
      className={`assistant-mark${small ? " assistant-mark-small" : ""}`}
      aria-hidden="true"
    >
      <svg viewBox="0 0 24 24" fill="none">
        <path
          d="M12 3.25 14.35 9.65 20.75 12l-6.4 2.35L12 20.75l-2.35-6.4L3.25 12l6.4-2.35L12 3.25Z"
          fill="currentColor"
        />
        <circle cx="18.5" cy="5.5" r="1.5" fill="currentColor" />
      </svg>
    </span>
  );
}

function PaperPlaneIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <path
        d="m3.3 9.2 13.4-5.7-5.8 13.3-2.1-5.5-5.5-2.1Z"
        stroke="currentColor"
        strokeLinejoin="round"
        strokeWidth="1.5"
      />
      <path d="m8.8 11.3 4.1-4.1" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

function NewChatIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <path
        d="M10 4v12M4 10h12"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="1.5"
      />
    </svg>
  );
}

function getSourceLabel(source: Source) {
  const filename = source.source.split(/[\\/]/).pop() || "Handbook";
  const page = source.page === null ? "" : ` · page ${source.page + 1}`;
  return `${filename}${page}`;
}

function getErrorMessage(value: unknown): string | undefined {
  if (
    typeof value === "object" &&
    value !== null &&
    "error" in value &&
    typeof value.error === "string"
  ) {
    return value.error;
  }
  return undefined;
}

export default function Home() {
  const [messages, setMessages] = useState<Message[]>([starterMessage]);
  const [draft, setDraft] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [threadId, setThreadId] = useState<string | null>(null);
  const messageEndRef = useRef<HTMLDivElement>(null);
  const userMessageCount = messages.filter((message) => message.role === "user").length;

  useEffect(() => {
    messageEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, isSending]);

  async function sendQuestion(question: string) {
    const trimmedQuestion = question.trim();
    if (!trimmedQuestion || isSending || trimmedQuestion.length > 2_000) {
      return;
    }

    setDraft("");
    setIsSending(true);
    setMessages((current) => [
      ...current,
      {
        id: crypto.randomUUID(),
        role: "user",
        content: trimmedQuestion,
      },
    ]);

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: trimmedQuestion,
          ...(threadId ? { thread_id: threadId } : {}),
        }),
      });

      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        payload = undefined;
      }

      if (!response.ok) {
        throw new Error(
          getErrorMessage(payload) ??
            "The chat service is unavailable. Please try again.",
        );
      }

      if (
        typeof payload !== "object" ||
        payload === null ||
        !("answer" in payload) ||
        typeof payload.answer !== "string" ||
        !("thread_id" in payload) ||
        typeof payload.thread_id !== "string" ||
        !("sources" in payload) ||
        !Array.isArray(payload.sources) ||
        !("searches" in payload) ||
        !Array.isArray(payload.searches)
      ) {
        throw new Error("Clause returned an unexpected response. Please try again.");
      }

      const reply = payload as AgentReply;
      setThreadId(reply.thread_id);
      setMessages((current) => [
        ...current,
        {
          id: crypto.randomUUID(),
          role: "assistant",
          content: reply.answer,
          sources: reply.sources,
          searches: reply.searches,
        },
      ]);
    } catch (error) {
      setMessages((current) => [
        ...current,
        {
          id: crypto.randomUUID(),
          role: "assistant",
          content:
            error instanceof Error
              ? error.message
              : "Something went wrong. Please try again.",
          isError: true,
        },
      ]);
    } finally {
      setIsSending(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void sendQuestion(draft);
  }

  function handleComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      void sendQuestion(draft);
    }
  }

  function startNewChat() {
    setThreadId(null);
    setMessages([starterMessage]);
    setDraft("");
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <Link className="brand" href="/" aria-label="Clause home">
          <LogoMark />
          <span className="brand-word">clause</span>
          <span className="brand-divider" />
          <span className="brand-caption">shop support</span>
        </Link>
        <div className="topbar-right">
          <span className="availability">
            <span className="availability-dot" />
            Handbook assistant
          </span>
          <a className="topbar-link" href="#how-it-works">
            How it works
          </a>
        </div>
      </header>

      <main className="workspace">
        <aside className="guide-panel">
          <div className="guide-kicker">
            <span className="kicker-line" />
            YOUR SHOP, MADE CLEAR
          </div>
          <h1>
            Good questions.
            <br />
            <span>Clear answers.</span>
          </h1>
          <p className="guide-intro">
            A little help with the things that matter after you hit “place
            order.”
          </p>

          <div className="guide-card" id="how-it-works">
            <div className="guide-card-heading">
              <span className="guide-card-icon">
                <AssistantMark small />
              </span>
              <span>Answers you can trust</span>
            </div>
            <p>
              Clause looks through the shop handbook and brings the source
              along. No guessing, just the useful bits.
            </p>
            <div className="trust-detail">
              <span className="trust-check">✓</span>
              Grounded in the shop handbook
            </div>
            <div className="trust-detail">
              <span className="trust-check">✓</span>
              Sources shown with every answer
            </div>
          </div>

          <div className="suggestion-block">
            <p className="section-label">A FEW PLACES TO START</p>
            <div className="suggestion-list">
              {suggestions.map((suggestion, index) => (
                <button
                  className="suggestion-button"
                  disabled={isSending}
                  key={suggestion}
                  onClick={() => void sendQuestion(suggestion)}
                  type="button"
                >
                  <span className="suggestion-number">0{index + 1}</span>
                  <span>{suggestion}</span>
                  <span className="suggestion-arrow" aria-hidden="true">
                    ↗
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="guide-footer">
            <span className="footer-sparkle">✳</span>
            <span>Here to make the fine print feel simple.</span>
          </div>
        </aside>

        <section className="chat-panel" aria-label="Chat with Clause">
          <div className="chat-header">
            <div className="chat-title-wrap">
              <div className="chat-title-mark">
                <AssistantMark />
              </div>
              <div>
                <p className="chat-eyebrow">YOUR SUPPORT ASSISTANT</p>
                <h2>Ask Clause</h2>
              </div>
            </div>
            <button
              className="new-chat-button"
              onClick={startNewChat}
              type="button"
            >
              <NewChatIcon />
              <span>New chat</span>
            </button>
          </div>

          <div
            className="conversation"
            aria-live="polite"
            aria-relevant="additions text"
            role="log"
          >
            <div className="conversation-date">
              <span />
              A FRESH CONVERSATION
              <span />
            </div>

            {messages.map((message) => (
              <article
                className={`message message-${message.role}`}
                key={message.id}
              >
                {message.role === "assistant" && (
                  <div className="message-avatar">
                    <AssistantMark small />
                  </div>
                )}
                <div className="message-content">
                  {message.role === "assistant" && (
                    <p className="message-author">Clause</p>
                  )}
                  <div
                    className={`message-bubble${message.isError ? " message-error" : ""}`}
                  >
                    {message.content}
                  </div>
                  {!!message.searches?.length && (
                    <div className="search-details">
                      <span className="detail-label">LOOKED UP</span>
                      {message.searches.map((search, index) => (
                        <span className="search-chip" key={`${search}-${index}`}>
                          {search}
                        </span>
                      ))}
                    </div>
                  )}
                  {!!message.sources?.length && (
                    <div className="source-list">
                      <p className="detail-label">
                        SOURCES <span>·</span> {message.sources.length}
                      </p>
                      <div className="source-items">
                        {message.sources.map((source, index) => (
                          <span
                            className="source-chip"
                            key={`${source.source}-${source.page}-${index}`}
                            title={source.source}
                          >
                            <span className="source-dot" />
                            {getSourceLabel(source)}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </article>
            ))}

            {isSending && (
              <div className="message message-assistant">
                <div className="message-avatar">
                  <AssistantMark small />
                </div>
                <div className="message-content">
                  <p className="message-author">Clause</p>
                  <div
                    className="message-bubble typing-bubble"
                    aria-label="Searching the handbook"
                  >
                    <span />
                    <span />
                    <span />
                  </div>
                </div>
              </div>
            )}

            {userMessageCount === 0 && (
              <div className="starter-prompts">
                <p>TRY ASKING</p>
                <div className="starter-prompt-list">
                  {suggestions.map((suggestion) => (
                    <button
                      className="starter-prompt"
                      disabled={isSending}
                      key={suggestion}
                      onClick={() => void sendQuestion(suggestion)}
                      type="button"
                    >
                      {suggestion}
                      <span aria-hidden="true">↗</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div ref={messageEndRef} />
          </div>

          <div className="composer-wrap">
            <form className="composer" onSubmit={handleSubmit}>
              <label className="sr-only" htmlFor="question">
                Ask a question about the shop
              </label>
              <textarea
                autoComplete="off"
                id="question"
                maxLength={2_000}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={handleComposerKeyDown}
                placeholder="Ask about delivery, returns, payments..."
                rows={1}
                value={draft}
              />
              <button
                aria-label="Send question"
                className="send-button"
                disabled={!draft.trim() || isSending || draft.length > 2_000}
                type="submit"
              >
                <PaperPlaneIcon />
              </button>
            </form>
            <div className="composer-meta">
              <span>
                <svg
                  className="lock-icon"
                  viewBox="0 0 16 16"
                  fill="none"
                  aria-hidden="true"
                >
                  <rect
                    x="3.5"
                    y="7"
                    width="9"
                    height="7"
                    rx="1.5"
                    stroke="currentColor"
                    strokeWidth="1.2"
                  />
                  <path
                    d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"
                    stroke="currentColor"
                    strokeLinecap="round"
                    strokeWidth="1.2"
                  />
                </svg>
                Answers are based on the shop handbook
              </span>
              <span className="keyboard-hint">↵ send · ⇧↵ new line</span>
            </div>
          </div>
        </section>
      </main>
      <footer className="mobile-footer">
        <span className="availability-dot" />
        Your answers, grounded in the handbook
      </footer>
    </div>
  );
}
