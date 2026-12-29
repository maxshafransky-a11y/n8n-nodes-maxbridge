import { NodeOperationError, sleep } from 'n8n-workflow';
import type { IDataObject, IExecuteFunctions, INodeExecutionData } from 'n8n-workflow';

import {
	extractMaxErrorMessage,
	isMaxAttachmentNotReadyError,
	toMaxNodeApiError,
} from '../errors/maxApiError';
import type { MaxApiCredentialsShape } from '../transport/maxApiRequest';
import { maxApiRequest } from '../transport/maxApiRequest';
import { getMaxNode } from '../maxNodeContext';
import { splitMessageText } from './compose';
import { messageAttachments } from './media';
import { buildMaxUploadRetryDelays } from '../uploads/maxUpload';
import {
	buildMaxAnswerCallbackBody,
	buildMaxMessageBody,
	buildMaxSendMessageQuery,
	getMaxAttachmentRetryOptions,
	hasMaxMessageAttachments,
	normalizeMaxMessageOperationResponse,
	parseMessageLink,
} from './messageHelpers';

const createContinueOnFailItem = (itemIndex: number, error: unknown): INodeExecutionData => ({
	json: {
		error: extractMaxErrorMessage(error),
	},
	pairedItem: {
		item: itemIndex,
	},
});

const waitFor = async (delayMs: number): Promise<void> => {
	if (delayMs <= 0) {
		return;
	}

	await sleep(delayMs);
};

export interface MaxAttachmentRetryConfig {
	enabled: boolean;
	retryCount: number;
	baseDelayMs: number;
}

export const executeWithAttachmentRetry = async <T>(
	requestFn: () => Promise<T>,
	retryConfig: MaxAttachmentRetryConfig,
	waitFn: (delayMs: number) => Promise<void> = waitFor,
): Promise<T> => {
	if (!retryConfig.enabled || retryConfig.retryCount <= 0) return await requestFn();
	for (const delay of buildMaxUploadRetryDelays(retryConfig.retryCount, retryConfig.baseDelayMs)) {
		try {
			return await requestFn();
		} catch (error) {
			if (!isMaxAttachmentNotReadyError(error)) throw toMaxNodeApiError(getMaxNode({}), error);
			await waitFn(delay);
		}
	}
	return await requestFn();
};

