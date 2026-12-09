---
name: add-ai-tool
description: Give the chat assistant a new tool with a zod input schema and a test that uses the AI SDK mock model. Use when the assistant must read or change app data.
---

# Add an AI tool

1. Input schema in `src/modules/chat/model.ts`, inside `ChatModel`:
   - Every field has `.describe('...')`. The model reads these.
   - Bound everything: string lengths, number ranges, array sizes. The model sends whatever it likes.
2. Tool in `createChatTools` in `src/modules/chat/service.ts`:
   - `tool({ description, inputSchema: ChatModel.<name>Input, execute })`.
   - `execute` calls a module service. It never queries the database directly and never imports Elysia.
   - Return only what the model needs. Trim long text, as `searchNotes` does with `excerpt`.
   - A tool that changes data: say so in `description`, and decide whether the frontend must confirm first (AI SDK tool approval) before shipping it.
3. If the tool needs another service, add it to `createChatService`'s options and pass it from `src/app.ts`.
4. Test in `src/modules/chat/chat.test.ts` with `MockLanguageModelV4`:
   - First stream: a `tool-call` part with `toolName` and JSON `input`, then `finish` with `tool-calls`.
   - Second stream: text parts, then `finish` with `stop`.
   - Assert the `tool-output-available` event carries data from the test database.
   - Add a case where the model sends input outside the schema. The stream then carries a `tool-input-error` event and `execute` never runs (see the existing test).
5. Update `instructions` in `service.ts` if the assistant should know when to use the tool.
6. Optional: teach `src/ai/demo-model.ts` to call the tool so `AI_PROVIDER=mock bun run dev` shows it.
7. `bun run check`.
