import dotenv from 'dotenv';
dotenv.config();

import { createApp } from './app';
import { loadConfig } from './utils/config-loader';
import { initSecretRules } from './detectors/secret.detector';
import { initPiiRules } from './detectors/pii.detector';
import { initConfidentialRules } from './detectors/confidential.detector';
import { initInjectionRules } from './detectors/injection.detector';
import { initJailbreakRules } from './detectors/jailbreak.detector';
import { initRagPolicy } from './rag/rag-access.service';
import { initToolRegistry } from './tools/tool-registry';
import { initOutputModeration } from './moderation/output-moderation.service';
import { initOutputSchemaPolicy } from './validators/output-schema.validator';
import { initContentSafetyRules } from './detectors/content-safety.detector';
import { loadTokenPolicy } from './validators/token.validator';
import { loadFilePolicy } from './validators/file.validator';
import { logger } from './utils/logger';

/**
 * Server bootstrap (Phase 01).
 *
 * Startup validation: load + validate required configuration BEFORE accepting
 * traffic. Per architecture principle #6 "Fail safely" and §16 "Do not silently
 * skip a broken security rule", if configuration is invalid we log the errors
 * and refuse to start (exit non-zero) rather than serving in an unknown state.
 */
function start(): void {
  const cfg = loadConfig(true);

  if (!cfg.ready) {
    logger.fatal(
      { errors: cfg.errors },
      'Startup aborted: required security configuration failed validation'
    );
    process.exit(1);
    return;
  }

  // Compile + validate security rule packs (§16: reject invalid rule config at
  // startup; do not silently skip a broken security rule). Fail closed.
  try {
    initSecretRules(true);
    initPiiRules(true);
    initConfidentialRules(true);
    initInjectionRules(true);
    initJailbreakRules(true);
    initRagPolicy(true);
    initToolRegistry(true);
    initOutputModeration(true);
    initOutputSchemaPolicy(true);
    initContentSafetyRules(true);
  } catch (err) {
    logger.fatal(
      { error: (err as Error).message },
      'Startup aborted: a security rule pack failed to compile'
    );
    process.exit(1);
    return;
  }

  // Load limit policy (token/payload/rate/timeout) once at startup.
  const tokenPolicy = loadTokenPolicy(true);
  logger.info(
    {
      maxInputTokens: tokenPolicy.maxInputTokens,
      maxRequestBytes: tokenPolicy.maxRequestBytes,
      rateLimit: tokenPolicy.rateLimit,
    },
    'Limit policy loaded'
  );

  const filePolicy = loadFilePolicy(true);
  logger.info(
    { allowedExtensions: filePolicy.allowedExtensions, maxFileSizeMB: filePolicy.maxFileSizeMB },
    'File policy loaded'
  );

  const port = Number(process.env.PORT || 3000);
  const app = createApp();

  const server = app.listen(port, () => {
    logger.info(
      { port, policyVersion: cfg.policyVersion, env: process.env.NODE_ENV },
      'genai-guardrail-gateway started'
    );
  });

  const shutdown = (signal: string) => {
    logger.info({ signal }, 'Shutting down');
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

start();
