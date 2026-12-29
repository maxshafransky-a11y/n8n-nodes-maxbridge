import type { IDataObject, IExecuteFunctions, INodeExecutionData, IHttpRequestMethods } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { botOutput, chatOutput, memberOutput } from '../descriptions/output';
import { getMaxNode } from '../maxNodeContext';
import { extractMaxErrorMessage, toMaxNodeApiError } from '../errors/maxApiError';
import { maxApiRequest, type MaxApiCredentialsShape } from '../transport/maxApiRequest';

export async function executeAdditionalResource(
	ctx: IExecuteFunctions,
	credentials: MaxApiCredentialsShape,
	resource: string,
): Promise<INodeExecutionData[]> {
	const results: INodeExecutionData[] = [];
	for (let i = 0; i < ctx.getInputData().length; i++) {
		const itemStart = results.length;
		try {
			const operation = ctx.getNodeParameter('operation', i) as string;
			const param = (name: string, fallback?: unknown): unknown =>
				ctx.getNodeParameter(name, i, fallback as never);
			const pageLimit = (): number => {
				if (param('returnAll', false)) return Infinity;
				const raw = param('limit', 50);
				const value = typeof raw === 'string' && /^\d+$/.test(raw.trim()) ? Number(raw) : raw;
				if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1)
					throw new NodeOperationError(getMaxNode(ctx), 'Limit must be a positive integer.', { itemIndex: i });
				return value;
			};
			const required = (name: string, label: string): string => {
				const raw = param(name, '');
				if (Number.isFinite(raw) && !Number.isSafeInteger(raw))
					throw new NodeOperationError(getMaxNode(ctx),
						`${label} must be a whole number. Use a string for exact large IDs.`, { itemIndex: i });
				const value = typeof raw === 'string' || Number.isFinite(raw) ? String(raw).trim() : '';
				if (!value) throw new NodeOperationError(getMaxNode(ctx), `${label} is required`, { itemIndex: i });
				return value;
			};
			const numericId = (name: string, label: string): string => {
				const value = required(name, label);
				if (!/^-?\d+$/.test(value))
					throw new NodeOperationError(getMaxNode(ctx), `${label} must be a number`, { itemIndex: i });
				return value;
			};
			const request = (method: IHttpRequestMethods, path: string, query?: IDataObject, body?: IDataObject) =>
				maxApiRequest(ctx, credentials, method, path, { query, body });
			const pageItems = (response: unknown, key: 'members' | 'messages'): IDataObject[] => {
				const rows = (response as IDataObject | null)?.[key];
				if (!Array.isArray(rows) || rows.some((row) => !row || typeof row !== 'object' || Array.isArray(row)))
					throw new NodeOperationError(getMaxNode(ctx), `MAX did not return a valid ${key} list.`, {
						itemIndex: i,
					});
				return rows as IDataObject[];
			};
			const fields =
				resource === 'bot' && operation === 'getInfo' ? botOutput :
				resource === 'chat' && (operation === 'get' ||
					(operation === 'update' && getMaxNode(ctx).typeVersion >= 2)) ? chatOutput :
				resource === 'chat' && ['getMembership', 'getMembers', 'getAdmins'].includes(operation)
					? memberOutput : undefined;
			const mode = fields && param('simplify', operation !== 'update');
			let included = fields && mode ? fields.simple : undefined;
			if (fields && mode === 'selectedFields' && getMaxNode(ctx).type?.endsWith('Tool')) {
				const selected = param('selectedFields', []);
				included = [fields.id, ...[...fields.simple, ...fields.extra].filter(
					key => Array.isArray(selected) && selected.includes(key),
				)];
			}
			const output = (data: unknown) => {
				let json =
					data && typeof data === 'object' && !Array.isArray(data)
						? (data as IDataObject)
						: { result: data ?? null };
				if (included)
					json = Object.fromEntries(Object.entries(json).filter(([key]) => included.includes(key)));
				results.push({ json, pairedItem: { item: i } });
			};
			if (resource === 'bot') {
				if (operation === 'getInfo') output(await request('GET', '/me'));
				else if (operation === 'setCommands') {
					const commands = param('commands.command', []) as Array<{ name?: string; description?: string }>;
					const clear = param('confirmClearCommands', false) === true;
					if (!Array.isArray(commands))
						throw new NodeOperationError(getMaxNode(ctx), 'Add commands as individual rows.', { itemIndex: i });
					if (!commands.length && !clear)
						throw new NodeOperationError(getMaxNode(ctx),
							'Add a command or enable Confirm Clearing All Commands to remove the entire bot menu.',
							{ itemIndex: i });
					if (commands.length && clear)
						throw new NodeOperationError(getMaxNode(ctx),
							'Disable Confirm Clearing All Commands to set commands, or remove all rows to clear the menu.',
							{ itemIndex: i });
					if (commands.length > 32)
						throw new NodeOperationError(getMaxNode(ctx), 'A bot can have at most 32 commands', {
							itemIndex: i,
						});
					const mapped = commands.map((command) => {
						const name = String(command.name ?? '')
							.trim()
							.replace(/^\//, '');
						const description = String(command.description ?? '').trim();
						if (!name || name.length > 64 || description.length > 128)
							throw new NodeOperationError(getMaxNode(ctx), 'Invalid command name or description', {
								itemIndex: i,
							});
						return description ? { name, description } : { name };
					});
					output(await request('PATCH', '/me/commands', undefined, { commands: mapped }));
				} else throw new NodeOperationError(getMaxNode(ctx), `Unsupported bot operation: ${operation}`);
			} else if (resource === 'video') {
				if (operation !== 'get')
					throw new NodeOperationError(getMaxNode(ctx), `Unsupported video operation: ${operation}`);
				output(await request('GET', `/videos/${encodeURIComponent(required('videoId', 'Video token'))}`));
			} else if (resource === 'chat') {
				const chatId = numericId('chatId', 'Chat ID');
				const base = `/chats/${encodeURIComponent(chatId)}`;
				switch (operation) {
					case 'get':
						output(await request('GET', base));
						break;
					case 'update': {
						const fields = param('updateFields', {}) as {
							title?: string;
							description?: string;
							notify?: boolean;
						};
						const body: IDataObject = {};
						if (fields.title?.trim()) body.title = fields.title.trim();
						if (fields.description !== undefined) body.description = fields.description;
						if (!Object.keys(body).length)
							throw new NodeOperationError(getMaxNode(ctx), 'Add a title or a description to change', {
								itemIndex: i,
							});
						if (fields.notify === false) body.notify = false;
						output(await request('PATCH', base, undefined, body));
						break;
					}
					case 'sendAction': {
						const action = required('action', 'Action');
						output({
							...((await request('POST', `${base}/actions`, undefined, { action })) as IDataObject),
							chatId,
							action,
						});
						break;
					}
					case 'pin': {
						const messageId = required('messageId', 'Message ID');
						output({
							...((await request('PUT', `${base}/pin`, undefined, {
								message_id: messageId,
								notify: param('notify', true) as boolean,
							})) as IDataObject),
							chatId,
							messageId,
						});
						break;
					}
					case 'unpin':
						output({ ...((await request('DELETE', `${base}/pin`)) as IDataObject), chatId });
						break;
					case 'getPinned': {
						const result = (await request('GET', `${base}/pin`)) as IDataObject;
						output({ ...result, chatId, message: result?.message ?? null });
						break;
					}
					case 'getMembership':
						output(await request('GET', `${base}/members/me`));
						break;
					case 'leave':
						output({ ...((await request('DELETE', `${base}/members/me`)) as IDataObject), chatId });
						break;
					case 'removeMember': {
						const userId = numericId('userId', 'User ID');
						output({
							...((await request('DELETE', `${base}/members`, {
								user_id: userId,
								block: (param('block', false) as boolean) || undefined,
							})) as IDataObject),
							chatId,
							userId,
						});
						break;
					}
					case 'getAdmins': {
						const response = (await request('GET', `${base}/members/admins`)) as { members?: IDataObject[] };
						for (const member of pageItems(response, 'members')) output(member);
						break;
					}
					case 'getMembers': {
						const limit = pageLimit();
						const filters = param('filters', {}) as { userIds?: string };
						const ids = (filters.userIds ?? '')
							.split(',')
							.map((x) => x.trim())
							.filter(Boolean)
							.join(',');
						if (ids && ids.split(',').some((id) => !/^-?\d+$/.test(id)))
							throw new NodeOperationError(getMaxNode(ctx), 'User IDs must be numbers', { itemIndex: i });
						let marker: string | number | undefined;
						const markers = new Set<string>();
						let count = 0;
						do {
							const response = (await request(
								'GET',
								`${base}/members`,
								ids ? { user_ids: ids } : { count: Math.min(100, limit - count), marker },
							)) as { members?: IDataObject[]; marker?: string | number | null };
							const members = pageItems(response, 'members');
							for (const member of members.slice(0, limit - count)) output(member);
							count += members.length;
							const next = response.marker ?? undefined;
							if (ids || next === undefined) break;
							if (!members.length || markers.has(String(next)))
								throw new NodeOperationError(getMaxNode(ctx), 'MAX returned an invalid or repeated member marker. The member list may be incomplete.', { itemIndex: i });
							markers.add(String(next));
							marker = next;
						} while (marker !== undefined && count < limit);
						break;
					}
					default:
						throw new NodeOperationError(getMaxNode(ctx), `Unsupported chat operation: ${operation}`);
				}
			} else if (resource === 'message' && operation === 'getAll') {
				const chatId = numericId('chatId', 'Chat ID');
				const limit = pageLimit();
				const filters = param('filters', {}) as { before?: string; after?: string };
				const date = (value: string | undefined) => {
					if (!value) return undefined;
					const n = Date.parse(value);
					if (!Number.isFinite(n))
						throw new NodeOperationError(getMaxNode(ctx), 'Invalid date', { itemIndex: i });
					return n;
				};
				let from = date(filters.before);
				const to = date(filters.after);
				if (from !== undefined && to !== undefined && from <= to)
					throw new NodeOperationError(getMaxNode(ctx), 'Older Than must be later than Newer Than', {
						itemIndex: i,
					});
				let count = 0;
				let boundary: IDataObject[] = [];
				while (count < limit) {
					const pageSize = Math.min(100, limit - count);
					const response = (await request('GET', '/messages', {
						chat_id: chatId,
						count: pageSize,
						from,
						to,
					})) as { messages?: IDataObject[] };
					const messages = pageItems(response, 'messages');
					if (boundary.length && !messages.some((message) => message.timestamp === from)) {
						// An exclusive cursor omits the boundary. Probe one millisecond later to recover
						// every record at that timestamp, including identical forwards.
						const probe = (await request('GET', '/messages', {
							chat_id: chatId, count: 100, from: (from as number) + 1, to,
						})) as { messages?: IDataObject[] };
						const probeMessages = pageItems(probe, 'messages');
						const sameTime = probeMessages.filter((message) => message.timestamp === from);
						// View counters and other mutable fields may change between requests.
						const mid = (message: IDataObject) => (message.body as IDataObject | null)?.mid;
						const ids = new Set(sameTime.map(mid));
						const missing = boundary.some((message) => mid(message) && !ids.has(mid(message)));
						if (missing || sameTime.length < boundary.length || (probeMessages.length >= 100 && sameTime.length === probeMessages.length) ||
							probeMessages.some((message) => typeof message.timestamp !== 'number' || !Number.isSafeInteger(message.timestamp) || message.timestamp > (from as number)))
							throw new NodeOperationError(getMaxNode(ctx), 'MAX returned an ambiguous timestamp boundary. Narrow the date range to retrieve messages.', { itemIndex: i });
						for (const message of sameTime.slice(0, limit - count)) { output(message); count++; }
						if (count >= limit) break;
					}
					if (messages.length < pageSize || messages.length >= limit - count) {
						for (const message of messages.slice(0, limit - count)) output(message);
						break;
					}
					const timestamps = messages.map((message) => message.timestamp);
					if (timestamps.some((timestamp) => typeof timestamp !== 'number' || !Number.isSafeInteger(timestamp)))
						throw new NodeOperationError(getMaxNode(ctx), 'MAX returned a missing timestamp. Narrow the date range to retrieve messages.', { itemIndex: i });
					const next = Math.min(...(timestamps as number[]));
					if (from !== undefined && next >= from)
						throw new NodeOperationError(
							getMaxNode(ctx),
							'MAX returned a repeated or missing timestamp. Narrow the date range to retrieve messages.',
							{ itemIndex: i },
						);
					// Fetch the entire boundary timestamp again, so records without IDs are not deduplicated or lost.
					boundary = messages.filter((message) => message.timestamp === next);
					for (const message of messages) {
						if (message.timestamp === next) continue;
						output(message);
						count++;
					}
					from = next;
				}
			} else throw new NodeOperationError(getMaxNode(ctx), `Unsupported resource: ${resource}`);
		} catch (error) {
			if (ctx.continueOnFail()) {
				// Never pass an incomplete page to downstream actions as a successful result.
				results.length = itemStart;
				results.push({ json: { error: extractMaxErrorMessage(error) }, pairedItem: { item: i } });
				continue;
			}
			if (error instanceof NodeOperationError) error.context.itemIndex = i;
			throw error instanceof NodeOperationError ? error : toMaxNodeApiError(getMaxNode(ctx), error, i);
		}
	}
	return results;
}
