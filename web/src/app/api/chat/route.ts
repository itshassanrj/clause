import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const maxDuration = 120;

const requestLimit = 12;
const windowMs = 60_000;
const localBuckets = new Map<string, { count: number; resetAt: number }>();
let sharedRateLimiter: Ratelimit | undefined;

type AskPayload = {
  question: string;
  thread_id?: string;
};

type RateLimitResult = {
  success: boolean;
  reset: number;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getClientIp(request: NextRequest): string | undefined {
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) {
    return realIp;
  }

  return request.headers
    .get("x-forwarded-for")
    ?.split(",")[0]
    ?.trim();
}

function getSharedRateLimiter(): Ratelimit | undefined {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) {
    return undefined;
  }

  sharedRateLimiter ??= new Ratelimit({
    redis: new Redis({ url, token }),
    limiter: Ratelimit.slidingWindow(requestLimit, "1 m"),
    analytics: false,
    prefix: "clause:chat",
  });
  return sharedRateLimiter;
}

function getLocalRateLimit(ip: string): RateLimitResult {
  const now = Date.now();
  for (const [key, bucket] of localBuckets) {
    if (bucket.resetAt <= now) {
      localBuckets.delete(key);
    }
  }

  const current = localBuckets.get(ip);
  if (!current || current.resetAt <= now) {
    const bucket = { count: 1, resetAt: now + windowMs };
    localBuckets.set(ip, bucket);
    return { success: true, reset: bucket.resetAt };
  }

  current.count += 1;
  return {
    success: current.count <= requestLimit,
    reset: current.resetAt,
  };
}

function isAgentReply(
  value: unknown,
): value is {
  answer: string;
  thread_id: string;
  sources: Array<{ source: string; page: number | null; score: number }>;
  searches: string[];
} {
  if (!isRecord(value)) {
    return false;
  }

  return (
    typeof value.answer === "string" &&
    typeof value.thread_id === "string" &&
    Array.isArray(value.sources) &&
    value.sources.every(
      (source) =>
        isRecord(source) &&
        typeof source.source === "string" &&
        (typeof source.page === "number" || source.page === null) &&
        typeof source.score === "number",
    ) &&
    Array.isArray(value.searches) &&
    value.searches.every((search) => typeof search === "string")
  );
}

export async function POST(request: NextRequest) {
  const backendUrl = process.env.CLAUSE_API_URL;
  const apiKey = process.env.CLAUSE_API_KEY;
  const isProduction = process.env.NODE_ENV === "production";

  if (!backendUrl || (isProduction && !apiKey)) {
    return NextResponse.json(
      { error: "The chat service is not configured." },
      { status: 503 },
    );
  }

  let endpoint: URL;
  try {
    endpoint = new URL("/ask", backendUrl);
  } catch {
    return NextResponse.json(
      { error: "The chat service URL is invalid." },
      { status: 503 },
    );
  }

  if (isProduction && endpoint.protocol !== "https:") {
    return NextResponse.json(
      { error: "The chat service must use HTTPS." },
      { status: 503 },
    );
  }

  const declaredLength = Number(request.headers.get("content-length") ?? 0);
  if (declaredLength > 8_192) {
    return NextResponse.json(
      { error: "The request is too large." },
      { status: 413 },
    );
  }

  let input: unknown;
  try {
    input = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Send a valid JSON request." },
      { status: 400 },
    );
  }

  if (!isRecord(input)) {
    return NextResponse.json(
      { error: "Send a question to continue." },
      { status: 400 },
    );
  }

  const question =
    typeof input.question === "string" ? input.question.trim() : "";
  const threadId = input.thread_id;
  if (
    Object.keys(input).some((key) => key !== "question" && key !== "thread_id") ||
    question.length === 0 ||
    question.length > 2_000 ||
    (threadId !== undefined &&
      (typeof threadId !== "string" || threadId.length > 200))
  ) {
    return NextResponse.json(
      { error: "Check your question and try again." },
      { status: 422 },
    );
  }

  const ip = getClientIp(request);
  if (!ip && isProduction) {
    return NextResponse.json(
      { error: "Request could not be verified. Please try again." },
      { status: 400 },
    );
  }

  const limiter = getSharedRateLimiter();
  if (!limiter && isProduction) {
    return NextResponse.json(
      { error: "Request protection is not configured." },
      { status: 503 },
    );
  }

  let rateLimit: RateLimitResult;
  try {
    rateLimit = limiter
      ? await limiter.limit(ip ?? "local")
      : getLocalRateLimit(ip ?? "local");
  } catch (error) {
    console.error(
      "Clause rate limiter failed:",
      error instanceof Error ? error.message : "unknown error",
    );
    return NextResponse.json(
      { error: "The chat service is temporarily unavailable." },
      { status: 503 },
    );
  }

  if (!rateLimit.success) {
    const retryAfter = Math.max(
      1,
      Math.ceil((rateLimit.reset - Date.now()) / 1_000),
    );
    return NextResponse.json(
      { error: "You’ve reached the message limit. Try again in a minute." },
      {
        status: 429,
        headers: { "Retry-After": String(retryAfter) },
      },
    );
  }

  const payload: AskPayload = {
    question,
    ...(typeof threadId === "string" ? { thread_id: threadId } : {}),
  };
  const headers: HeadersInit = { "Content-Type": "application/json" };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      cache: "no-store",
      signal: AbortSignal.timeout(110_000),
    });

    if (!response.ok) {
      console.error("Clause API returned an error:", response.status);
      return NextResponse.json(
        { error: "Clause couldn’t answer just now. Please try again shortly." },
        { status: 502 },
      );
    }

    const reply: unknown = await response.json();
    if (!isAgentReply(reply)) {
      console.error("Clause API returned an invalid response.");
      return NextResponse.json(
        { error: "Clause returned an unexpected response. Please try again." },
        { status: 502 },
      );
    }

    return NextResponse.json(reply, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error(
      "Clause API request failed:",
      error instanceof Error ? error.message : "unknown error",
    );
    return NextResponse.json(
      { error: "Clause couldn’t connect just now. Please try again shortly." },
      { status: 502 },
    );
  }
}
