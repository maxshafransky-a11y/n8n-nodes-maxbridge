import type { IDisplayOptions, INodeProperties } from 'n8n-workflow';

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
			'ID of the chat, channel or dialog. In a workflow started by the MAX Trigger use <code>{{ $json.message.recipient.chat_id }}</code>.',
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
