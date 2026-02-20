import { beforeEach, describe, expect, it, vi } from "vitest";
import {
	type ApiProvider,
	clearApiProviders,
	getApiProvider,
	getApiProviders,
	registerApiProvider,
	unregisterApiProviders,
} from "../src/api-registry.js";
import type { Api, Context, Model, StreamOptions } from "../src/types.js";

// Mock stream function
const mockStream = vi.fn();
const mockStreamSimple = vi.fn();

// Helper to create a dummy provider
const createProvider = (apiName: Api): ApiProvider<any, any> => ({
	api: apiName,
	stream: mockStream,
	streamSimple: mockStreamSimple,
});

describe("API Registry", () => {
	beforeEach(() => {
		clearApiProviders();
		vi.clearAllMocks();
	});

	it("should register and retrieve a provider", () => {
		const provider = createProvider("openai");
		registerApiProvider(provider);

		const retrieved = getApiProvider("openai");
		expect(retrieved).toBeDefined();
		expect(retrieved?.api).toBe("openai");
	});

	it("should return undefined for unregistered provider", () => {
		const retrieved = getApiProvider("anthropic");
		expect(retrieved).toBeUndefined();
	});

	it("should retrieve all registered providers", () => {
		const provider1 = createProvider("openai");
		const provider2 = createProvider("anthropic");
		registerApiProvider(provider1);
		registerApiProvider(provider2);

		const providers = getApiProviders();
		expect(providers).toHaveLength(2);
		expect(providers.map((p) => p.api)).toContain("openai");
		expect(providers.map((p) => p.api)).toContain("anthropic");
	});

	it("should overwrite existing provider with same API", () => {
		const provider1 = createProvider("openai");
		registerApiProvider(provider1, "source1");

		const provider2 = createProvider("openai");
		// Register again with same API key
		registerApiProvider(provider2, "source2");

		const providers = getApiProviders();
		expect(providers).toHaveLength(1);
		expect(providers[0].api).toBe("openai");

		// Verify sourceId was updated internally (although not directly exposed on the returned object,
		// we can verify behavior through unregister)
		unregisterApiProviders("source1");
		expect(getApiProvider("openai")).toBeDefined();

		unregisterApiProviders("source2");
		expect(getApiProvider("openai")).toBeUndefined();
	});

	it("should unregister providers by sourceId", () => {
		const provider1 = createProvider("openai");
		const provider2 = createProvider("anthropic");
		const provider3 = createProvider("google");

		registerApiProvider(provider1, "source-a");
		registerApiProvider(provider2, "source-a");
		registerApiProvider(provider3, "source-b");

		unregisterApiProviders("source-a");

		expect(getApiProvider("openai")).toBeUndefined();
		expect(getApiProvider("anthropic")).toBeUndefined();
		expect(getApiProvider("google")).toBeDefined();
	});

	it("should clear all providers", () => {
		const provider1 = createProvider("openai");
		const provider2 = createProvider("anthropic");
		registerApiProvider(provider1);
		registerApiProvider(provider2);

		clearApiProviders();

		expect(getApiProviders()).toHaveLength(0);
	});

	describe("Wrapped Stream Functions", () => {
		it("should wrap stream function and check API mismatch", () => {
			const provider = createProvider("openai");
			registerApiProvider(provider);

			const registered = getApiProvider("openai");
			expect(registered).toBeDefined();

			const mismatchedModel = { api: "anthropic" } as Model<any>;
			const context = {} as Context;
			const options = {} as StreamOptions;

			expect(() => {
				registered!.stream(mismatchedModel, context, options);
			}).toThrow("Mismatched api: anthropic expected openai");
		});

		it("should wrap streamSimple function and check API mismatch", () => {
			const provider = createProvider("openai");
			registerApiProvider(provider);

			const registered = getApiProvider("openai");
			expect(registered).toBeDefined();

			const mismatchedModel = { api: "anthropic" } as Model<any>;
			const context = {} as Context;
			const options = {} as StreamOptions;

			expect(() => {
				registered!.streamSimple(mismatchedModel, context, options);
			}).toThrow("Mismatched api: anthropic expected openai");
		});

		it("should call original stream function if API matches", () => {
			const provider = createProvider("openai");
			registerApiProvider(provider);

			const registered = getApiProvider("openai");
			expect(registered).toBeDefined();

			const matchedModel = { api: "openai" } as Model<any>;
			const context = {} as Context;
			const options = {} as StreamOptions;

			registered!.stream(matchedModel, context, options);
			expect(mockStream).toHaveBeenCalledWith(matchedModel, context, options);
		});
	});
});
