import type { INodeProperties } from 'n8n-workflow';

import { attachmentsField, attachmentsModeField, keyboardFields } from './MediaDescription';

const send = { show: { resource: ['message'], operation: ['send'] } };
const edit = { show: { resource: ['message'], operation: ['edit'] } };
const answer = { show: { resource: ['message'], operation: ['answerCallback'], updateMessage: [true] } };
const replaceOnEdit = { show: { ...edit.show, attachmentsMode: ['replace'] } };
const replaceOnAnswer = { show: { ...answer.show, attachmentsMode: ['replace'] } };

const sendAttachments = attachmentsField(send);
const sendAttachmentFields = (sendAttachments.options as Array<{ values: INodeProperties[] }>)[0].values;
const sendBinaryField = sendAttachmentFields.find((field) => field.name === 'binaryPropertyName');
if (sendBinaryField) sendBinaryField.hint = 'Enter the binary field name. Put expressions in <b>Input Binary Field</b> within <b>Attachments</b>.';

// n8n evaluates hide conditions independently. A stored callback flag must not hide Send or Edit fields.
function additionalMessageFields(field: INodeProperties): INodeProperties[] {
	// Leave saved v1 JSON visible. New edits only accept a replacement under Replace.
	const options = field.options as INodeProperties[];
	const editOptions = options.map((option) => option.name === 'attachmentsJson'
		? { ...option, displayOptions: { show: { '/attachmentsMode': ['replace'] } } }
		: option);
	return [
		{ ...field, displayOptions: send },
		...[edit, answer].flatMap(({ show }) => [
			{ ...field, displayOptions: { show: { ...show, '@version': [1] } } },
			{ ...field, options: editOptions, displayOptions: { show: { ...show, '@version': [2] } } },
		]),
	];
}

function messageFields(field: INodeProperties): INodeProperties[] {
	return [
		{ ...field, displayOptions: { show: { resource: ['message'], operation: ['send', 'edit'] } } },
		{ ...field, displayOptions: answer },
	];
}

