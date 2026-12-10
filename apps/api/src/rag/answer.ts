import { config } from "../config.js";
import { openai } from "../lib/openai.js";
import { ANSWER_SYSTEM_PROMPT, buildAnswerPrompt, NOT_FOUND_MARKER, REWRITE_SYSTEM_PROMPT } from "./prompt.js";
import type { Passage } from "./retrieve.js";

export interface HistoryTurn {
  role: "user" | "assistant";
  content: string;
}

/**
 * Turn a follow-up ("what about Europe?") into a standalone search query.
 * History is used only here, never as answer material: answers must come from passages.
 */
export async function standaloneQuestion(question: string, history: HistoryTurn[], signal?: AbortSignal): Promise<string> {
  if (history.length === 0) return question;
  try {
    const transcript = history.map((t) => `${t.role === "user" ? "User" : "Assistant"}: ${t.content.slice(0, 1500)}`).join("\n");
    const res = await openai.chat.completions.create(
      {
        model: config.OPENAI_FAST_MODEL,
        reasoning_effort: "low",
        messages: [
          { role: "system", content: REWRITE_SYSTEM_PROMPT },
          { role: "user", content: `<conversation>\n${transcript}\n</conversation>\n\nLatest message: ${question}` },
        ],
      },
      { signal },
    );
    const rewritten = res.choices[0]?.message.content?.trim();
    return rewritten && rewritten.length < 1000 ? rewritten : question;
  } catch (err) {
    if (signal?.aborted) throw err;
    return question; // fall back to the literal question rather than failing the request
  }
}

export interface StreamedAnswer {
  text: string;
  notFound: boolean;
}

/**
 * Stream an answer grounded in the passages. The first few characters are held back
 * until we know whether the model is declaring NOT_FOUND, so the marker never reaches
 * the screen.
 */
export async function streamAnswer(
  question: string,
  standalone: string,
  passages: Passage[],
  onDelta: (text: string) => void,
  signal?: AbortSignal,
): Promise<StreamedAnswer> {
  const stream = await openai.chat.completions.create(
    {
      model: config.OPENAI_CHAT_MODEL,
      reasoning_effort: "low",
      stream: true,
      messages: [
        { role: "system", content: ANSWER_SYSTEM_PROMPT },
        { role: "user", content: buildAnswerPrompt(question, standalone, passages) },
      ],
    },
    { signal },
  );

  let text = "";
  let decided = false;
  let notFound = false;
  for await (const part of stream) {
    const delta = part.choices[0]?.delta?.content ?? "";
    if (!delta) continue;
    text += delta;
    if (!decided) {
      const head = text.trimStart();
      if (head.length < NOT_FOUND_MARKER.length && NOT_FOUND_MARKER.startsWith(head)) continue; // still ambiguous
      decided = true;
      notFound = head.startsWith(NOT_FOUND_MARKER);
      const visible = notFound ? head.slice(NOT_FOUND_MARKER.length).trimStart() : text;
      if (visible) onDelta(visible);
      continue;
    }
    onDelta(delta);
  }
  if (!decided) notFound = text.trim() === "" || text.trimStart().startsWith(NOT_FOUND_MARKER);
  const final = notFound ? text.trimStart().slice(text.trimStart().startsWith(NOT_FOUND_MARKER) ? NOT_FOUND_MARKER.length : 0).trim() : text.trim();
  return { text: final, notFound };
}
