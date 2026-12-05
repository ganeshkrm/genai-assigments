import axios from "axios";
import { ENV } from "../config/env.js";
/**
 * Call OpenAI API
 */
async function callOpenAI(prompt, model, temperature = 0.7) {
    const res = await axios.post("https://api.openai.com/v1/chat/completions", {
        model,
        messages: [{ role: "user", content: prompt }],
        temperature
    }, {
        headers: {
            Authorization: `Bearer ${ENV.OPENAI_API_KEY}`,
            "Content-Type": "application/json"
        }
    });
    return res.data.choices[0].message.content;
}
/**
 * Call Groq API
 */
async function callGroq(prompt, model, temperature = 0.7) {
    const res = await axios.post("https://api.groq.com/openai/v1/chat/completions", {
        model,
        messages: [{ role: "user", content: prompt }],
        temperature
    }, {
        headers: {
            Authorization: `Bearer ${ENV.GROQ_API_KEY}`,
            "Content-Type": "application/json"
        }
    });
    return res.data.choices[0].message.content;
}
/**
 * Groq model prefixes. Mirrors the Python server's routing so that
 * `openai/gpt-oss-*` (served by Groq) is treated as Groq, not OpenAI.
 */
const GROQ_PREFIXES = ["llama-", "mixtral-", "gemma", "qwen", "openai/"];
/**
 * Determine which provider to use based on model name
 */
export function getProvider(model) {
    if (GROQ_PREFIXES.some(prefix => model.startsWith(prefix))) {
        return "groq";
    }
    // Default to OpenAI for bare gpt-* models
    return "openai";
}
/**
 * Call LLM with provider selection
 */
export async function callLLM(prompt, model, temperature) {
    const selectedModel = model || ENV.LLM_MODEL; // Default generation model (env-configurable)
    const selectedTemperature = temperature !== undefined ? temperature : 0.7; // Default temperature
    if (!prompt || prompt.trim() === "") {
        throw new Error("Prompt cannot be empty");
    }
    if (!selectedModel || selectedModel.trim() === "") {
        throw new Error(`Invalid model: "${selectedModel}". Model cannot be empty.`);
    }
    const provider = getProvider(selectedModel);
    console.log(`Using provider: ${provider}, model: ${selectedModel}, temperature: ${selectedTemperature}`);
    try {
        if (provider === "groq") {
            return await callGroq(prompt, selectedModel, selectedTemperature);
        }
        else {
            return await callOpenAI(prompt, selectedModel, selectedTemperature);
        }
    }
    catch (err) {
        if (axios.isAxiosError(err)) {
            throw new Error(`LLM API Error: ${err.response?.status} - ${err.response?.data?.error?.message || err.message}`);
        }
        throw err;
    }
}
