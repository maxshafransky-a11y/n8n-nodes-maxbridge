import type { INodeProperties } from 'n8n-workflow';

// Use the same spelling rules at execution time so n8n cannot silently drop a saved guard or key.
export const scheduledPath = /^\s*(?:https:\/\/platform-api2?\.max\.ru(?::443)?\/|\/?)scheduled-messages\/?(?:\?|\s*$)/;

export const rawApiDescription: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: {
			show: {
				resource: ['rawApi'],
			},
		},
		options: [{ name: 'Call Endpoint', value: 'call', description: 'Call a MAX API endpoint', action: 'Call raw API endpoint' }],
		default: 'call',
	},
	{
		displayName: 'HTTP Method',
		name: 'httpMethod',
		type: 'options',
		displayOptions: {
			show: {
				resource: ['rawApi'],
			},
		},
		options: [
			{ name: 'DELETE', value: 'DELETE' },
			{ name: 'GET', value: 'GET' },
			{ name: 'PATCH', value: 'PATCH' },
			{ name: 'POST', value: 'POST' },
			{ name: 'PUT', value: 'PUT' },
		],
		default: 'GET',
	},
	{
		displayName: 'Path',
		name: 'path',
		type: 'string',
		default: '',
		placeholder: 'e.g. /messages',
		displayOptions: {
			show: {
				resource: ['rawApi'],
			},
		},
		description: 'Relative MAX API path or full official MAX HTTPS URL. Requests use the configured base URL.',
	},
	{
		displayName: 'Query',
		name: 'query',
		type: 'json',
		default: '{}',
		displayOptions: {
			show: {
				resource: ['rawApi'],
			},
		},
		description: 'Query parameters as JSON',
	},
	{
		displayName: 'Body',
		name: 'body',
		type: 'json',
		default: '{}',
		displayOptions: {
			show: {
				resource: ['rawApi'],
				httpMethod: ['POST', 'PUT', 'PATCH', 'DELETE'],
			},
		},
		description: 'JSON request body',
	},
	{
		displayName: 'Idempotency Key',
		name: 'idempotencyKey',
		type: 'string',
		default: '',
		displayOptions: {
			show: {
				resource: ['rawApi'],
				httpMethod: ['POST'],
				path: [{ _cnd: { regex: scheduledPath.source } }],
			},
		},
		description: 'Optional UUID v4 for one scheduled post. Check the queue before retrying, even with the same key. A retry can create a duplicate.',
	},
	{
		displayName: 'Check Scheduled Queue',
		name: 'checkScheduledQueue',
		type: 'boolean',
		default: false,
		displayOptions: {
			show: {
				resource: ['rawApi'],
				httpMethod: ['POST'],
				path: [{ _cnd: { regex: scheduledPath.source } }],
			},
		},
		description:
			'Whether to stop if the chat already has a post at this time or its queue cannot be checked. Requires admin access, one chat_id in <b>Query</b> or the path and <b>Retry On Fail</b> off. Run one writer per chat.',
	},
	{
		displayName: 'Return Full Response',
		name: 'returnFullResponse',
		type: 'boolean',
		default: false,
		displayOptions: {
			show: {
				resource: ['rawApi'],
			},
		},
		description: 'Whether to return headers and status code in addition to the body',
	},
];
