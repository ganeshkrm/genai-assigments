# Conversation Completeness

Evaluates whether an assistant's responses cover everything the user asked across a
multi-turn conversation. **Higher is better** — `1.0` = fully complete.
Requires `messages` (a list of `{role, content}` turns); `output` is not required.

## Complete conversation example

Request — `POST /api/eval-only`:
```json
{ "metric": "conversation_completeness",
  "messages": [
    { "role": "user", "content": "What is Selenium?" },
    { "role": "assistant", "content": "Selenium is a web automation framework." },
    { "role": "user", "content": "What languages does it support?" },
    { "role": "assistant", "content": "Python, Java, JavaScript, C#, and Ruby." }
  ] }
```
Response:
```json
{ "evaluation": { "metric": "conversation_completeness", "score": 1,
  "explanation": "The score is 1.0 because the LLM response fully addressed the user's request by defining Selenium and enumerating the programming languages it supports." } }
```
→ **score 1.00** (complete), as expected. Built internally as a DeepEval
`ConversationalTestCase` from the `messages` turns.