export const executeMessageResource = async (
	context: IExecuteFunctions,
	credentials: MaxApiCredentialsShape,
): Promise<INodeExecutionData[]> => {
	const items = context.getInputData();
	const results: INodeExecutionData[] = [];
	// Match the legacy message body when a caption expression returns a non-string.
	const messageText = (itemIndex: number, split = false) => {
		const value = context.getNodeParameter('text', itemIndex, '');
		if (typeof value !== 'string' || (split && !value.trim())) return '';
		return value;
	};

	// n8n retries the whole node, including already delivered parts and earlier items.
	const retryOnFail = getMaxNode(context).retryOnFail;
	const unsafeRetry = (itemIndex: number) =>
		new NodeOperationError(getMaxNode(context),
			'Disable Retry On Fail before sending split messages. A retry can duplicate delivered parts.',
			{ itemIndex });
	if (retryOnFail && !context.continueOnFail()) {
		for (let i = 0; i < items.length; i++) {
			if (context.getNodeParameter('operation', i) === 'send' &&
				(context.getNodeParameter('additionalFields', i, {}) as IDataObject)?.splitLongText === true &&
				messageText(i, true).length > 4000) {
				throw unsafeRetry(i);
			}
		}
	}
	// Callback IDs do not identify a chat. Pace all answers together within this execution.
	const deliveries = new Map<string, number>();
	const pacedDelivery = async (target: string, request: () => Promise<unknown>): Promise<unknown> => {
		const last = deliveries.get(target);
		if (last !== undefined) await waitFor(600 - (Date.now() - last));
		try {
			return await request();
		} finally {
			deliveries.set(target, Date.now());
		}
	};

	for (let itemIndex = 0; itemIndex < items.length; itemIndex++) {
		try {
			const operation = context.getNodeParameter('operation', itemIndex) as string;
			let response: unknown;
			const extra: IDataObject = {};
			const requiredId = (field: string, label = 'Message ID') => {
				const raw = context.getNodeParameter(field, itemIndex, '');
				if (Number.isFinite(raw) && !Number.isSafeInteger(raw))
					throw new NodeOperationError(getMaxNode(context),
						'Use a whole number or provide the exact ID as a string to avoid rounding.', { itemIndex });
				const value = typeof raw === 'string' || Number.isFinite(raw) ? String(raw).trim() : '';
				if (!value)
					throw new NodeOperationError(getMaxNode(context), `${label} is required.`, {
						itemIndex,
					});
				return value;
			};
			const format = () => {
				const value = context.getNodeParameter('format', itemIndex, 'markdown') as
					| 'markdown'
					| 'html'
					| 'plain';
				return value === 'plain' ? undefined : value;
			};

			switch (operation) {
				case 'send': {
					const recipientType = context.getNodeParameter('recipientType', itemIndex) as 'chat' | 'user';
					const recipientParameter = recipientType === 'chat' ? 'chatId' : 'userId';
					const recipientId = requiredId(recipientParameter, recipientType === 'chat' ? 'Chat ID' : 'User ID');
					if (getMaxNode(context).typeVersion >= 2 && !/^-?\d+$/.test(recipientId))
						throw new NodeOperationError(getMaxNode(context),
							`${recipientType === 'chat' ? 'Chat ID' : 'User ID'} must be a number.`, { itemIndex });
					const additionalFields = context.getNodeParameter('additionalFields', itemIndex, {}) as IDataObject;
					const replyId = additionalFields.replyToMessageId as string | undefined;
					const forwardId = additionalFields.forwardMessageId as string | undefined;
					if ((replyId && forwardId) || ((replyId || forwardId) && parseMessageLink(additionalFields.linkJson))) {
						throw new NodeOperationError(
							getMaxNode(context),
							'Choose only one reply, forward, or Link JSON.',
							{ itemIndex },
						);
					}
					// Saved Send workflows without the option must keep one request and their original format.
					const split = additionalFields.splitLongText === true;
					const text = messageText(itemIndex, split);
					if (split && text.length > 4000 && retryOnFail) throw unsafeRetry(itemIndex);
					const parts = split ? splitMessageText(text, (message) => {
						throw new NodeOperationError(getMaxNode(context), message, { itemIndex });
					}) : [text];
					const messageIds: string[] = [];
					const body = buildMaxMessageBody({
						text: parts[0],
						format: format(),
						attachments: additionalFields.attachmentsJson,
						link: replyId
							? { type: 'reply', mid: replyId }
							: forwardId
								? { type: 'forward', mid: forwardId }
								: additionalFields.linkJson,
						notify: typeof additionalFields.notify === 'boolean' ? additionalFields.notify : undefined,
					});
					const { media: attachments, keyboard } = await messageAttachments(
						context,
						credentials,
						itemIndex,
						body,
						additionalFields,
						false,
						parts.length > 1,
					);
					if (parts.length > 1) delete body.format;
					if (!text && !attachments.length && !keyboard && !body.link) {
						throw new NodeOperationError(
							getMaxNode(context),
							'Message content requires text, attachments, keyboard, or link.',
							{ itemIndex },
						);
					}
					for (let partIndex = 0; partIndex < parts.length; partIndex++) {
						const partBody: IDataObject = { ...body };
						if (parts[partIndex]) partBody.text = parts[partIndex];
						else {
							delete partBody.text;
							delete partBody.format;
						}
						const partAttachments = partIndex === 0 ? [...attachments] : [];
						if (partIndex === parts.length - 1 && keyboard) partAttachments.push(keyboard);
						if (partAttachments.length) partBody.attachments = partAttachments;
						else delete partBody.attachments;
						if (partIndex > 0) delete partBody.link;
						try {
							response = await executeWithAttachmentRetry(
								() => pacedDelivery(`${recipientType}:${String(recipientId).trim()}`, () =>
									maxApiRequest(context, credentials, 'POST', '/messages', {
										query: buildMaxSendMessageQuery(
											recipientType,
											recipientId,
											additionalFields.disableLinkPreview === true,
										),
										body: partBody,
									}),
								),
								{
									enabled: hasMaxMessageAttachments(partBody),
									...getMaxAttachmentRetryOptions(additionalFields),
								},
							);
						} catch (error) {
							if (partIndex > 0)
								throw new NodeOperationError(
									getMaxNode(context),
									`Failed to send part ${partIndex + 1}. ${partIndex} part(s) were already sent. ${messageIds.length ? `Delivered IDs ${messageIds.join(', ')}. ` : ''}Check delivery before retrying.`,
									{ itemIndex },
								);
							throw toMaxNodeApiError(getMaxNode(context), error);
						}
						if (parts.length > 1) {
							const id = normalizeMaxMessageOperationResponse(response).messageId;
							if (typeof id !== 'string' || !id.trim()) {
								throw new NodeOperationError(
									getMaxNode(context),
									`MAX did not confirm delivery of part ${partIndex + 1}. ${messageIds.length ? `Delivered IDs ${messageIds.join(', ')}. ` : ''}Check delivery before retrying.`,
									{ itemIndex },
								);
							}
							messageIds.push(id);
						}
					}

					if (parts.length > 1) extra.messageIds = messageIds;
					break;
				}
				case 'get': {
					const messageId = requiredId('messageId');
					response = await maxApiRequest(
						context,
						credentials,
						'GET',
						`/messages/${encodeURIComponent(messageId)}`,
					);
					break;
				}
				case 'delete': {
					const messageId = requiredId('messageId');
					extra.messageId = messageId;
					response = await maxApiRequest(context, credentials, 'DELETE', '/messages', {
						query: { message_id: messageId },
					});
					if (response && typeof response === 'object' && 'success' in response &&
						(response.success === true || response.success === 'true')) {
						extra.deleted = true;
					}
					break;
				}
				case 'edit':
				case 'answerCallback': {
					const callback = operation === 'answerCallback';
					const id = requiredId(callback ? 'callbackId' : 'messageId', callback ? 'Callback ID' : 'Message ID');
					extra[callback ? 'callbackId' : 'messageId'] = id;
					const additionalFields = context.getNodeParameter('additionalFields', itemIndex, {}) as IDataObject;
					let message: IDataObject = {};
					if (!callback || context.getNodeParameter('updateMessage', itemIndex, true)) {
						const text = messageText(itemIndex);
						if (text.length > 4000)
							throw new NodeOperationError(
								getMaxNode(context),
								'An edited message cannot exceed 4000 characters.',
								{ itemIndex },
							);
						message = buildMaxMessageBody({
							text,
							format: format(),
							// v1 gave explicitly supplied JSON priority over Keep Unchanged.
							attachments: getMaxNode(context).typeVersion >= 2 &&
								context.getNodeParameter('attachmentsMode', itemIndex, 'keep') !== 'replace'
								? undefined : additionalFields.attachmentsJson,
							link: additionalFields.linkJson,
							notify: typeof additionalFields.notify === 'boolean' ? additionalFields.notify : undefined,
						});
						const { media, keyboard } = await messageAttachments(
							context,
							credentials,
							itemIndex,
							message,
							additionalFields,
							true,
							false,
						);
						if (keyboard) media.push(keyboard);
						if (media.length || context.getNodeParameter('attachmentsMode', itemIndex, 'keep') === 'remove')
							message.attachments = media;
					}
					if (!callback && !('text' in message) && !('attachments' in message) && !('link' in message))
						throw new NodeOperationError(
							getMaxNode(context),
							'Message content requires text, attachments, or link data.',
							{ itemIndex },
						);
					const body = callback
						? buildMaxAnswerCallbackBody({
								notification: context.getNodeParameter('notification', itemIndex, '') as string,
								messageBody: message,
							})
						: message;
					response = await executeWithAttachmentRetry(
						() => {
							const request = () => maxApiRequest(
								context,
								credentials,
								callback ? 'POST' : 'PUT',
								callback ? '/answers' : '/messages',
								{ query: callback ? { callback_id: id } : { message_id: id }, body },
							);
							return callback ? pacedDelivery('answers', request) : request();
						},
						{ enabled: hasMaxMessageAttachments(message), ...getMaxAttachmentRetryOptions(additionalFields) },
					);
					break;
				}
				default:
					throw new Error(`Unsupported message operation: ${operation}`);
			}

			const normalized = normalizeMaxMessageOperationResponse(response);
			if (normalized.messageId != null) delete extra.messageId;
			results.push({
				json: { ...normalized, ...extra },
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
