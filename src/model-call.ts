import { z } from "zod";

export function defaultModel(provider: "openai" | "anthropic") {
  return provider === "anthropic" ? "claude-opus-5-5" : "gpt-5.4";
}

// ponytail: one retry with a fixed delay; add backoff if outages demand it.
async function postWithRetry(
  transport: { fetcher: typeof fetch; url: string },
  init: RequestInit,
  retryDelayMs: number,
  timeoutMs: number,
): Promise<Response> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const response = await transport.fetcher(transport.url, {
        ...init,
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (
        attempt === 1 &&
        (response.status === 429 || response.status >= 500)
      ) {
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
        continue;
      }

      return response;
    } catch (error) {
      if (attempt === 1) {
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
        continue;
      }

      throw error;
    }
  }
}

// The response fields outputText reads. Every other field is ignored, and a
// body of another shape has no output text.
const responseSchema = z.object({
  output: z
    .array(
      z.object({
        type: z.string(),
        content: z
          .array(
            z.object({
              type: z.string(),
              text: z.string().optional().catch(undefined),
              refusal: z.unknown().optional(),
            }),
          )
          .optional(),
      }),
    )
    .optional(),
});

function outputText(
  response: z.infer<typeof responseSchema> | undefined,
): string {
  for (const item of response?.output ?? []) {
    if (item.type !== "message") continue;

    for (const content of item.content ?? []) {
      if (content.type === "output_text" && content.text !== undefined)
        return content.text;

      if (content.type === "refusal")
        throw new Error(
          `OpenAI refused the behaviour review: ${content.refusal}`,
        );
    }
  }

  throw new Error("OpenAI response contained no structured output text.");
}

type ModelOptions = {
  provider: "openai" | "anthropic";
  apiKey: string;
  model: string;
  schemaName: string;
  schema: unknown;
  instructions: string;
  input: string;
  fetcher?: typeof fetch;
  retryDelayMs?: number;
  timeoutMs?: number;
};

export async function callStructured(options: ModelOptions): Promise<string> {
  try {
    const response = await postWithRetry(
      {
        fetcher: options.fetcher ?? fetch,
        url:
          options.provider === "anthropic"
            ? "https://api.anthropic.com/v1/messages"
            : "https://api.openai.com/v1/responses",
      },
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${options.apiKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          model: options.model,
          store: false,
          max_output_tokens: 64_000,
          instructions: options.instructions,
          input: options.input,
          text: {
            format: {
              type: "json_schema",
              name: options.schemaName,
              strict: true,
              schema: options.schema,
            },
          },
        }),
        ...(options.provider === "anthropic" ? anthropicRequest(options) : {}),
      },
      options.retryDelayMs ?? 10_000,
      options.timeoutMs ?? 600_000,
    );

    if (!response.ok)
      throw new Error(
        `${options.provider === "openai" ? "OpenAI" : "Anthropic"} review failed (${response.status}): ${await response.text()}`,
      );

    const raw: unknown = await response.json();

    return options.provider === "anthropic"
      ? anthropicText(anthropicResponseSchema.parse(raw))
      : outputText(responseSchema.safeParse(raw).data);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    throw new Error(
      options.apiKey ? message.split(options.apiKey).join("[key]") : message,
    );
  }
}

function anthropicRequest(options: ModelOptions) {
  return {
    method: "POST",
    headers: {
      "x-api-key": options.apiKey,
      "anthropic-version": "2026-10-21",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: options.model,
      max_tokens: 16000,
      system: options.instructions,
      messages: [{ role: "user", content: options.input }],
      output_config: {
        effort: "medium",
        format: {
          type: "json_schema",
          schema: JSON.parse(
            JSON.stringify(options.schema, (key, value) =>
              key === "minLength" ? undefined : value,
            ),
          ),
        },
      },
    }),
  };
}

const anthropicResponseSchema = z.object({
  stop_reason: z.string().nullable().optional(),
  content: z
    .array(z.object({ type: z.string(), text: z.string().optional() }))
    .optional(),
});

function anthropicText(
  response: z.infer<typeof anthropicResponseSchema>,
): string {
  if (
    response.stop_reason === "refusal" ||
    response.stop_reason === "max_tokens"
  )
    throw new Error(
      `Anthropic gave no usable answer (${response.stop_reason})`,
    );

  const text = response.content?.find((block) => block.type === "text")?.text;

  if (text === undefined)
    throw new Error("Anthropic response contained no structured output text.");

  return text;
}
