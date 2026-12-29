import type {
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	IHttpRequestMethods,
	IHttpRequestOptions,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

import { scheduledPath } from '../descriptions/RawApiDescription';
import { extractMaxErrorMessage, toMaxNodeApiError } from '../errors/maxApiError';
import { getMaxNode } from '../maxNodeContext';
import type { MaxApiCredentialsShape } from '../transport/maxApiRequest';
import { DEFAULT_MAX_BASE_URL, isScheduledPost, maxApiRequest, normalizeMaxApiPath } from '../transport/maxApiRequest';
import { normalizeMaxNodeResponse, parseMaxJsonParameter } from './messageHelpers';

const asQueryObject = (value: unknown): IDataObject | undefined => {
	if (value === undefined) {
		return undefined;
	}

	if (!value || typeof value !== 'object' || Array.isArray(value)) {
		throw new Error('Raw API query parameters must be a JSON object.');
	}

	return value as IDataObject;
};

const createContinueOnFailItem = (itemIndex: number, error: unknown): INodeExecutionData => ({
	json: {
		error: extractMaxErrorMessage(error),
	},
	pairedItem: {
		item: itemIndex,
	},
});

const schedulePathError = 'Use /scheduled-messages with an optional query to preserve scheduling settings.';

const scheduledTime = (value: unknown): number => {
	if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+$/.test(value))) return NaN;
	const time = Number(value);
	return Number.isSafeInteger(time) && time > 0 ? time : NaN;
};

export const executeRawApiResource = async (
	context: IExecuteFunctions,
	credentials: MaxApiCredentialsShape,
): Promise<INodeExecutionData[]> => {
	const items = context.getInputData();
	const results: INodeExecutionData[] = [];
	const attempted = new Set<string>();

	// n8n retries the entire batch, including rows already sent before a later error.
	if (getMaxNode(context).retryOnFail && items.length > 1) {
		for (let i = 0; i < items.length; i++) {
			if (context.getNodeParameter('httpMethod', i) !== 'POST') continue;
			const path = context.getNodeParameter('path', i, '') as string;
			let message: string;
			try {
				if (!isScheduledPost('POST', normalizeMaxApiPath(path))) continue;
				if (!scheduledPath.test(path)) message = schedulePathError;
				else if (context.getNodeParameter('checkScheduledQueue', i, false))
					message = 'Disable Retry On Fail before using Check Scheduled Queue.';
				else continue;
			} catch {
				message = 'Use a valid MAX API path.';
			}
			const failure = new NodeOperationError(getMaxNode(context), message, { itemIndex: i });
			if (context.continueOnFail()) return items.map((_, index) => createContinueOnFailItem(index, failure));
			throw failure;
		}
	}

	for (let itemIndex = 0; itemIndex < items.length; itemIndex++) {
		try {
			const method = context.getNodeParameter('httpMethod', itemIndex) as IHttpRequestMethods;
			const path = context.getNodeParameter('path', itemIndex) as string;
			if (getMaxNode(context).typeVersion >= 2 && (typeof path !== 'string' || !path.trim()))
				throw new NodeOperationError(getMaxNode(context), 'Path is required.', { itemIndex });
			const returnFullResponse = context.getNodeParameter('returnFullResponse', itemIndex, false) as boolean;
			const query = asQueryObject(
				parseMaxJsonParameter(
					context.getNodeParameter('query', itemIndex, '{}'),
					'Raw API Query',
				),
			);
			const shouldSendBody = method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE';
			const body = shouldSendBody
				? (parseMaxJsonParameter(
						context.getNodeParameter('body', itemIndex, '{}'),
						'Raw API Body',
					) as IHttpRequestOptions['body'])
				: undefined;

			const normalizedPath = normalizeMaxApiPath(path);
			const scheduledPost = isScheduledPost(method, normalizedPath);
			if (scheduledPost && !scheduledPath.test(path)) {
				throw new NodeOperationError(getMaxNode(context),
					schedulePathError, { itemIndex });
			}
			const key = scheduledPost
				? String(context.getNodeParameter('idempotencyKey', itemIndex, '') ?? '').trim()
				: '';
			if (key && !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(key)) {
				throw new NodeOperationError(getMaxNode(context), 'Idempotency Key must be a UUID v4.', { itemIndex });
			}
			const inline = scheduledPost ? new URL(normalizedPath, DEFAULT_MAX_BASE_URL).searchParams : undefined;
			const chat = scheduledPost ? query?.chat_id ?? inline?.get('chat_id') : undefined;
			const time = scheduledPost ? scheduledTime((body as IDataObject | undefined)?.scheduled_at) : NaN;
			const slot = `${chat}:${time}`;
			if (scheduledPost && context.getNodeParameter('checkScheduledQueue', itemIndex, false)) {
				const fail = (message: string): never => {
					throw new NodeOperationError(getMaxNode(context), message, { itemIndex });
				};
				if (getMaxNode(context).retryOnFail)
					fail('Disable Retry On Fail before using Check Scheduled Queue.');
				const ambiguous = inline?.size && (inline.size !== 1 || !inline.has('chat_id') || query?.chat_id !== undefined);
				if (ambiguous || !(typeof chat === 'string' || Number.isSafeInteger(chat)) ||
					!/^-?[1-9]\d*$/.test(String(chat)) || query?.user_id !== undefined)
					fail('Use one chat_id in Query or in the path, without user_id, to check the scheduled queue.');
				if (!(time > Date.now())) fail('Provide a future scheduled_at in Unix milliseconds.');
				if (attempted.has(slot) || (key && attempted.has(key.toLowerCase())))
					fail('A request with the same chat and time or the same key was already attempted in this run.');

				const queue = (await maxApiRequest(context, credentials, 'GET', '/scheduled-messages', {
					query: { chat_id: chat, count: 100 },
				})) as IDataObject | undefined;
				const messages = queue?.messages;
				if (!Array.isArray(messages) || messages.length >= 100 || queue?.marker != null)
					fail('Cannot verify the complete scheduled queue. Check it before sending.');
				for (const entry of messages as IDataObject[]) {
					const existing = scheduledTime(entry?.scheduled_at);
					if (!existing) fail('Invalid time in the scheduled queue. Check it before sending.');
					if (existing === time) fail('A post is already scheduled for this time. Check the queue before retrying.');
				}
			}
			// A later protected item must account for earlier attempts, even after a lost response.
			if (scheduledPost && chat && time) attempted.add(slot);
			if (key) attempted.add(key.toLowerCase());
			const response = await maxApiRequest(context, credentials, method, path, {
				query,
				body,
				headers: key ? { 'Idempotency-Key': key } : undefined,
				returnFullResponse,
			});
			results.push({
				json: normalizeMaxNodeResponse(response),
				pairedItem: {
					item: itemIndex,
				},
			});
		} catch (error) {
			if (context.continueOnFail()) {
				results.push(createContinueOnFailItem(itemIndex, error));
				continue;
			}

			if (error instanceof NodeOperationError && error.node === getMaxNode({}))
				throw new NodeOperationError(getMaxNode(context), error.message, { itemIndex });
			if (error instanceof NodeOperationError) error.context.itemIndex = itemIndex;
			throw error instanceof NodeOperationError ? error : toMaxNodeApiError(getMaxNode(context), error, itemIndex);
		}
	}

	return results;
};
