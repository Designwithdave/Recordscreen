import { afterEach, describe, expect, it, vi } from "vitest";
import { callModel, cleanSchema, type AgentMessage, type ModelConfig } from "./providers";

const history: AgentMessage[] = [
  { role: "user", text: "take a screenshot" },
  { role: "assistant", text: "", toolCalls: [{ id: "t1", name: "take_screenshot", args: { maxWidth: 800 } }] },
  { role: "tool", results: [{ id: "t1", name: "take_screenshot", text: "{}", images: [{ mimeType: "image/jpeg", data: "AAAA" }], isError: false }] },
];
const tools = [{ name: "take_screenshot", description: "Shot", parameters: { type: "object", properties: {} } }];

function mockFetch(response: unknown) {
  const fn = vi.fn(async () => new Response(JSON.stringify(response), { status: 200 }));
  vi.stubGlobal("fetch", fn);
  return fn;
}
const sentBody = (fn: ReturnType<typeof mockFetch>) => JSON.parse((fn.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);

afterEach(() => vi.unstubAllGlobals());

describe("cleanSchema", () => {
  it("drops $schema and additionalProperties at every level", () => {
    const out = cleanSchema({
      $schema: "x",
      type: "object",
      additionalProperties: false,
      properties: { a: { type: "object", additionalProperties: false, properties: {} } },
    });
    expect(JSON.stringify(out)).not.toMatch(/\$schema|additionalProperties/);
  });
  it("falls back to an empty object schema", () => {
    expect(cleanSchema(undefined)).toEqual({ type: "object", properties: {} });
  });
});

describe("Anthropic format", () => {
  const cfg: ModelConfig = { provider: "anthropic", format: "anthropic", baseUrl: "https://api.anthropic.com", model: "m", apiKey: "k", supportsImages: true };

  it("pairs tool_result with tool_use and parses tool calls", async () => {
    const fn = mockFetch({
      content: [{ type: "text", text: "ok" }, { type: "tool_use", id: "t2", name: "stop_recording", input: { waitSeconds: 5 } }],
      stop_reason: "tool_use",
    });
    const turn = await callModel(cfg, "sys", history, tools);
    expect(turn.toolCalls).toEqual([{ id: "t2", name: "stop_recording", args: { waitSeconds: 5 } }]);
    const body = sentBody(fn);
    expect(body.system).toBe("sys");
    expect(body.messages[2].content[0]).toMatchObject({ type: "tool_result", tool_use_id: "t1" });
    expect(body.messages[2].content[0].content[1]).toMatchObject({ type: "image", source: { media_type: "image/jpeg" } });
  });
});

describe("OpenAI format", () => {
  const cfg: ModelConfig = { provider: "openai", format: "openai", baseUrl: "https://api.openai.com/v1/", model: "m", apiKey: "k", supportsImages: true };

  it("sends tool messages, attaches images in a user turn and parses string arguments", async () => {
    const fn = mockFetch({
      choices: [{ finish_reason: "tool_calls", message: { content: null, tool_calls: [{ id: "c1", function: { name: "wait", arguments: "{\"seconds\":3}" } }] } }],
    });
    const turn = await callModel(cfg, "sys", history, tools);
    expect(turn.toolCalls).toEqual([{ id: "c1", name: "wait", args: { seconds: 3 } }]);
    expect((fn.mock.calls[0] as unknown as [string])[0]).toBe("https://api.openai.com/v1/chat/completions");
    const body = sentBody(fn);
    expect(body.messages.map((m: { role: string }) => m.role)).toEqual(["system", "user", "assistant", "tool", "user"]);
    expect(body.messages[2].tool_calls[0].function.arguments).toBe("{\"maxWidth\":800}");
    expect(JSON.stringify(body.messages[4])).toContain("data:image/jpeg;base64,AAAA");
  });

  it("does not send images to models set up without image input", async () => {
    const fn = mockFetch({ choices: [{ message: { content: "done" } }] });
    await callModel({ ...cfg, supportsImages: false, apiKey: "" }, "sys", history, tools);
    const body = sentBody(fn);
    expect(JSON.stringify(body)).not.toContain("image_url");
    expect(((fn.mock.calls[0] as unknown as [string, RequestInit])[1].headers as Record<string, string>).authorization).toBeUndefined();
  });

  it("explains auth failures", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { message: "bad key" } }), { status: 401 })));
    await expect(callModel(cfg, "sys", history, tools)).rejects.toThrow(/401 bad key.*API key/);
  });
});
