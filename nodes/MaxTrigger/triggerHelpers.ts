import { timingSafeEqual } from 'crypto';
import type { IDataObject } from 'n8n-workflow';

// Event list and subscription comparison adapted from Wildbots (MIT).
export const UPDATE_TYPES = [
	{
		name: 'Bot Added to Chat',
		value: 'bot_added',
		description: 'The bot was added to a group chat or channel',
	},
	{
		name: 'Bot Permissions Changed',
		value: 'bot_admin_permissions_changed',
		description: 'The bot’s administrator rights in a chat changed',
	},
	{ name: 'Bot Removed From Chat', value: 'bot_removed', description: 'The bot was removed from a chat' },
	{ name: 'Bot Started', value: 'bot_started', description: 'A user pressed Start in a dialog with the bot' },
	{ name: 'Bot Stopped', value: 'bot_stopped', description: 'A user stopped the bot' },
	{ name: 'Message Callback', value: 'message_callback', description: 'A user pressed a callback button' },
	{ name: 'Chat Title Changed', value: 'chat_title_changed' },
	{ name: 'Comment Created', value: 'comment_created', description: 'A new comment under a channel post' },
	{ name: 'Comment Edited', value: 'comment_edited' },
	{ name: 'Comment Removed', value: 'comment_removed' },
	{ name: 'Dialog Cleared', value: 'dialog_cleared' },
	{ name: 'Dialog Muted', value: 'dialog_muted' },
	{ name: 'Dialog Removed', value: 'dialog_removed' },
	{ name: 'Dialog Unmuted', value: 'dialog_unmuted' },
	{ name: 'Message Edited', value: 'message_edited' },
	{
		name: 'Message Created',
		value: 'message_created',
		description: 'A new message in a dialog, chat or channel',
	},
	{ name: 'Message Removed', value: 'message_removed' },
	{ name: 'Scheduled Message Created', value: 'scheduled_message_created', description: 'A scheduled channel post was created' },
	{ name: 'Scheduled Message Edited', value: 'scheduled_message_edited', description: 'A scheduled channel post was edited' },
	{ name: 'Scheduled Message Failed', value: 'scheduled_message_failed', description: 'A scheduled channel post failed to publish' },
	{ name: 'Scheduled Message Removed', value: 'scheduled_message_removed', description: 'A scheduled channel post was removed' },
	{ name: 'User Added to Chat', value: 'user_added' },
	{ name: 'User Removed From Chat', value: 'user_removed' },
];

/** Whether the update types stored at MAX equal the ones selected in the node. */
export function matchesSubscription(stored: string[] | null | undefined, selected: string[]): boolean {
	const a = [...new Set(stored ?? [])].sort();
	const b = [...new Set(selected)].sort();
	return a.length === b.length && a.every((value, index) => value === b[index]);
}

export interface MaxSubscriptionRecord extends IDataObject {
	url?: string;
	update_types?: string[];
	id?: string;
	subscription_id?: string;
}

export interface MaxWebhookHeaderContainer {
	[key: string]: string | string[] | undefined;
}

const asRecord = (value: unknown): IDataObject | undefined => {
	if (!value || typeof value !== 'object' || Array.isArray(value)) {
		return undefined;
	}

	return value as IDataObject;
};

export const normalizeMaxWebhookSecret = (secret: string): string | undefined => {
	const trimmedSecret = secret.trim();
	return trimmedSecret.length > 0 ? trimmedSecret : undefined;
};

export const buildMaxSubscriptionBody = (
	url: string,
	webhookSecret: string,
	updateTypes: string[],
): IDataObject => {
	const body: IDataObject = {
		url,
	};
	const normalizedSecret = normalizeMaxWebhookSecret(webhookSecret);

	if (normalizedSecret) {
		body.secret = normalizedSecret;
	}

	if (updateTypes.length > 0) {
		body.update_types = [...updateTypes];
	}

	return body;
};

export const extractMaxSubscriptions = (response: unknown): MaxSubscriptionRecord[] => {
	const responseRecord = asRecord(response);
	if (!responseRecord) {
		return [];
	}

	const rawSubscriptions = responseRecord.subscriptions;
	if (!Array.isArray(rawSubscriptions)) {
		return [];
	}

	return rawSubscriptions.filter((entry): entry is MaxSubscriptionRecord => {
		return !!entry && typeof entry === 'object' && !Array.isArray(entry);
	});
};

export const findMaxSubscriptionByUrl = (
	response: unknown,
	webhookUrl: string,
): MaxSubscriptionRecord | undefined => {
	return extractMaxSubscriptions(response).find((subscription) => subscription.url === webhookUrl);
};

export const getMaxWebhookSecretHeader = (
	headers: MaxWebhookHeaderContainer | IDataObject,
): string | undefined => {
	const lowerCaseValue = headers['x-max-bot-api-secret'];
	if (typeof lowerCaseValue === 'string' && lowerCaseValue.length > 0) {
		return lowerCaseValue;
	}

	if (Array.isArray(lowerCaseValue) && lowerCaseValue.length > 0) {
		return lowerCaseValue[0];
	}

	const canonicalValue = headers['X-Max-Bot-Api-Secret'];
	if (typeof canonicalValue === 'string' && canonicalValue.length > 0) {
		return canonicalValue;
	}

	if (Array.isArray(canonicalValue) && canonicalValue.length > 0) {
		return canonicalValue[0];
	}

	return undefined;
};

export const hasValidMaxWebhookSecret = (
	expectedSecret: string,
	headers: MaxWebhookHeaderContainer | IDataObject,
): boolean => {
	const normalizedSecret = normalizeMaxWebhookSecret(expectedSecret);
	if (!normalizedSecret) {
		return true;
	}

	const header = getMaxWebhookSecretHeader(headers);
	if (!header) return false;
	const expected = Buffer.from(normalizedSecret);
	const received = Buffer.from(header);
	return expected.length === received.length && timingSafeEqual(expected, received);
};

export const normalizeMaxTriggerEvent = (payload: IDataObject): IDataObject => {
	const normalizedPayload: IDataObject = {
		...payload,
	};

	const updateType = payload.update_type;
	if (typeof updateType === 'string' && updateType.length > 0) {
		normalizedPayload.updateType = updateType;
	}

	return normalizedPayload;
};
