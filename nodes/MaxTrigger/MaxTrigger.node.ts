import { createHash } from 'crypto';
import type {
	IDataObject,
	IHookFunctions,
	INode,
	INodeExecutionData,
	INodeProperties,
	INodeType,
	INodeTypeDescription,
	IObservableObject,
	IWebhookFunctions,
	IWebhookResponseData,
} from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError, ObservableObject, randomString, sleep } from 'n8n-workflow';

import { extractMaxStatusCode, hasMaxErrorCode, toMaxNodeApiError } from '../Max/errors/maxApiError';
import type { MaxApiCredentialsShape } from '../Max/transport/maxApiRequest';
import { maxApiRequest } from '../Max/transport/maxApiRequest';
import {
	buildMaxSubscriptionBody,
	findMaxSubscriptionByUrl,
	hasValidMaxWebhookSecret,
	matchesSubscription,
	normalizeMaxWebhookSecret,
	UPDATE_TYPES,
	normalizeMaxTriggerEvent,
} from './triggerHelpers';

const TRIGGER_STATIC_SUBSCRIPTION_URL = 'subscriptionUrl';

const FALLBACK_TRIGGER_NODE: INode = {
	id: 'maxTrigger',
	name: 'Max Trigger',
	type: 'maxTrigger',
	typeVersion: 1,
	position: [0, 0],
	parameters: {},
};

const getMaxTriggerNode = (context: { getNode?: () => INode }): INode => {
	if (typeof context.getNode === 'function') {
		return context.getNode();
	}

	return FALLBACK_TRIGGER_NODE;
};

function triggerField(ctx: IHookFunctions | IWebhookFunctions, field: 'webhookPath' | 'webhookSecret'): string {
	if ((getMaxTriggerNode(ctx).typeVersion ?? 1) < 2) return ctx.getNodeParameter(field, '') as string;
	const additional = ctx.getNodeParameter('additionalFields', {}) as IDataObject;
	return (additional[field] ?? '') as string;
}

function triggerEvents(ctx: IHookFunctions | IWebhookFunctions): string[] {
	const field = getMaxTriggerNode(ctx).typeVersion >= 2 ? 'events' : 'updateTypes';
	return ctx.getNodeParameter(field, []) as string[];
}

const webhookPathField: INodeProperties = {
	displayName: 'Webhook Path',
	name: 'webhookPath',
	type: 'string',
	default: '',
	placeholder: 'max/orders-1',
	noDataExpression: true,
	description: 'Unique path after the n8n webhook prefix. Leave empty to keep the automatic URL. Use a separate path for each trigger.',
};

const webhookSecretField: INodeProperties = {
	displayName: 'Webhook Secret',
	name: 'webhookSecret',
	type: 'string',
	typeOptions: { password: true },
	default: '',
	description: 'Secret expected in the X-Max-Bot-Api-Secret header. Leave empty to generate one for a new subscription.',
};

const clearStoredSubscription = (staticData: IDataObject): void => {
	// n8n can delete and re-create a listener during a restart.
	if (staticData.generatedSecret) staticData.generatedSecretUrl = staticData[TRIGGER_STATIC_SUBSCRIPTION_URL];
	delete staticData[TRIGGER_STATIC_SUBSCRIPTION_URL];
	delete staticData.subscriptionTime;
	delete staticData.manualSecret;
	delete staticData.secretHash;
};
function prepareListener(ctx: IHookFunctions): void {
	// An internal cleanup can follow a failed manual check.
	if (ctx.getMode?.() === 'manual') subscriptionState(ctx);
	const path = triggerField(ctx, 'webhookPath');
	if (path && !/^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(path))
		throw new NodeOperationError(
			getMaxTriggerNode(ctx),
			'Use a webhook path like max/orders-1. Only letters, numbers, underscores, hyphens and slashes between segments are allowed.',
		);
}

