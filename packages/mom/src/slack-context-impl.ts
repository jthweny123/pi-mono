
import type { ChannelInfo, SlackBot, SlackContext, SlackEvent, UserInfo } from "./slack.js";
import type { ChannelStore } from "./store.js";

export class SlackContextImpl implements SlackContext {
	public message: SlackContext["message"];
	public channels: ChannelInfo[];
	public users: UserInfo[];
	public channelName?: string;

	private messageTs: string | null = null;
	private threadMessageTs: string[] = [];
	private accumulatedText = "";
	private isWorking = true;
	private workingIndicator = " ...";
	private updatePromise = Promise.resolve();
	private eventFilename?: string;

	constructor(
		private event: SlackEvent,
		private slack: SlackBot,
		public store: ChannelStore,
		isEvent: boolean = false,
	) {
		const user = slack.getUser(event.user);
		this.eventFilename = isEvent ? event.text.match(/^\[EVENT:([^:]+):/)?.[1] : undefined;

		this.message = {
			text: event.text,
			rawText: event.text,
			user: event.user,
			userName: user?.userName,
			channel: event.channel,
			ts: event.ts,
			attachments: (event.attachments || []).map((a) => ({ local: a.local })),
		};

		this.channelName = slack.getChannel(event.channel)?.name;
		this.channels = slack.getAllChannels().map((c) => ({ id: c.id, name: c.name }));
		this.users = slack.getAllUsers().map((u) => ({ id: u.id, userName: u.userName, displayName: u.displayName }));
	}

	async respond(text: string, shouldLog = true): Promise<void> {
		this.updatePromise = this.updatePromise.then(async () => {
			this.accumulatedText = this.accumulatedText ? `${this.accumulatedText}\n${text}` : text;
			const displayText = this.isWorking
				? this.accumulatedText + this.workingIndicator
				: this.accumulatedText;

			if (this.messageTs) {
				await this.slack.updateMessage(this.event.channel, this.messageTs, displayText);
			} else {
				this.messageTs = await this.slack.postMessage(this.event.channel, displayText);
			}

			if (shouldLog && this.messageTs) {
				this.slack.logBotResponse(this.event.channel, text, this.messageTs);
			}
		});
		await this.updatePromise;
	}

	async replaceMessage(text: string): Promise<void> {
		this.updatePromise = this.updatePromise.then(async () => {
			this.accumulatedText = text;
			const displayText = this.isWorking
				? this.accumulatedText + this.workingIndicator
				: this.accumulatedText;
			if (this.messageTs) {
				await this.slack.updateMessage(this.event.channel, this.messageTs, displayText);
			} else {
				this.messageTs = await this.slack.postMessage(this.event.channel, displayText);
			}
		});
		await this.updatePromise;
	}

	async respondInThread(text: string): Promise<void> {
		this.updatePromise = this.updatePromise.then(async () => {
			if (this.messageTs) {
				const ts = await this.slack.postInThread(this.event.channel, this.messageTs, text);
				this.threadMessageTs.push(ts);
			}
		});
		await this.updatePromise;
	}

	async setTyping(isTyping: boolean): Promise<void> {
		if (isTyping && !this.messageTs) {
			this.updatePromise = this.updatePromise.then(async () => {
				if (!this.messageTs) {
					this.accumulatedText = this.eventFilename
						? `_Starting event: ${this.eventFilename}_`
						: "_Thinking_";
					this.messageTs = await this.slack.postMessage(
						this.event.channel,
						this.accumulatedText + this.workingIndicator,
					);
				}
			});
			await this.updatePromise;
		}
	}

	async uploadFile(filePath: string, title?: string): Promise<void> {
		await this.slack.uploadFile(this.event.channel, filePath, title);
	}

	async setWorking(working: boolean): Promise<void> {
		this.updatePromise = this.updatePromise.then(async () => {
			this.isWorking = working;
			if (this.messageTs) {
				const displayText = this.isWorking
					? this.accumulatedText + this.workingIndicator
					: this.accumulatedText;
				await this.slack.updateMessage(this.event.channel, this.messageTs, displayText);
			}
		});
		await this.updatePromise;
	}

	async deleteMessage(): Promise<void> {
		this.updatePromise = this.updatePromise.then(async () => {
			// Delete thread messages first (in reverse order)
			for (let i = this.threadMessageTs.length - 1; i >= 0; i--) {
				try {
					await this.slack.deleteMessage(this.event.channel, this.threadMessageTs[i]);
				} catch {
					// Ignore errors deleting thread messages
				}
			}
			this.threadMessageTs.length = 0;
			// Then delete main message
			if (this.messageTs) {
				await this.slack.deleteMessage(this.event.channel, this.messageTs);
				this.messageTs = null;
			}
		});
		await this.updatePromise;
	}
}
