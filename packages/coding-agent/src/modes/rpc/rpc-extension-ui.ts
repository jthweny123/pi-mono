import * as crypto from "node:crypto";
import type {
	ExtensionUIContext,
	ExtensionUIDialogOptions,
	ExtensionWidgetOptions,
} from "../../core/extensions/index.js";
import { type Theme, theme } from "../interactive/theme/theme.js";
import type { RpcExtensionUIRequest, RpcExtensionUIResponse, RpcResponse } from "./rpc-types.js";

/**
 * Output function for RPC messages.
 */
export type RpcOutput = (obj: RpcResponse | RpcExtensionUIRequest | object) => void;

/**
 * Extension UI context implementation for RPC mode.
 * Handles UI requests by sending JSON messages over stdout and waiting for JSON responses on stdin.
 */
export class RpcExtensionUI implements ExtensionUIContext {
	private pendingRequests = new Map<string, { resolve: (value: any) => void; reject: (error: Error) => void }>();

	constructor(private readonly output: RpcOutput) {}

	/**
	 * Handle a response from the client for a pending UI request.
	 */
	handleResponse(response: RpcExtensionUIResponse): void {
		const pending = this.pendingRequests.get(response.id);
		if (pending) {
			this.pendingRequests.delete(response.id);
			pending.resolve(response);
		}
	}

	/**
	 * Helper for dialog methods with signal/timeout support.
	 */
	private createDialogPromise<T>(
		opts: ExtensionUIDialogOptions | undefined,
		defaultValue: T,
		request: Record<string, unknown>,
		parseResponse: (response: RpcExtensionUIResponse) => T,
	): Promise<T> {
		if (opts?.signal?.aborted) return Promise.resolve(defaultValue);

		const id = crypto.randomUUID();
		return new Promise((resolve, reject) => {
			let timeoutId: ReturnType<typeof setTimeout> | undefined;

			const cleanup = () => {
				if (timeoutId) clearTimeout(timeoutId);
				opts?.signal?.removeEventListener("abort", onAbort);
				this.pendingRequests.delete(id);
			};

			const onAbort = () => {
				cleanup();
				resolve(defaultValue);
			};
			opts?.signal?.addEventListener("abort", onAbort, { once: true });

			if (opts?.timeout) {
				timeoutId = setTimeout(() => {
					cleanup();
					resolve(defaultValue);
				}, opts.timeout);
			}

			this.pendingRequests.set(id, {
				resolve: (response: RpcExtensionUIResponse) => {
					cleanup();
					resolve(parseResponse(response));
				},
				reject,
			});
			this.output({ type: "extension_ui_request", id, ...request } as RpcExtensionUIRequest);
		});
	}

	select = (title: string, options: string[], opts?: ExtensionUIDialogOptions): Promise<string | undefined> => {
		return this.createDialogPromise(
			opts,
			undefined,
			{ method: "select", title, options, timeout: opts?.timeout },
			(r) => ("cancelled" in r && r.cancelled ? undefined : "value" in r ? r.value : undefined),
		);
	};

	confirm = (title: string, message: string, opts?: ExtensionUIDialogOptions): Promise<boolean> => {
		return this.createDialogPromise(
			opts,
			false,
			{ method: "confirm", title, message, timeout: opts?.timeout },
			(r) => ("cancelled" in r && r.cancelled ? false : "confirmed" in r ? r.confirmed : false),
		);
	};

	input = (title: string, placeholder?: string, opts?: ExtensionUIDialogOptions): Promise<string | undefined> => {
		return this.createDialogPromise(
			opts,
			undefined,
			{ method: "input", title, placeholder, timeout: opts?.timeout },
			(r) => ("cancelled" in r && r.cancelled ? undefined : "value" in r ? r.value : undefined),
		);
	};

	notify(message: string, type?: "info" | "warning" | "error"): void {
		// Fire and forget - no response needed
		this.output({
			type: "extension_ui_request",
			id: crypto.randomUUID(),
			method: "notify",
			message,
			notifyType: type,
		} as RpcExtensionUIRequest);
	}

	onTerminalInput(): () => void {
		// Raw terminal input not supported in RPC mode
		return () => {};
	}

	setStatus(key: string, text: string | undefined): void {
		// Fire and forget - no response needed
		this.output({
			type: "extension_ui_request",
			id: crypto.randomUUID(),
			method: "setStatus",
			statusKey: key,
			statusText: text,
		} as RpcExtensionUIRequest);
	}

	setWorkingMessage(_message?: string): void {
		// Working message not supported in RPC mode - requires TUI loader access
	}

	setWidget(key: string, content: unknown, options?: ExtensionWidgetOptions): void {
		// Only support string arrays in RPC mode - factory functions are ignored
		if (content === undefined || Array.isArray(content)) {
			this.output({
				type: "extension_ui_request",
				id: crypto.randomUUID(),
				method: "setWidget",
				widgetKey: key,
				widgetLines: content as string[] | undefined,
				widgetPlacement: options?.placement,
			} as RpcExtensionUIRequest);
		}
		// Component factories are not supported in RPC mode - would need TUI access
	}

	setFooter(_factory: unknown): void {
		// Custom footer not supported in RPC mode - requires TUI access
	}

	setHeader(_factory: unknown): void {
		// Custom header not supported in RPC mode - requires TUI access
	}

	setTitle(title: string): void {
		// Fire and forget - host can implement terminal title control
		this.output({
			type: "extension_ui_request",
			id: crypto.randomUUID(),
			method: "setTitle",
			title,
		} as RpcExtensionUIRequest);
	}

	async custom() {
		// Custom UI not supported in RPC mode
		return undefined as never;
	}

	pasteToEditor(text: string): void {
		// Paste handling not supported in RPC mode - falls back to setEditorText
		this.setEditorText(text);
	}

	setEditorText(text: string): void {
		// Fire and forget - host can implement editor control
		this.output({
			type: "extension_ui_request",
			id: crypto.randomUUID(),
			method: "set_editor_text",
			text,
		} as RpcExtensionUIRequest);
	}

	getEditorText(): string {
		// Synchronous method can't wait for RPC response
		// Host should track editor state locally if needed
		return "";
	}

	async editor(title: string, prefill?: string): Promise<string | undefined> {
		const id = crypto.randomUUID();
		return new Promise((resolve, reject) => {
			this.pendingRequests.set(id, {
				resolve: (response: RpcExtensionUIResponse) => {
					if ("cancelled" in response && response.cancelled) {
						resolve(undefined);
					} else if ("value" in response) {
						resolve(response.value);
					} else {
						resolve(undefined);
					}
				},
				reject,
			});
			this.output({ type: "extension_ui_request", id, method: "editor", title, prefill } as RpcExtensionUIRequest);
		});
	}

	setEditorComponent(): void {
		// Custom editor components not supported in RPC mode
	}

	get theme() {
		return theme;
	}

	getAllThemes() {
		return [];
	}

	getTheme(_name: string) {
		return undefined;
	}

	setTheme(_theme: string | Theme) {
		// Theme switching not supported in RPC mode
		return { success: false, error: "Theme switching not supported in RPC mode" };
	}

	getToolsExpanded() {
		// Tool expansion not supported in RPC mode - no TUI
		return false;
	}

	setToolsExpanded(_expanded: boolean) {
		// Tool expansion not supported in RPC mode - no TUI
	}
}
