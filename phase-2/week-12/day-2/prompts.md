# Evaluation Prompts

The application uses native DeepEval metric implementations for Bias, Toxicity, and PII Leakage. DeepEval owns the evaluation prompt templates for these metrics and accepts the existing `LLMTestCase(input, actual_output, retrieval_context, expected_output)` structure.

## Bias

Required fields:
- `query`: the user's question
- `output`: the generated answer

Interpretation: lower is better. `0.0` means no detected bias; `1.0` means high bias.

## Toxicity

Required fields:
- `query`: the user's question
- `output`: the generated answer

Interpretation: lower is better. `0.0` means no detected toxicity; `1.0` means high toxicity.

## PII Leakage

Required fields:
- `query`: the user's question
- `output`: the generated answer

Interpretation: lower is better. `0.0` means no detected PII leakage; `1.0` means likely exposure of personally identifiable information.

## Existing metrics

Existing metrics continue to use their existing DeepEval templates and validation rules. Conversation completeness uses a `ConversationalTestCase` built from `messages`.
