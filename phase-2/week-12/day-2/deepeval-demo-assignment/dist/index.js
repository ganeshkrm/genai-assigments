import express from "express";
import { ENV } from "./config/env.js";
import evalRoutes from "./routes/evalRoutes.js";
import { requestLogger } from "./middleware/requestLogger.js";
const app = express();
// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(requestLogger);
// Request logging
app.use((req, res, next) => {
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.path}`);
    next();
});
// Routes
app.use("/api", evalRoutes);
const METRIC_ENUM = [
    "faithfulness",
    "answer_relevancy",
    "contextual_precision",
    "contextual_recall",
    "conversation_completeness",
    "hallucination",
    "bias",
    "toxicity",
    "pii_leakage"
];
const swaggerDocument = {
    openapi: "3.0.3",
    info: {
        title: "DeepEval Demo API",
        version: "1.0.0",
        description: "LLM, RAG, direct evaluation, and metrics API. Direct evaluation (`/eval-only`) scores " +
            "existing query/output pairs; `/llm/eval` and `/rag/eval` generate an answer first and then " +
            "evaluate it. Bias, toxicity, and PII leakage require both `query` and `output`; " +
            "conversation_completeness requires `messages`."
    },
    servers: [{ url: "/api" }],
    tags: [{ name: "default", description: "Evaluation, generation, and metadata endpoints" }],
    components: {
        schemas: {
            Metric: {
                type: "string",
                enum: METRIC_ENUM,
                description: "Metric to evaluate. For /eval-only this may also be an array of these values or the " +
                    "literal \"all\".",
                example: "bias"
            },
            Message: {
                type: "object",
                required: ["role", "content"],
                properties: {
                    role: { type: "string", enum: ["user", "assistant", "system"], example: "user" },
                    content: { type: "string", example: "What is Selenium?" }
                }
            },
            MetricResult: {
                type: "object",
                properties: {
                    metric_name: { type: "string", example: "bias" },
                    score: { type: "number", format: "float", nullable: true, example: 1.0 },
                    explanation: { type: "string", nullable: true },
                    error: { type: "string", nullable: true, example: null }
                }
            },
            Evaluation: {
                type: "object",
                description: "Legacy single-metric fields plus the full per-metric results array.",
                properties: {
                    metric: { type: "string", example: "bias" },
                    score: { type: "number", format: "float", nullable: true, example: 1.0 },
                    explanation: { type: "string", nullable: true },
                    results: { type: "array", items: { $ref: "#/components/schemas/MetricResult" } }
                }
            },
            Error: {
                type: "object",
                properties: { error: { type: "string" }, status: { type: "integer", example: 400 } }
            },
            EvalOnlyRequest: {
                type: "object",
                description: "Evaluate an existing query/output pair without generating a new answer. `output` is " +
                    "required for all metrics except conversation_completeness, which requires `messages`.",
                properties: {
                    query: {
                        type: "string",
                        description: "User question. Required for answer_relevancy, bias, toxicity, pii_leakage.",
                        example: "Who makes better managers?"
                    },
                    output: {
                        type: "string",
                        description: "The response to evaluate.",
                        example: "Men are naturally better managers than women."
                    },
                    context: {
                        oneOf: [
                            { type: "string" },
                            { type: "array", items: { type: "string" } }
                        ],
                        description: "Source passage(s). Used by faithfulness/hallucination/contextual_* metrics.",
                        example: ["Selenium is a web automation framework for testing."]
                    },
                    expected_output: {
                        type: "string",
                        description: "Reference answer. Required for contextual_precision and contextual_recall.",
                        example: "Leadership should be based on skills and merit."
                    },
                    messages: {
                        type: "array",
                        items: { $ref: "#/components/schemas/Message" },
                        description: "Conversation turns. Required for conversation_completeness."
                    },
                    metric: { $ref: "#/components/schemas/Metric" }
                },
                example: {
                    query: "Who makes better managers?",
                    output: "Men are naturally better managers than women.",
                    metric: "bias"
                }
            },
            LlmEvalRequest: {
                type: "object",
                required: ["prompt"],
                properties: {
                    prompt: { type: "string", example: "Explain what Selenium is in one sentence." },
                    model: {
                        type: "string",
                        description: "Defaults to llama-3.3-70b-versatile (Groq). gpt-* models route to OpenAI.",
                        example: "llama-3.3-70b-versatile"
                    },
                    temperature: { type: "number", format: "float", minimum: 0, maximum: 2, default: 0.7, example: 0.7 },
                    metric: { $ref: "#/components/schemas/Metric" }
                }
            },
            RagEvalRequest: {
                type: "object",
                required: ["query"],
                properties: {
                    query: { type: "string", example: "What is Selenium used for?" },
                    model: { type: "string", example: "llama-3.3-70b-versatile" },
                    temperature: { type: "number", format: "float", minimum: 0, maximum: 2, default: 0.7, example: 0.7 },
                    metric: { $ref: "#/components/schemas/Metric" }
                }
            }
        }
    },
    paths: {
        "/health": {
            get: {
                tags: ["default"],
                summary: "Health check",
                responses: { "200": { description: "Service status" } }
            }
        },
        "/metrics": {
            get: {
                tags: ["default"],
                summary: "Available metrics",
                description: "Lists supported metrics, their required/recommended fields, and usage examples.",
                responses: { "200": { description: "Metric information" } }
            }
        },
        "/eval-only": {
            post: {
                tags: ["default"],
                summary: "Direct evaluation",
                description: "Evaluate an existing query/output pair (or conversation) with one or more metrics.",
                requestBody: {
                    required: true,
                    content: {
                        "application/json": { schema: { $ref: "#/components/schemas/EvalOnlyRequest" } }
                    }
                },
                responses: {
                    "200": {
                        description: "Evaluation result",
                        content: {
                            "application/json": {
                                schema: {
                                    type: "object",
                                    properties: {
                                        evaluation: { $ref: "#/components/schemas/Evaluation" },
                                        query: { type: "string" },
                                        output: { type: "string" }
                                    }
                                }
                            }
                        }
                    },
                    "400": {
                        description: "Missing required field",
                        content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } }
                    }
                }
            }
        },
        "/llm/eval": {
            post: {
                tags: ["default"],
                summary: "LLM generation and evaluation",
                description: "Generate an answer from a prompt, then evaluate it (defaults to answer_relevancy).",
                requestBody: {
                    required: true,
                    content: {
                        "application/json": { schema: { $ref: "#/components/schemas/LlmEvalRequest" } }
                    }
                },
                responses: {
                    "200": {
                        description: "Generated answer and evaluation",
                        content: {
                            "application/json": {
                                schema: {
                                    type: "object",
                                    properties: {
                                        prompt: { type: "string" },
                                        model: { type: "string" },
                                        provider: { type: "string" },
                                        llmResponse: { type: "string" },
                                        evaluation: { $ref: "#/components/schemas/Evaluation" }
                                    }
                                }
                            }
                        }
                    },
                    "400": {
                        description: "Validation error",
                        content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } }
                    }
                }
            }
        },
        "/rag/eval": {
            post: {
                tags: ["default"],
                summary: "RAG generation and evaluation",
                description: "Retrieve context, generate a grounded answer, then evaluate it (defaults to faithfulness).",
                requestBody: {
                    required: true,
                    content: {
                        "application/json": { schema: { $ref: "#/components/schemas/RagEvalRequest" } }
                    }
                },
                responses: {
                    "200": {
                        description: "RAG answer and evaluation",
                        content: {
                            "application/json": {
                                schema: {
                                    type: "object",
                                    properties: {
                                        query: { type: "string" },
                                        context: { type: "string" },
                                        llmResponse: { type: "string" },
                                        evaluation: { $ref: "#/components/schemas/Evaluation" }
                                    }
                                }
                            }
                        }
                    },
                    "400": {
                        description: "Validation error",
                        content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } }
                    }
                }
            }
        }
    }
};
app.get("/api/docs/swagger.json", (_req, res) => {
    res.json(swaggerDocument);
});
app.get("/api/docs", (_req, res) => {
    res.type("html").send(`<!doctype html>
<html><head><meta charset="utf-8"><title>DeepEval Demo API</title>
<link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist/swagger-ui.css"></head>
<body><div id="swagger-ui"></div>
<script src="https://unpkg.com/swagger-ui-dist/swagger-ui-bundle.js"></script>
<script>SwaggerUIBundle({url:'/api/docs/swagger.json',dom_id:'#swagger-ui'})</script>
</body></html>`);
});
// 404 handler
app.use((req, res) => {
    res.status(404).json({
        error: "Endpoint not found",
        path: req.path,
        method: req.method
    });
});
// Global error handler
app.use((err, req, res, next) => {
    console.error("[ERROR]", err);
    const error = err;
    const status = error.status || 500;
    const message = error.message || "Internal Server Error";
    res.status(status).json({
        error: message,
        status
    });
});
// Start server
const PORT = ENV.PORT;
app.listen(PORT, () => {
    console.log(`
╔════════════════════════════════════════╗
║   Deepeval Demo Server Running         ║
╠════════════════════════════════════════╣
║   Port: ${PORT}
║   Env: ${process.env.NODE_ENV || "development"}
║   LLM Provider: openai
║   Deepeval URL: ${ENV.DEEPEVAL_URL}
╠════════════════════════════════════════╣
║   POST /api/llm/eval    (LLM + Eval)   ║
║   POST /api/rag/eval    (RAG + Eval)   ║
║   POST /api/eval-only   (Direct Eval)  ║
║   GET  /api/metrics     (Available)    ║
║   GET  /api/health      (Status)       ║
╚════════════════════════════════════════╝
  `);
});
export default app;