function listenerUrl(ctx: IHookFunctions | IWebhookFunctions): string | undefined {
	// During delivery only the resource URL accounts for n8n's test listener.
	if ('getWebhookResourceUrl' in ctx && typeof ctx.getWebhookResourceUrl === 'function')
		return ctx.getWebhookResourceUrl('default');
	return ctx.getNodeWebhookUrl?.('default');
}

// n8n observes existing children on load, but plain objects assigned later are not wrapped.
function trackedState(state: IDataObject, parent: IDataObject): IDataObject {
	return typeof parent.__dataChanged === 'boolean'
		? ObservableObject.create(state, parent as IObservableObject)
		: state;
}

function subscriptionState(ctx: IHookFunctions | IWebhookFunctions): IDataObject {
	const data = savedSubscriptions(ctx);
	const test = data.testSubscription as IDataObject | undefined;
	// n8n removes a completed manual listener in internal mode.
	if (
		ctx.getMode?.() === 'manual' ||
		(test?.subscriptionUrl && listenerUrl(ctx) === test.subscriptionUrl) ||
		(test?.listenerUrl && listenerUrl(ctx) === test.listenerUrl)
	) {
		// Keep the test identity even if registration fails or cleanup runs twice.
		if (!test) data.testSubscription = trackedState({}, data);
		if (ctx.getMode?.() === 'manual') (data.testSubscription as IDataObject).listenerUrl = listenerUrl(ctx);
		return data.testSubscription as IDataObject;
	}
	return data;
}

function savedSubscriptions(ctx: IHookFunctions | IWebhookFunctions): IDataObject {
	// n8n keys node data by display name. Keep both listeners stable across a rename.
	const data = ctx.getWorkflowStaticData('node');
	const node = ctx.getNode?.();
	const workflowId = ctx.getWorkflow?.().id;
	const credentialId = node?.credentials?.maxApi?.id;
	if (!workflowId || !node?.id || !credentialId) return data;
	const global = ctx.getWorkflowStaticData('global');
	const identity = JSON.stringify([workflowId, node.id, credentialId]);
	const key = 'maxBridge:' + createHash('sha256').update(identity).digest('hex');
	if (!global[key]) {
		const saved: IDataObject = {};
		for (const field of ['subscriptionUrl', 'subscriptionTime', 'generatedSecret', 'generatedSecretUrl', 'manualSecret', 'secretHash', 'testSubscription', 'removalPending', 'unconfirmedUrl', 'recheckOnActivation']) {
			if (data[field] !== undefined) {
				saved[field] = data[field];
				delete data[field];
			}
		}
		global[key] = trackedState(saved, global);
	}
	return global[key] as IDataObject;
}

const occupiedPath = (ctx: IHookFunctions) =>
	new NodeOperationError(
		getMaxTriggerNode(ctx),
		'Check GET /subscriptions to see whether this webhook path is already registered with MAX. Verify ownership before removing or replacing any registration. A matching URL alone is insufficient.',
	);

