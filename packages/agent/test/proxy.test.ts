import {
	type AssistantMessage,
	type Context,
	type Model,
	type StopReason,
} from "@mariozechner/pi-ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ProxyAssistantMessageEvent, type ProxyStreamOptions, streamProxy } from "../src/proxy.js";

// Mock global fetch
const originalFetch = global.fetch;

// Helper to create a mock Model
const createMockModel = (id = "test-model"): Model<any> => ({
	id,
	name: "Test Model",
	api: "test-api",
	provider: "test-provider",
	baseUrl: "https://api.test.com",
	reasoning: false,
	input: ["text"],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	contextWindow: 4096,
	maxTokens: 2048,
});

// Helper to create a mock Context
const createMockContext = (): Context => ({
	messages: [
		{
			role: "user",
			content: [{ type: "text", text: "Hello" }],
			timestamp: Date.now(),
		},
	],
});

// Helper to create mock ProxyStreamOptions
const createMockOptions = (): ProxyStreamOptions => ({
	authToken: "test-token",
	proxyUrl: "https://proxy.example.com",
	temperature: 0.7,
	maxTokens: 100,
});

describe("streamProxy", () => {
	beforeEach(() => {
		// Reset mocks before each test
		global.fetch = vi.fn();
	});

	afterEach(() => {
		// Restore original fetch
		global.fetch = originalFetch;
		vi.restoreAllMocks();
	});

	// Helper to create a ReadableStream from an array of events
	function createMockStream(events: ProxyAssistantMessageEvent[]) {
		const encoder = new TextEncoder();
		return new ReadableStream({
			start(controller) {
				for (const event of events) {
					const json = JSON.stringify(event);
					const data = `data: ${json}\n\n`;
					controller.enqueue(encoder.encode(data));
				}
				controller.close();
			},
		});
	}

	it("should stream text response correctly", async () => {
		const model = createMockModel();
		const context = createMockContext();
		const options = createMockOptions();

		const events: ProxyAssistantMessageEvent[] = [
			{ type: "start" },
			{ type: "text_start", contentIndex: 0 },
			{ type: "text_delta", contentIndex: 0, delta: "Hello" },
			{ type: "text_delta", contentIndex: 0, delta: " World" },
			{ type: "text_end", contentIndex: 0, contentSignature: "sig-123" },
			{
				type: "done",
				reason: "stop",
				usage: {
					input: 10,
					output: 5,
					cacheRead: 0,
					cacheWrite: 0,
					totalTokens: 15,
					cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
				},
			},
		];

		const mockResponse = {
			ok: true,
			body: createMockStream(events),
		};

		(global.fetch as any).mockResolvedValue(mockResponse);

		const stream = streamProxy(model, context, options);
		const resultEvents: any[] = [];
		const snapshots: any[] = [];

		for await (const event of stream) {
			resultEvents.push(event);
			// Snapshot the event to capture partial state at this moment
			snapshots.push(JSON.parse(JSON.stringify(event)));
		}

		expect(global.fetch).toHaveBeenCalledWith(
			"https://proxy.example.com/api/stream",
			expect.objectContaining({
				method: "POST",
				headers: {
					Authorization: "Bearer test-token",
					"Content-Type": "application/json",
				},
				body: expect.any(String),
			}),
		);

		// Verify body content
		const fetchCall = (global.fetch as any).mock.calls[0];
		const body = JSON.parse(fetchCall[1].body);
		expect(body).toEqual({
			model: expect.objectContaining({ id: "test-model" }),
			context: expect.objectContaining({ messages: expect.any(Array) }),
			options: {
				temperature: 0.7,
				maxTokens: 100,
				reasoning: undefined,
			},
		});

		// Verify events
		expect(snapshots).toHaveLength(6);
		expect(snapshots[0]).toEqual(expect.objectContaining({
			type: "start",
			partial: expect.objectContaining({ role: "assistant" }),
		}));
		expect(snapshots[1]).toEqual(expect.objectContaining({
			type: "text_start",
			contentIndex: 0,
			partial: expect.objectContaining({
				content: expect.arrayContaining([expect.objectContaining({ type: "text" })]),
			}),
		}));
		expect(snapshots[2]).toEqual(expect.objectContaining({
			type: "text_delta",
			contentIndex: 0,
			delta: "Hello",
		}));
		expect(snapshots[3]).toEqual(expect.objectContaining({
			type: "text_delta",
			contentIndex: 0,
			delta: " World",
		}));
		expect(snapshots[4]).toEqual(expect.objectContaining({
			type: "text_end",
			contentIndex: 0,
			content: "Hello World",
		}));
		expect(snapshots[5]).toEqual(expect.objectContaining({
			type: "done",
			reason: "stop",
			message: expect.objectContaining({
				content: [{ type: "text", text: "Hello World", textSignature: "sig-123" }],
				stopReason: "stop",
				usage: expect.objectContaining({ totalTokens: 15 }),
			}),
		}));
	});

	it("should handle proxy error response", async () => {
		const model = createMockModel();
		const context = createMockContext();
		const options = createMockOptions();

		const mockResponse = {
			ok: false,
			status: 500,
			statusText: "Internal Server Error",
			json: async () => ({ error: "Something went wrong" }),
		};

		(global.fetch as any).mockResolvedValue(mockResponse);

		const stream = streamProxy(model, context, options);
		const resultEvents: any[] = [];

		try {
			for await (const event of stream) {
				resultEvents.push(event);
			}
		} catch (e) {
			// Stream might not throw directly but emit error event, let's see implementation
            // The implementation emits an error event
		}

		expect(resultEvents).toHaveLength(1);
		expect(resultEvents[0]).toEqual({
			type: "error",
			reason: "error",
			error: expect.objectContaining({
				errorMessage: "Proxy error: Something went wrong",
				stopReason: "error",
			}),
		});
	});

	it("should handle network error", async () => {
		const model = createMockModel();
		const context = createMockContext();
		const options = createMockOptions();

		(global.fetch as any).mockRejectedValue(new Error("Network failure"));

		const stream = streamProxy(model, context, options);
		const resultEvents: any[] = [];

		for await (const event of stream) {
			resultEvents.push(event);
		}

		expect(resultEvents).toHaveLength(1);
		expect(resultEvents[0]).toEqual({
			type: "error",
			reason: "error",
			error: expect.objectContaining({
				errorMessage: "Network failure",
				stopReason: "error",
			}),
		});
	});

    it("should handle abort signal", async () => {
        const model = createMockModel();
        const context = createMockContext();
        const controller = new AbortController();
        const options = { ...createMockOptions(), signal: controller.signal };

        // Create a stream that hangs to allow abort
        const encoder = new TextEncoder();
        let streamController: ReadableStreamDefaultController<Uint8Array>;
        const bodyStream = new ReadableStream<Uint8Array>({
            start(controller) {
                streamController = controller;
                controller.enqueue(encoder.encode("data: " + JSON.stringify({ type: "start" }) + "\n\n"));
            },
            cancel(reason) {
                // Should be called when abort happens
            }
        });

        const mockResponse = {
            ok: true,
            body: bodyStream,
        };

        (global.fetch as any).mockResolvedValue(mockResponse);

        const stream = streamProxy(model, context, options);
        const iterator = stream[Symbol.asyncIterator]();

        // Get first event
        const first = await iterator.next();
        expect(first.value).toEqual({
            type: "start",
            partial: expect.any(Object),
        });

        // Trigger abort
        controller.abort();

        // Next read should be error or done
        const second = await iterator.next();

        expect(second.value).toEqual({
            type: "error",
            reason: "aborted",
            error: expect.objectContaining({
                stopReason: "aborted",
                errorMessage: "Request aborted by user",
            }),
        });

        // Should be done
        const third = await iterator.next();
        expect(third.done).toBe(true);
    });

	it("should stream tool calls correctly", async () => {
		const model = createMockModel();
		const context = createMockContext();
		const options = createMockOptions();

		const events: ProxyAssistantMessageEvent[] = [
			{ type: "start" },
			{ type: "toolcall_start", contentIndex: 0, id: "call-1", toolName: "calculator" },
			{ type: "toolcall_delta", contentIndex: 0, delta: '{"a":' },
			{ type: "toolcall_delta", contentIndex: 0, delta: '1}' },
			{ type: "toolcall_end", contentIndex: 0 },
			{
				type: "done",
				reason: "toolUse",
				usage: {
					input: 10,
					output: 10,
					cacheRead: 0,
					cacheWrite: 0,
					totalTokens: 20,
					cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
				},
			},
		];

		const mockResponse = {
			ok: true,
			body: createMockStream(events),
		};

		(global.fetch as any).mockResolvedValue(mockResponse);

		const stream = streamProxy(model, context, options);
		const resultEvents: any[] = [];

		for await (const event of stream) {
			resultEvents.push(event);
		}

		expect(resultEvents).toHaveLength(6);
		// Check tool call assembly
		const finalEvent = resultEvents[5];
		expect(finalEvent.type).toBe("done");
		expect(finalEvent.message.content[0]).toEqual({
			type: "toolCall",
			id: "call-1",
			name: "calculator",
			arguments: { a: 1 },
		});
	});

    it("should stream thinking correctly", async () => {
		const model = createMockModel();
		const context = createMockContext();
		const options = createMockOptions();

		const events: ProxyAssistantMessageEvent[] = [
			{ type: "start" },
			{ type: "thinking_start", contentIndex: 0 },
			{ type: "thinking_delta", contentIndex: 0, delta: "Hmm..." },
            { type: "thinking_end", contentIndex: 0, contentSignature: "sig-think" },
			{
				type: "done",
				reason: "stop",
				usage: {
					input: 10,
					output: 5,
					cacheRead: 0,
					cacheWrite: 0,
					totalTokens: 15,
					cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
				},
			},
		];

		const mockResponse = {
			ok: true,
			body: createMockStream(events),
		};

		(global.fetch as any).mockResolvedValue(mockResponse);

		const stream = streamProxy(model, context, options);
		const resultEvents: any[] = [];

		for await (const event of stream) {
			resultEvents.push(event);
		}

		expect(resultEvents).toHaveLength(5);
        expect(resultEvents[1].type).toBe("thinking_start");
        expect(resultEvents[2].type).toBe("thinking_delta");
        expect(resultEvents[2].delta).toBe("Hmm...");
        expect(resultEvents[3].type).toBe("thinking_end");
        expect(resultEvents[3].content).toBe("Hmm...");
        expect(resultEvents[4].message.content[0]).toEqual({
            type: "thinking",
            thinking: "Hmm...",
            thinkingSignature: "sig-think",
        });
	});
});
