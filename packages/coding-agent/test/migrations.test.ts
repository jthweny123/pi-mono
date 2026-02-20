import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { migrateAuthToAuthJson, migrateSessionsFromAgentRoot } from "../src/migrations.js";

// The environment variable name that getAgentDir uses
const ENV_AGENT_DIR = "PI_CODING_AGENT_DIR";

describe("migrations", () => {
	let tempDir: string;
	let originalEnv: string | undefined;

	beforeEach(() => {
		// Create a temporary directory for each test
		tempDir = join(tmpdir(), `pi-test-migrations-${Date.now()}-${Math.random().toString(36).slice(2)}`);
		mkdirSync(tempDir, { recursive: true });

		// Mock the environment variable to point to our temp dir
		originalEnv = process.env[ENV_AGENT_DIR];
		process.env[ENV_AGENT_DIR] = tempDir;
	});

	afterEach(() => {
		// Restore environment variable
		if (originalEnv === undefined) {
			delete process.env[ENV_AGENT_DIR];
		} else {
			process.env[ENV_AGENT_DIR] = originalEnv;
		}

		// Clean up temp directory
		if (existsSync(tempDir)) {
			try {
				rmSync(tempDir, { recursive: true, force: true });
			} catch (err) {
				console.warn(`Failed to clean up temp dir ${tempDir}:`, err);
			}
		}

		vi.restoreAllMocks();
	});

	function writeJson(filename: string, data: any) {
		writeFileSync(join(tempDir, filename), JSON.stringify(data, null, 2));
	}

	function readJson(filename: string) {
		const path = join(tempDir, filename);
		if (!existsSync(path)) return null;
		return JSON.parse(readFileSync(path, "utf-8"));
	}

	describe("migrateAuthToAuthJson", () => {
		test("does nothing if auth.json already exists", () => {
			writeJson("auth.json", { existing: "data" });
			writeJson("oauth.json", { provider: { access: "token" } }); // Should be ignored

			const migrated = migrateAuthToAuthJson();

			expect(migrated).toEqual([]);
			expect(readJson("auth.json")).toEqual({ existing: "data" });
			expect(existsSync(join(tempDir, "oauth.json"))).toBe(true);
			expect(existsSync(join(tempDir, "oauth.json.migrated"))).toBe(false);
		});

		test("migrates oauth.json correctly", () => {
			writeJson("oauth.json", {
				github: {
					access: "gh-access-token",
					refresh: "gh-refresh-token",
					expires: 1234567890
				},
				google: {
					access: "google-access-token"
				}
			});

			const migrated = migrateAuthToAuthJson();

			expect(migrated).toContain("github");
			expect(migrated).toContain("google");
			expect(migrated.length).toBe(2);

			const auth = readJson("auth.json");
			expect(auth).toEqual({
				github: {
					type: "oauth",
					access: "gh-access-token",
					refresh: "gh-refresh-token",
					expires: 1234567890
				},
				google: {
					type: "oauth",
					access: "google-access-token"
				}
			});

			// Check that oauth.json was renamed
			expect(existsSync(join(tempDir, "oauth.json"))).toBe(false);
			expect(existsSync(join(tempDir, "oauth.json.migrated"))).toBe(true);
		});

		test("migrates settings.json apiKeys correctly", () => {
			writeJson("settings.json", {
				theme: "dark",
				apiKeys: {
					anthropic: "sk-ant-123",
					openai: "sk-proj-456"
				}
			});

			const migrated = migrateAuthToAuthJson();

			expect(migrated).toContain("anthropic");
			expect(migrated).toContain("openai");
			expect(migrated.length).toBe(2);

			const auth = readJson("auth.json");
			expect(auth).toEqual({
				anthropic: {
					type: "api_key",
					key: "sk-ant-123"
				},
				openai: {
					type: "api_key",
					key: "sk-proj-456"
				}
			});

			// Check that settings.json was updated (apiKeys removed)
			const settings = readJson("settings.json");
			expect(settings.apiKeys).toBeUndefined();
			expect(settings.theme).toBe("dark");
		});

		test("migrates both oauth.json and settings.json", () => {
			writeJson("oauth.json", {
				github: { access: "gh-token" }
			});
			writeJson("settings.json", {
				apiKeys: {
					anthropic: "sk-ant-123"
				}
			});

			const migrated = migrateAuthToAuthJson();

			expect(migrated).toContain("github");
			expect(migrated).toContain("anthropic");
			expect(migrated.length).toBe(2);

			const auth = readJson("auth.json");
			expect(auth).toEqual({
				github: {
					type: "oauth",
					access: "gh-token"
				},
				anthropic: {
					type: "api_key",
					key: "sk-ant-123"
				}
			});
		});

		test("handles malformed oauth.json gracefully (skips it)", () => {
			writeFileSync(join(tempDir, "oauth.json"), "{ invalid json");
			writeJson("settings.json", {
				apiKeys: { anthropic: "sk-ant-123" }
			});

			const migrated = migrateAuthToAuthJson();

			expect(migrated).toEqual(["anthropic"]);

			// Auth should only contain settings migration
			const auth = readJson("auth.json");
			expect(auth).toEqual({
				anthropic: { type: "api_key", key: "sk-ant-123" }
			});

			// oauth.json should remain untouched (not renamed) because migration failed
			expect(existsSync(join(tempDir, "oauth.json"))).toBe(true);
		});

		test("handles malformed settings.json gracefully (skips it)", () => {
			writeJson("oauth.json", { github: { access: "gh-token" } });
			writeFileSync(join(tempDir, "settings.json"), "{ invalid json");

			const migrated = migrateAuthToAuthJson();

			expect(migrated).toEqual(["github"]);

			// Auth should only contain oauth migration
			const auth = readJson("auth.json");
			expect(auth).toEqual({
				github: { type: "oauth", access: "gh-token" }
			});
		});

		test("does not migrate if no relevant files exist", () => {
			const migrated = migrateAuthToAuthJson();
			expect(migrated).toEqual([]);
			expect(existsSync(join(tempDir, "auth.json"))).toBe(false);
		});

		test("ignores non-string api keys in settings.json", () => {
			writeJson("settings.json", {
				apiKeys: {
					valid: "key",
					invalid: 123,
					alsoInvalid: { key: "value" }
				}
			});

			const migrated = migrateAuthToAuthJson();

			expect(migrated).toEqual(["valid"]);
			const auth = readJson("auth.json");
			expect(auth).toEqual({
				valid: { type: "api_key", key: "key" }
			});
		});

		test("oauth migration takes precedence over settings migration for same provider", () => {
			// This scenario shouldn't really happen in practice (oauth vs api_key for same provider),
			// but code says: if (!migrated[provider] && ...)
			writeJson("oauth.json", {
				github: { access: "oauth-token" }
			});
			writeJson("settings.json", {
				apiKeys: {
					github: "api-key-token" // Should be ignored as oauth already claimed "github"
				}
			});

			const migrated = migrateAuthToAuthJson();

			expect(migrated).toEqual(["github"]); // Only listed once
			const auth = readJson("auth.json");

			// Should be the oauth version
			expect(auth.github).toEqual({
				type: "oauth",
				access: "oauth-token"
			});
		});
	});

	describe("migrateSessionsFromAgentRoot", () => {
		test("does nothing if no jsonl files in agent root", () => {
			// Setup some other files
			writeFileSync(join(tempDir, "auth.json"), "{}");
			mkdirSync(join(tempDir, "sessions"));

			migrateSessionsFromAgentRoot();

			// Should just pass without error
			expect(existsSync(join(tempDir, "auth.json"))).toBe(true);
		});

		test("migrates valid session file to correct directory", () => {
			const cwd = "/users/test/project";
			// Expected directory name based on encoding logic:
			// --${cwd.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--
			// --users-test-project--
			const expectedDirName = "--users-test-project--";
			const expectedDirPath = join(tempDir, "sessions", expectedDirName);

			const sessionContent = JSON.stringify({ type: "session", cwd }) + "\n" + JSON.stringify({ type: "event" });
			const filename = "session-123.jsonl";

			writeFileSync(join(tempDir, filename), sessionContent);

			migrateSessionsFromAgentRoot();

			// File should be gone from root
			expect(existsSync(join(tempDir, filename))).toBe(false);

			// Directory should exist
			expect(existsSync(expectedDirPath)).toBe(true);

			// File should exist in new location
			expect(existsSync(join(expectedDirPath, filename))).toBe(true);

			// Content should be preserved
			expect(readFileSync(join(expectedDirPath, filename), "utf-8")).toBe(sessionContent);
		});

		test("migrates valid session file with Windows path", () => {
			const cwd = "C:\\Users\\Test\\Project";
			// Encoded: --C--Users-Test-Project--
			// replace(/^[/\\]/, "") removes nothing if it starts with C
			// replace(/[/\\:]/g, "-") replaces : and \ with -
			const expectedDirName = "--C--Users-Test-Project--";
			const expectedDirPath = join(tempDir, "sessions", expectedDirName);

			const sessionContent = JSON.stringify({ type: "session", cwd }) + "\n";
			const filename = "windows-session.jsonl";

			writeFileSync(join(tempDir, filename), sessionContent);

			migrateSessionsFromAgentRoot();

			expect(existsSync(join(tempDir, filename))).toBe(false);
			expect(existsSync(join(expectedDirPath, filename))).toBe(true);
		});

		test("ignores files without valid session header", () => {
			const filename = "invalid.jsonl";
			const content = JSON.stringify({ type: "not-session" }) + "\n";
			writeFileSync(join(tempDir, filename), content);

			migrateSessionsFromAgentRoot();

			// Should still be in root
			expect(existsSync(join(tempDir, filename))).toBe(true);
		});

		test("ignores files with empty content", () => {
			const filename = "empty.jsonl";
			writeFileSync(join(tempDir, filename), "");

			migrateSessionsFromAgentRoot();

			expect(existsSync(join(tempDir, filename))).toBe(true);
		});

		test("ignores files where cwd is missing", () => {
			const filename = "no-cwd.jsonl";
			const content = JSON.stringify({ type: "session" }) + "\n"; // No cwd
			writeFileSync(join(tempDir, filename), content);

			migrateSessionsFromAgentRoot();

			expect(existsSync(join(tempDir, filename))).toBe(true);
		});

		test("does not overwrite existing file in target", () => {
			const cwd = "/test/project";
			const expectedDirName = "--test-project--";
			const expectedDirPath = join(tempDir, "sessions", expectedDirName);

			mkdirSync(expectedDirPath, { recursive: true });

			const filename = "session.jsonl";
			const oldContent = "old content";
			const newContent = JSON.stringify({ type: "session", cwd }) + "\nnew content";

			writeFileSync(join(expectedDirPath, filename), oldContent);
			writeFileSync(join(tempDir, filename), newContent);

			migrateSessionsFromAgentRoot();

			// Original file in root should still exist (migration skipped)
			expect(existsSync(join(tempDir, filename))).toBe(true);

			// Target file should not be changed
			expect(readFileSync(join(expectedDirPath, filename), "utf-8")).toBe(oldContent);
		});
	});
});