function creationTime(value: unknown): number | undefined {
	return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

// A deletion error can discard in-memory changes in n8n. Compare against the last saved registration.
function checkedSubscription(ctx: IHookFunctions, response: IDataObject, url: string, expected?: unknown) {
	if (!Array.isArray(response?.subscriptions) || response.subscriptions.some(entry =>
		typeof entry?.url !== 'string' || !/^https?:\/\/[^\s/]/i.test(entry.url) ||
		/\s/.test(entry.url) || !URL.canParse(entry.url))) throw occupiedPath(ctx);
	if (response.subscriptions.filter(entry => entry?.url === url).length > 1) throw occupiedPath(ctx);
	const current = findMaxSubscriptionByUrl(response, url);
	if (current && expected !== undefined && (expected === null || creationTime(current.time) !== expected))
		throw occupiedPath(ctx);
	return current;
}

async function readRegistration(ctx: IHookFunctions, credentials: MaxApiCredentialsShape, url: string, expected?: unknown) {
	const list = await maxApiRequest(ctx, credentials, 'GET', '/subscriptions');
	return checkedSubscription(ctx, list as IDataObject, url, expected);
}

async function registrationPathsFree(
	ctx: IHookFunctions, credentials: MaxApiCredentialsShape, previous: unknown, pending: string,
): Promise<boolean> {
	const list = await maxApiRequest(ctx, credentials, 'GET', '/subscriptions') as IDataObject;
	if (checkedSubscription(ctx, list, pending)) return false;
	return typeof previous !== 'string' || previous === pending || !checkedSubscription(ctx, list, previous);
}

const uncertainRequest = (error: unknown) =>
	['ETIMEDOUT', 'ESOCKETTIMEDOUT', 'ECONNRESET', 'ECONNABORTED'].some(code => hasMaxErrorCode(error, code));

// MAX confirms the write separately from the read that supplies its creation time.
async function readAfterRegistration(ctx: IHookFunctions, credentials: MaxApiCredentialsShape, url: string) {
	for (let attempt = 0; ; attempt++) {
		try {
			return await readRegistration(ctx, credentials, url);
		} catch (error) {
			if (!uncertainRequest(error) && extractMaxStatusCode(error) !== 503)
				throw error instanceof NodeOperationError ? error : toMaxNodeApiError(getMaxTriggerNode(ctx), error);
			if (attempt >= 2) throw new NodeOperationError(getMaxTriggerNode(ctx),
				'MAX accepted the webhook but three confirmation reads failed. When MAX responds, check GET /subscriptions and verify ownership before retrying. Leave unverified registrations untouched.');
			await sleep(250 * (attempt + 1));
		}
	}
}

async function removeSubscription(
	ctx: IHookFunctions, credentials: MaxApiCredentialsShape, url: string, expected: unknown,
	options: { moving?: boolean; deactivating?: IDataObject } = {},
) {
	// A failed preflight sent no DELETE. A later deactivation must check the registration again.
	if (expected !== undefined && !await readRegistration(ctx, credentials, url, expected)) return;
	const state = options.deactivating;
	let result: IDataObject;
	try {
		result = (await maxApiRequest(ctx, credentials, 'DELETE', '/subscriptions', {
			query: { url }, retryOnRateLimit: false,
		})) as IDataObject;
	} catch (error) {
		const uncertain = uncertainRequest(error);
		const refused = !uncertain && extractMaxStatusCode(error) === 429 && creationTime(expected) !== undefined;
		if (state && !refused) state.removalPending = true;
		// A lost response is not a reason to repeat DELETE. Only absence confirms cleanup.
		// A move must reconcile both registrations together in create().
		if (!options.moving && uncertain && !await readRegistration(ctx, credentials, url, expected)) {
			if (state) delete state.removalPending;
			return;
		}
		throw toMaxNodeApiError(getMaxTriggerNode(ctx), error);
	}
	if (result?.success !== true && result?.success !== 'true') {
		if (state) state.removalPending = true;
		throw new NodeOperationError(getMaxTriggerNode(ctx), 'MAX did not confirm removal of the webhook.');
	}
}

async function confirmSubscription(
	ctx: IHookFunctions,
	credentials: MaxApiCredentialsShape,
	body: IDataObject,
	newPath: boolean,
	updateTypes: string[],
	state: IDataObject,
) {
	const url = body.url as string;
	if (newPath && await readRegistration(ctx, credentials, url)) throw occupiedPath(ctx);

	let result: IDataObject;
	try {
		result = (await maxApiRequest(ctx, credentials, 'POST', '/subscriptions', {
			body, returnSubscriptionRefusal: true, retryOnRateLimit: false,
		})) as IDataObject;
	} catch (error) {
		if (!uncertainRequest(error)) throw toMaxNodeApiError(getMaxTriggerNode(ctx), error);
		// A timeout can follow a successful POST. Preserve the address before any further reads.
		state.unconfirmedUrl = url;
		if (!newPath) throw toMaxNodeApiError(getMaxTriggerNode(ctx), error);
		// A read-back cannot confirm ownership or the secret. Never overwrite an ambiguous registration.
		const found = await readRegistration(ctx, credentials, url);
		if (!found) throw toMaxNodeApiError(getMaxTriggerNode(ctx), error);
		if (!matchesSubscription(found.update_types, updateTypes)) throw occupiedPath(ctx);
		throw new NodeOperationError(getMaxTriggerNode(ctx),
			'The webhook is listed but MAX did not confirm its secret. Verify the registration before retrying or choose a new path.');
	}
	return result?.success;
}

// n8n can call internal cleanup on this same state immediately after a failed activation.
// This marker must not disable an ordinary deactivation after a successful registration.
const failedActivation = new WeakSet<IDataObject>();
function guardActivation(action: (this: IHookFunctions) => Promise<boolean>) {
	return async function (this: IHookFunctions): Promise<boolean> {
		const state = typeof this.getWorkflowStaticData === 'function' ? subscriptionState(this) : undefined;
		try {
			const result = await action.call(this);
			if (state && result) failedActivation.delete(state);
			return result;
		} catch (error) {
			if (state) {
				if (state.recheckOnActivation) delete state.recheckOnActivation;
				failedActivation.add(state);
			}
			throw error instanceof NodeOperationError ? error : toMaxNodeApiError(getMaxTriggerNode(this), error);
		}
	};
}

export class MaxTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'MAX Bridge Trigger',
		name: 'maxTrigger',
		icon: {
			light: 'file:../../icons/max.svg',
			dark: 'file:../../icons/max.dark.svg',
		},
		group: ['trigger'],
		version: [1, 2],
		usableAsTool: false as unknown as true,
		description: 'Handle MAX webhook updates',
		subtitle: '={{ ($nodeVersion >= 2 ? $parameter["events"] : $parameter["updateTypes"]).join(", ") || "All updates" }}',
		defaults: {
			name: 'MAX Bridge Trigger',
		},
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'maxApi',
				required: true,
			},
		],
		webhooks: [
			{
				name: 'default',
				httpMethod: 'POST',
				responseMode: 'onReceived',
				path: '={{ ($nodeVersion >= 2 ? $parameter["additionalFields"]?.webhookPath : $parameter["webhookPath"]) || "webhook" }}',
				isFullPath: '={{ !!($nodeVersion >= 2 ? $parameter["additionalFields"]?.webhookPath : $parameter["webhookPath"]) }}' as unknown as boolean,
			},
		],
		properties: [
			{
				displayName: 'Update Types',
				name: 'updateTypes',
				type: 'multiOptions',
				options: UPDATE_TYPES,
				default: [],
				description: 'Optional update type filters for the registered webhook',
				displayOptions: { show: { '@version': [1] } },
			},
			{
				...webhookPathField,
				displayOptions: { show: { '@version': [1] } },
			},
			{
				...webhookSecretField,
				displayOptions: { show: { '@version': [1] } },
			},
			{
				displayName: 'Events',
				name: 'events',
				type: 'multiOptions',
				options: UPDATE_TYPES,
				default: [],
				description: 'Optional update type filters for the registered webhook',
				displayOptions: { show: { '@version': [2] } },
			},
			{
				displayName: 'Additional Fields',
				name: 'additionalFields',
				type: 'collection',
				placeholder: 'Add Field',
				default: {},
				options: [webhookPathField, webhookSecretField],
				displayOptions: { show: { '@version': [2] } },
			},
		],
	};

	webhookMethods = {
		default: {
			checkExists: guardActivation(async function (this: IHookFunctions): Promise<boolean> {
				prepareListener(this);
				const credentials = (await this.getCredentials('maxApi')) as MaxApiCredentialsShape;
				const webhookUrl = this.getNodeWebhookUrl('default');
				if (!webhookUrl) {
					return false;
				}

				const staticData = subscriptionState(this);
				const sameUrl = staticData[TRIGGER_STATIC_SUBSCRIPTION_URL] === webhookUrl;
				const subscription = await readRegistration(this, credentials, webhookUrl,
					sameUrl ? staticData.subscriptionTime : undefined);

				if (subscription) {
					if (staticData.recheckOnActivation) delete staticData.recheckOnActivation;
					if (staticData.removalPending || (sameUrl && staticData.unconfirmedUrl)) return false;
					const manual = normalizeMaxWebhookSecret(triggerField(this, 'webhookSecret'));
					if (!sameUrl) throw occupiedPath(this);
					// Older versions stored only the URL. Keep their first observed MAX timestamp.
					const time = creationTime(subscription.time);
					if (time !== undefined && staticData.subscriptionTime === undefined) staticData.subscriptionTime = time;
					// On restore, replacing a working 0.1.5 URL can make n8n remove it on activation failure.
					const activation = this.getActivationMode?.();
					// n8n also uses update when reconciling a missing local webhook route.
					if (activation && ['init', 'activate', 'leadershipChange', 'update'].includes(activation) &&
						staticData.manualSecret === undefined && !staticData.generatedSecret &&
						matchesSubscription(subscription.update_types, triggerEvents(this))) return true;
					// GET never returns the registered secret.
					if (staticData.manualSecret !== !!manual) return false;
					if (manual && staticData.secretHash !== createHash('sha256').update(manual).digest('hex')) return false;
					if (staticData.manualSecret === false && !staticData.generatedSecret) return false;
					return matchesSubscription(
						subscription.update_types,
						triggerEvents(this),
					);
				}

				// Retain the last URL until a replacement has been accepted by MAX.
				return false;
			}),
			create: guardActivation(async function (this: IHookFunctions): Promise<boolean> {
				prepareListener(this);
				const credentials = (await this.getCredentials('maxApi')) as MaxApiCredentialsShape;
				const webhookUrl = this.getNodeWebhookUrl('default');
				if (!webhookUrl) {
					throw new NodeOperationError(
						getMaxTriggerNode(this),
						'n8n did not provide a webhook URL for the MAX trigger.',
					);
				}

				const updateTypes = triggerEvents(this);
				const manual = normalizeMaxWebhookSecret(triggerField(this, 'webhookSecret'));
				const staticData = subscriptionState(this);
				// A single empty list during deactivation may be stale. Check both paths on a separate activation.
				if (staticData.recheckOnActivation && typeof staticData.unconfirmedUrl === 'string') {
					delete staticData.recheckOnActivation;
					if (!await registrationPathsFree(this, credentials, staticData.subscriptionUrl, staticData.unconfirmedUrl))
						throw occupiedPath(this);
					delete staticData.unconfirmedUrl;
					delete staticData.removalPending;
					if (staticData.subscriptionUrl) clearStoredSubscription(staticData);
				}
				let previous = staticData[TRIGGER_STATIC_SUBSCRIPTION_URL];
				// An unverified registration is not proof of ownership.
				const pending = staticData.unconfirmedUrl;
				if (typeof pending === 'string') {
					if (pending === webhookUrl) throw new NodeOperationError(getMaxTriggerNode(this),
						'The registration is unresolved. Verify ownership of the relevant addresses in GET /subscriptions. Resolve the conflict, then deactivate the trigger or choose a different free Webhook Path.');
					if (await readRegistration(this, credentials, pending)) throw occupiedPath(this);
				}
				const saved = (previous ?? staticData.generatedSecretUrl) === webhookUrl
					? staticData.generatedSecret : undefined;
				const webhookSecret = manual ?? (typeof saved === 'string' && saved ? saved : randomString(48));

				// Keep previously accepted legacy values, including underscores used by older MAX examples.
				const manualHash = manual && createHash('sha256').update(manual).digest('hex');
				const legacySecret = (previous === webhookUrl && staticData.manualSecret === undefined) ||
					(staticData.manualSecret === true && staticData.secretHash === manualHash);
				if (manual && !legacySecret && !/^[a-zA-Z0-9_-]{5,256}$/.test(manual)) {
					throw new NodeOperationError(getMaxTriggerNode(this),
						'Use a webhook secret of 5–256 letters, digits, hyphens or underscores.');
				}
				if (staticData.removalPending || (previous && typeof pending === 'string')) {
					const list = (await maxApiRequest(this, credentials, 'GET', '/subscriptions')) as IDataObject;
					const current = checkedSubscription(this, list, previous as string, staticData.subscriptionTime);
					if (current) {
						// GET never proves the secret. Only resume listening, without writing to MAX.
						if (previous === webhookUrl && staticData.manualSecret === !!manual &&
							(manual ? staticData.secretHash === manualHash : !!saved) &&
							matchesSubscription(current.update_types, updateTypes)) return true;
						throw occupiedPath(this);
					}
					// A stale empty list must not erase the original address or allow a POST back to it.
					if (typeof pending === 'string') {
						if (previous === webhookUrl) throw occupiedPath(this);
					} else {
						clearStoredSubscription(staticData);
						delete staticData.removalPending;
					}
					previous = undefined;
				}
				// A vacant path can be reused by another workflow while the new URL is registered.
				let retirePrevious = false;
				if (typeof previous === 'string' && (staticData.subscriptionTime !== undefined || previous !== webhookUrl)) {
					const old = await readRegistration(this, credentials, previous, staticData.subscriptionTime);
					if (old && creationTime(staticData.subscriptionTime) === undefined) throw occupiedPath(this);
					retirePrevious = !!old && previous !== webhookUrl;
				}
				const stageLegacySecret = !manual && previous === webhookUrl &&
					staticData.manualSecret === undefined && !saved;
				if (stageLegacySecret) staticData.generatedSecret = webhookSecret;
				const confirmed = await confirmSubscription(
					this, credentials, buildMaxSubscriptionBody(webhookUrl, webhookSecret, updateTypes),
					previous !== webhookUrl, updateTypes, staticData,
				);
				if (confirmed !== true && confirmed !== 'true') {
					// Only an explicit refusal rules out a registration with the prepared secret.
					if (confirmed === false && stageLegacySecret && staticData.generatedSecret === webhookSecret)
						delete staticData.generatedSecret;
					throw new NodeOperationError(getMaxTriggerNode(this), confirmed === false
						? 'MAX rejected the webhook subscription request.'
						: 'MAX did not confirm the webhook subscription.');
				}
				// POST confirms the write but does not return the registration timestamp.
				staticData.unconfirmedUrl = webhookUrl;
				let entry;
				try {
					entry = await readAfterRegistration(this, credentials, webhookUrl);
				} catch (error) {
					if (previous) staticData.removalPending = true;
					throw error instanceof NodeOperationError ? error : toMaxNodeApiError(getMaxTriggerNode(this), error);
				}
				const registeredAt = creationTime(entry?.time);
				if (!entry || registeredAt === undefined || !matchesSubscription(entry.update_types, updateTypes)) {
					// Never retire the old address or adopt a conflicting registration after POST.
					if (previous) staticData.removalPending = true;
					throw new NodeOperationError(getMaxTriggerNode(this),
						'MAX did not confirm the webhook address, creation time and events. Check the registration before retrying.');
				}
				delete staticData.unconfirmedUrl;
				if (retirePrevious && typeof previous === 'string') {
					const removal: IDataObject = {};
					try {
						await removeSubscription(this, credentials, previous, staticData.subscriptionTime, {
							moving: true, deactivating: removal,
						});
					} catch (error) {
						// A timeout can arrive after MAX removed the previous subscription.
						staticData.removalPending = true;
						const current = await maxApiRequest(this, credentials, 'GET', '/subscriptions') as IDataObject;
						const retained = checkedSubscription(this, current, webhookUrl, registeredAt);
						if (!retained || !matchesSubscription(retained.update_types, updateTypes))
							throw toMaxNodeApiError(getMaxTriggerNode(this), error);
						const original = checkedSubscription(this, current, previous);
						if (original) {
							await removeSubscription(this, credentials, webhookUrl, registeredAt);
							// Retry only on a later activation, after rollback and a verifiable refusal or failed preflight.
							if (!removal.removalPending && creationTime(original.time) !== undefined &&
								original.time === staticData.subscriptionTime) delete staticData.removalPending;
							throw toMaxNodeApiError(getMaxTriggerNode(this), error);
						}
					}
				}
				delete staticData.removalPending;
				delete staticData.generatedSecretUrl;
				staticData.manualSecret = !!manual;
				if (manual) {
					staticData.secretHash = manualHash;
					delete staticData.generatedSecret;
				} else {
					delete staticData.secretHash;
					staticData.generatedSecret = webhookSecret;
				}
				staticData[TRIGGER_STATIC_SUBSCRIPTION_URL] = webhookUrl;
				staticData.subscriptionTime = registeredAt;
				return true;
			}),
			async delete(this: IHookFunctions): Promise<boolean> {
				const staticData = subscriptionState(this);
				const webhookUrl = staticData[TRIGGER_STATIC_SUBSCRIPTION_URL];
				const pending = staticData.unconfirmedUrl;
				if (typeof pending === 'string') {
					if (this.getMode?.() === 'internal') return true;
					if (staticData.recheckOnActivation) delete staticData.recheckOnActivation;
					const credentials = (await this.getCredentials('maxApi')) as MaxApiCredentialsShape;
					if (await registrationPathsFree(this, credentials, webhookUrl, pending))
						staticData.recheckOnActivation = true;
					else if (webhookUrl) throw occupiedPath(this);
					return true;
				}
				if (typeof webhookUrl !== 'string' || !webhookUrl) return true;
				if (this.getMode?.() === 'internal') {
					// Let n8n 2 remove the failed local route without touching MAX or the saved state.
					if (failedActivation.has(staticData)) return true;
					// A legacy host can reload URL-only data during cleanup after a failed path change.
					if (staticData.subscriptionTime === undefined && staticData.manualSecret === undefined &&
						listenerUrl(this) !== webhookUrl) throw occupiedPath(this);
				}
				const credentials = (await this.getCredentials('maxApi')) as MaxApiCredentialsShape;
				if (staticData.removalPending) {
					if (await readRegistration(this, credentials, webhookUrl)) throw occupiedPath(this);
					delete staticData.removalPending;
				} else {
					try {
						await removeSubscription(this, credentials, webhookUrl, staticData.subscriptionTime, { deactivating: staticData });
					} catch (error) {
						throw error instanceof NodeOperationError ? error : toMaxNodeApiError(getMaxTriggerNode(this), error);
					}
				}
				clearStoredSubscription(staticData);
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		try {
			const manual = normalizeMaxWebhookSecret(triggerField(this, 'webhookSecret'));
			const state = typeof this.getWorkflowStaticData === 'function' ? subscriptionState(this) : undefined;
			const sameListener = !!state?.subscriptionUrl && state.subscriptionUrl === listenerUrl(this);
			const webhookSecret =
				manual ?? (typeof state?.generatedSecret === 'string' && sameListener ? state.generatedSecret : '');
			const body = this.getBodyData?.() as IDataObject;
			const headerData = this.getHeaderData();
			// Only existing 0.1.5 subscriptions may have been created without a secret.
			const legacy = !webhookSecret && !state?.removalPending && sameListener && state?.manualSecret === undefined;
			if ((!webhookSecret && !legacy) || !hasValidMaxWebhookSecret(webhookSecret, headerData)) {
				const response = this.getResponseObject();
				response.status(401);
				response.json({ message: 'Invalid MAX webhook secret.' });
				return { noWebhookResponse: true };
			}

			// Even a valid event may be delayed. It cannot prove current registration ownership.
			const updateTypes = triggerEvents(this);
			const updateType = typeof body.update_type === 'string' ? body.update_type : undefined;
			if (updateTypes.length > 0 && (!updateType || !updateTypes.includes(updateType))) {
				return {
					webhookResponse: {
						accepted: true,
						skipped: true,
					},
				};
			}

			const item: INodeExecutionData = {
				json: normalizeMaxTriggerEvent(body),
			};

			return {
				workflowData: [[item]],
			};
		} catch (error) {
			throw toMaxNodeApiError(getMaxTriggerNode(this), error);
		}
	}
}

export { normalizeMaxTriggerEvent };
