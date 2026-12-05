import fs from "fs";
import path from "path";
import { Request, Response, NextFunction } from "express";

const REDACTED_KEYS = new Set([
  "password",
  "token",
  "authorization",
  "api_key",
  "apikey",
  "groq_api_key",
  "openai_api_key",
  "secret",
  "cookie"
]);

function redact(value: unknown, key = ""): unknown {
  if (REDACTED_KEYS.has(key.toLowerCase())) {
    return "[REDACTED]";
  }
  if (Array.isArray(value)) {
    return value.map((item) => redact(item));
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([childKey, childValue]) =>
        [childKey, redact(childValue, childKey)]
      )
    );
  }
  return value;
}

export function requestLogger(req: Request, res: Response, next: NextFunction): void {
  const startedAt = Date.now();
  const originalWrite = res.write.bind(res);
  const originalEnd = res.end.bind(res);
  const chunks: Buffer[] = [];

  res.write = ((chunk: unknown, ...args: unknown[]) => {
    if (chunk) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
    }
    return (originalWrite as (...writeArgs: unknown[]) => boolean)(chunk, ...args);
  }) as typeof res.write;

  res.end = ((chunk?: unknown, ...args: unknown[]) => {
    if (chunk) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
    }

    const now = new Date();
    const date = now.toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric"
    }).replace(/ /g, "-");
    const action = `${req.method.toLowerCase()}_${req.path
      .replace(/^\/+|\/+$/g, "")
      .replace(/[^a-zA-Z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "") || "root"}`;
    const logDir = path.resolve(process.cwd(), "logs");
    const logFile = path.join(logDir, `${date}_${action}.log`);
    fs.mkdirSync(logDir, { recursive: true });

    let responseBody: unknown;
    try {
      responseBody = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      responseBody = Buffer.concat(chunks).toString("utf8").slice(0, 2000);
    }

    const entry = {
      timestamp: now.toISOString(),
      date,
      action,
      method: req.method,
      path: req.originalUrl,
      status: res.statusCode,
      duration_ms: Date.now() - startedAt,
      request: redact({
        query: req.query,
        body: req.body
      }),
      response: redact(responseBody)
    };

    fs.appendFile(logFile, `${JSON.stringify(entry)}\n`, (error) => {
      if (error) {
        console.error("[requestLogger]", error.message);
      }
    });

    return (originalEnd as (...endArgs: unknown[]) => unknown)(chunk, ...args);
  }) as typeof res.end;

  next();
}