export const messageDescription: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: {
			show: {
				resource: ['message'],
			},
		},
		options: [
			{ name: 'Answer Callback', value: 'answerCallback', description: 'Answer a callback and optionally update the message', action: 'Answer message callback' },
			{ name: 'Delete', value: 'delete', description: 'Delete a message by ID', action: 'Delete message' },
			{ name: 'Edit', value: 'edit', description: 'Edit a message by ID', action: 'Edit message' },
			{ name: 'Get', value: 'get', description: 'Get a message by ID', action: 'Get message' },
			{ name: 'Get Many', value: 'getAll', description: 'Get messages from a chat', action: 'Get many messages' },
			{ name: 'Send', value: 'send', description: 'Send a message to a chat or user', action: 'Send message' },
		],
		default: 'send',
	},
	{
		displayName: 'Recipient Type',
		name: 'recipientType',
		type: 'options',
		displayOptions: {
			show: {
				resource: ['message'],
				operation: ['send'],
			},
		},
		options: [
			{ name: 'Chat', value: 'chat' },
			{ name: 'User', value: 'user' },
		],
		default: 'chat',
		description: 'Where the message should be sent',
	},
	{
		displayName: 'Chat ID',
		name: 'chatId',
		type: 'string',
		default: '',
		displayOptions: {
			show: {
				resource: ['message'],
				operation: ['send'],
				recipientType: ['chat'],
			},
		},
		description: 'Target chat identifier',
	},
	{
		displayName: 'User ID',
		name: 'userId',
		type: 'string',
		default: '',
		displayOptions: {
			show: {
				resource: ['message'],
				operation: ['send'],
				recipientType: ['user'],
			},
		},
		description: 'Target user identifier',
	},
	{
		displayName: 'Message ID',
		name: 'messageId',
		type: 'string',
		default: '',
		displayOptions: {
			show: {
				resource: ['message'],
				operation: ['get', 'edit', 'delete'],
			},
		},
		description: 'Message identifier',
	},
	{
		displayName: 'Callback ID',
		name: 'callbackId',
		type: 'string',
		default: '',
		displayOptions: {
			show: {
				resource: ['message'],
				operation: ['answerCallback'],
			},
		},
		description: 'Callback identifier returned by MAX',
	},
	{
		displayName: 'Notification',
		name: 'notification',
		type: 'string',
		default: '',
		displayOptions: {
			show: {
				resource: ['message'],
				operation: ['answerCallback'],
			},
		},
		description: 'Temporary notification. To show a lasting confirmation, enable <b>Update Message</b> and set <b>Text</b>.',
	},
	{
		displayName: 'Update Message',
		name: 'updateMessage',
		type: 'boolean',
		default: true,
		displayOptions: { show: { resource: ['message'], operation: ['answerCallback'] } },
		description: 'Whether to change the original message. Set <b>Text</b> to confirm the action and choose <b>Remove All</b> to clear the buttons and other attachments.',
	},
	...messageFields({
		displayName: 'Text',
		name: 'text',
		type: 'string',
		typeOptions: {
			rows: 4,
		},
		default: '',
		hint: 'File captions are optional. Over 4000 characters in Send? Enable <b>Additional Fields</b> → <b>Split Long Text</b>.',
		description: 'Only strings are sent as text. Send keeps the original format in one message by default. Split parts use plain text.',
	}),
	...messageFields({
		displayName: 'Format',
		name: 'format',
		type: 'options',
		options: [
			{ name: 'HTML', value: 'html' },
			{ name: 'Markdown', value: 'markdown' },
			{ name: 'Plain Text', value: 'plain' },
		],
		default: 'markdown',
		description: 'Text formatting mode',
	}),
	sendAttachments,
	...keyboardFields(send),
	attachmentsModeField(edit),
	attachmentsField(replaceOnEdit),
	...keyboardFields(replaceOnEdit),
	attachmentsModeField(answer),
	attachmentsField(replaceOnAnswer),
	...keyboardFields(replaceOnAnswer),
	...additionalMessageFields({
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		default: {},
		placeholder: 'Add field',
		options: [
			{
				displayName: 'Attachment Retry Base Delay',
				name: 'attachmentRetryBaseDelayMs',
				type: 'number',
				typeOptions: {
					minValue: 1,
				},
				default: 250,
				description:
					'Base delay in milliseconds for exponential backoff when MAX returns attachment.not.ready for attached media',
			},
			{
				displayName: 'Attachment Retry Count',
				name: 'attachmentRetryCount',
				type: 'number',
				typeOptions: {
					minValue: 0,
				},
				default: 5,
				description: 'How many times to retry after attachment.not.ready when sending attached media',
			},
			{
				displayName: 'Attachments (JSON)',
				name: 'attachmentsJson',
				type: 'json',
				default: '[]',
				description: 'MAX attachment array. In version 1, explicit JSON overrides Keep Unchanged and [] removes all attachments and buttons.',
			},
			{
				displayName: 'Binary Property',
				name: 'binaryProperty',
				type: 'string',
				default: '',
				description: 'Input binary property to upload and attach',
				displayOptions: { show: { '/operation': ['send'] } },
			},
			{
				displayName: 'Binary Type',
				name: 'binaryType',
				type: 'options',
				default: 'file',
				options: [
					{ name: 'Audio', value: 'audio' },
					{ name: 'File', value: 'file' },
					{ name: 'Image', value: 'image' },
					{ name: 'Video', value: 'video' },
				],
				displayOptions: { show: { '/operation': ['send'] } },
			},
			{
				displayName: 'Disable Link Preview',
				name: 'disableLinkPreview',
				type: 'boolean',
				default: false,
				displayOptions: {
					show: {
						'/operation': ['send'],
					},
				},
				description: 'Whether to disable link previews for send operations',
			},
			{
				displayName: 'Forward Message ID',
				name: 'forwardMessageId',
				type: 'string',
				default: '',
				displayOptions: { show: { '/operation': ['send'] } },
			},
			{
				displayName: 'Link (JSON)',
				name: 'linkJson',
				type: 'json',
				default: '{}',
				description: 'Link object ready for MAX NewMessageBody',
			},
			{
				displayName: 'Notify',
				name: 'notify',
				type: 'boolean',
				default: true,
				description: 'Whether MAX should notify recipients about the message. Leave enabled for channels.',
			},
			{
				displayName: 'Reply To Message ID',
				name: 'replyToMessageId',
				type: 'string',
				default: '',
				displayOptions: { show: { '/operation': ['send'] } },
			},
			{
				displayName: 'Require File',
				name: 'requireFile',
				type: 'boolean',
				default: false,
				displayOptions: { show: { '/operation': ['send'] } },
				description: 'Whether to require an image, video, audio, or file before sending',
			},
			{
				displayName: 'Split Long Text',
				name: 'splitLongText',
				type: 'boolean',
				default: false,
				displayOptions: { show: { '/operation': ['send'] } },
				hint: 'Turn off Retry On Fail to avoid duplicate parts. Split parts use plain text.',
				description:
					'Whether to split text above 4000 UTF-16 units, with media on the first part and the inline keyboard on the last',
			},
		],
	}),
	{
		displayName: 'Chat ID',
		name: 'chatId',
		type: 'string',
		required: true,
		default: '',
		displayOptions: { show: { resource: ['message'], operation: ['getAll'] } },
	},
	{
		displayName: 'Return All',
		name: 'returnAll',
		type: 'boolean',
		default: false,
		description: 'Whether to return all results or only up to a given limit',
		displayOptions: { show: { resource: ['message'], operation: ['getAll'] } },
	},
	{
		displayName: 'Limit',
		name: 'limit',
		type: 'number',
		description: 'Max number of results to return',
		default: 50,
		typeOptions: { minValue: 1 },
		displayOptions: { show: { resource: ['message'], operation: ['getAll'], returnAll: [false] } },
	},
	{
		displayName: 'Filters',
		name: 'filters',
		type: 'collection',
		default: {},
		placeholder: 'Add Filter',
		displayOptions: { show: { resource: ['message'], operation: ['getAll'] } },
		options: [
			{ displayName: 'Newer Than', name: 'after', type: 'dateTime', default: '' },
			{ displayName: 'Older Than', name: 'before', type: 'dateTime', default: '' },
		],
	},
];
