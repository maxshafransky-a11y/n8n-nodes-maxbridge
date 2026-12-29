import type { IDisplayOptions, INodeProperties } from 'n8n-workflow';

export const migrationNotice: INodeProperties = {
	displayName:
		'n8n 3 · Server / Сервер · Docs → GitHub README. ' +
		'Allow all unverified packages / Разрешают все непроверенные пакеты · ' +
		'N8N_COMMUNITY_PACKAGES_ENABLED=true N8N_UNVERIFIED_PACKAGES_ENABLED=true',
	name: 'migrationNotice',
	type: 'notice',
	default: '',
};

export type Show = NonNullable<IDisplayOptions['show']>;

export function show(resource: string, operations: string[], extra: Show = {}): IDisplayOptions {
	return { show: { resource: [resource], operation: operations, ...extra } };
}

export function chatIdField(displayOptions: IDisplayOptions, description?: string): INodeProperties {
	return {
		displayName: 'Chat ID',
		name: 'chatId',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. -71234567890123',
		description:
			description ??
			'ID of the chat, channel or dialog. In a workflow started by the MAX Bridge Trigger use <code>{{ $json.message.recipient.chat_id }}</code>.',
		displayOptions,
	};
}

export function messageIdField(displayOptions: IDisplayOptions, description?: string): INodeProperties {
	return {
		displayName: 'Message ID',
		name: 'messageId',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. mid.ffffbc00a1b2c3d4',
		description: description ?? 'ID of the message, found in <code>body.mid</code> of a message',
		displayOptions,
	};
}

export function userIdField(displayOptions: IDisplayOptions, description?: string): INodeProperties {
	return {
		displayName: 'User ID',
		name: 'userId',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'e.g. 123456789',
		description: description ?? 'ID of the MAX user',
		displayOptions,
	};
}
