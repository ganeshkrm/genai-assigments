"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const dotenv_1 = __importDefault(require("dotenv"));
dotenv_1.default.config();
const app_1 = require("./app");
const config_loader_1 = require("./utils/config-loader");
const secret_detector_1 = require("./detectors/secret.detector");
const pii_detector_1 = require("./detectors/pii.detector");
const confidential_detector_1 = require("./detectors/confidential.detector");
const injection_detector_1 = require("./detectors/injection.detector");
const jailbreak_detector_1 = require("./detectors/jailbreak.detector");
const rag_access_service_1 = require("./rag/rag-access.service");
const tool_registry_1 = require("./tools/tool-registry");
const output_moderation_service_1 = require("./moderation/output-moderation.service");
const output_schema_validator_1 = require("./validators/output-schema.validator");
const content_safety_detector_1 = require("./detectors/content-safety.detector");
const token_validator_1 = require("./validators/token.validator");
const file_validator_1 = require("./validators/file.validator");
const logger_1 = require("./utils/logger");
/**
 * Server bootstrap (Phase 01).
 *
 * Startup validation: load + validate required configuration BEFORE accepting
 * traffic. Per architecture principle #6 "Fail safely" and §16 "Do not silently
 * skip a broken security rule", if configuration is invalid we log the errors
 * and refuse to start (exit non-zero) rather than serving in an unknown state.
 */
function start() {
    const cfg = (0, config_loader_1.loadConfig)(true);
    if (!cfg.ready) {
        logger_1.logger.fatal({ errors: cfg.errors }, 'Startup aborted: required security configuration failed validation');
        process.exit(1);
        return;
    }
    // Compile + validate security rule packs (§16: reject invalid rule config at
    // startup; do not silently skip a broken security rule). Fail closed.
    try {
        (0, secret_detector_1.initSecretRules)(true);
        (0, pii_detector_1.initPiiRules)(true);
        (0, confidential_detector_1.initConfidentialRules)(true);
        (0, injection_detector_1.initInjectionRules)(true);
        (0, jailbreak_detector_1.initJailbreakRules)(true);
        (0, rag_access_service_1.initRagPolicy)(true);
        (0, tool_registry_1.initToolRegistry)(true);
        (0, output_moderation_service_1.initOutputModeration)(true);
        (0, output_schema_validator_1.initOutputSchemaPolicy)(true);
        (0, content_safety_detector_1.initContentSafetyRules)(true);
    }
    catch (err) {
        logger_1.logger.fatal({ error: err.message }, 'Startup aborted: a security rule pack failed to compile');
        process.exit(1);
        return;
    }
    // Load limit policy (token/payload/rate/timeout) once at startup.
    const tokenPolicy = (0, token_validator_1.loadTokenPolicy)(true);
    logger_1.logger.info({
        maxInputTokens: tokenPolicy.maxInputTokens,
        maxRequestBytes: tokenPolicy.maxRequestBytes,
        rateLimit: tokenPolicy.rateLimit,
    }, 'Limit policy loaded');
    const filePolicy = (0, file_validator_1.loadFilePolicy)(true);
    logger_1.logger.info({ allowedExtensions: filePolicy.allowedExtensions, maxFileSizeMB: filePolicy.maxFileSizeMB }, 'File policy loaded');
    const port = Number(process.env.PORT || 3000);
    const app = (0, app_1.createApp)();
    const server = app.listen(port, () => {
        logger_1.logger.info({ port, policyVersion: cfg.policyVersion, env: process.env.NODE_ENV }, 'genai-guardrail-gateway started');
    });
    const shutdown = (signal) => {
        logger_1.logger.info({ signal }, 'Shutting down');
        server.close(() => process.exit(0));
    };
    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('SIGTERM', () => shutdown('SIGTERM'));
}
start();
//# sourceMappingURL=server.js.map