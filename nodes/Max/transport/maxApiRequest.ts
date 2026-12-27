import type { IDataObject, IHttpRequestMethods, IHttpRequestOptions, INode } from 'n8n-workflow';
import { sleep } from 'n8n-workflow';
import { extractMaxStatusCode, hasMaxErrorCode, toMaxNodeApiError } from '../errors/maxApiError';
import { getMaxNode } from '../maxNodeContext';
import { MAX_API_ROOT_CA } from './maxRoot';

export interface MaxApiCredentialsShape {
	apiDomain?: 'auto' | 'api2' | 'legacy';
	accessToken?: string;
	useCustomBaseUrl?: boolean;
	baseUrl?: string;
}

export interface MaxApiRequestOptions {
	query?: IDataObject;
	body?: IHttpRequestOptions['body'];
	headers?: IDataObject;
	arrayFormat?: IHttpRequestOptions['arrayFormat'];
	ignoreHttpStatusErrors?: IHttpRequestOptions['ignoreHttpStatusErrors'];
	returnSubscriptionRefusal?: boolean;
	retryOnRateLimit?: boolean;
	json?: boolean;
	returnFullResponse?: boolean;
	timeout?: number;
}

export interface MaxPaginationOptions extends MaxApiRequestOptions {
	responseItemsKey: string;
	responseMarkerKey?: string;
	requestMarkerKey?: string;
	requestLimitKey?: string;
	limit?: number;
	maxPages?: number;
	initialMarker?: string;
}

export interface MaxRequestHelperContext {
	getNode?: () => INode;
	helpers: {
		httpRequestWithAuthentication: (
			credentialType: string,
			requestOptions: IHttpRequestOptions,
		) => Promise<unknown>;
	};
}

export const MAX_API_CREDENTIAL_NAME = 'maxApi';
export const DEFAULT_MAX_BASE_URL = 'https://platform-api2.max.ru';
export const LEGACY_MAX_BASE_URL = 'https://platform-api.max.ru';
export const DEFAULT_MAX_PAGINATION_LIMIT = 100;
export const DEFAULT_MAX_PAGINATION_MAX_PAGES = 100;

const asRecord = (value: unknown): Record<string, unknown> | undefined => {
	if (!value || typeof value !== 'object' || Array.isArray(value)) {
		return undefined;
	}

	return value as Record<string, unknown>;
};

export const omitUndefinedProperties = (value?: IDataObject): IDataObject | undefined => {
	if (!value) {
		return undefined;
	}

	const filteredEntries = Object.entries(value).filter(([, entryValue]) => entryValue !== undefined);

	if (filteredEntries.length === 0) {
		return undefined;
	}

	return Object.fromEntries(filteredEntries) as IDataObject;
};

export const normalizeMaxApiPath = (path: string): string => {
	const trimmedPath = path.trim();

	if (trimmedPath.length === 0) {
		return '/';
	}

	const url = new URL(trimmedPath, DEFAULT_MAX_BASE_URL);
	// 0.1.5 allowed full MAX URLs. Never reinterpret a different host as the configured server.
	if (/^[a-z][\w+.-]*:/i.test(trimmedPath) &&
		(![DEFAULT_MAX_BASE_URL, LEGACY_MAX_BASE_URL].includes(url.origin) || url.username || url.password)) {
		throw new Error('Use a relative MAX API path.');
	}
	if (/^[\\/]{2}/.test(trimmedPath) || /^\/\//.test(url.pathname) || !/^https?:$/.test(url.protocol)) {
		throw new Error('Use a relative MAX API path.');
	}
	checkQueryKeys(url.searchParams.keys());
	return url.pathname + url.search;
};

const checkQueryKeys = (keys: Iterable<string>): void => {
	for (const key of keys) {
		if (/^(access_token|authorization)$/i.test(key)) {
			throw new Error('Set the MAX access token in credentials only.');
		}
	}
};

export const getMaxBaseUrl = (credentials: MaxApiCredentialsShape): string => {
	if (credentials.useCustomBaseUrl) {
		if (!credentials.baseUrl) throw new Error('Enter the HTTPS base URL or disable Use Custom Base URL.');
		const url = new URL(credentials.baseUrl);
		if (credentials.accessToken && url.hostname.includes(credentials.accessToken.toLowerCase()))
			throw new Error('Set the MAX access token in credentials only.');
		if (url.protocol !== 'https:' || url.username || url.password || /[?#\s\\]/.test(credentials.baseUrl))
			throw new Error('Use a trusted HTTPS base URL without credentials, a query or a fragment.');
		return credentials.baseUrl.replace(/\/+$/, '');
	}

	return credentials.apiDomain === 'legacy' ? LEGACY_MAX_BASE_URL : DEFAULT_MAX_BASE_URL;
};

// Decode only for token checks. Invalid UTF-8 in one segment must not hide a token in another.
export const decodeMaxUrlForTokenCheck = (value: string): string =>
	value.replace(/(?:%[0-9a-f]{2})+/gi, (encoded) =>
		Buffer.from(encoded.replace(/%/g, ''), 'hex').toString('utf8'),
	);

export const buildMaxApiRequestOptions = (
	credentials: MaxApiCredentialsShape,
	method: IHttpRequestMethods,
	path: string,
	options: MaxApiRequestOptions = {},
): IHttpRequestOptions => {
	checkQueryKeys(Object.keys(options.query ?? {}));
	const url = normalizeMaxApiPath(path);
	const baseURL = getMaxBaseUrl(credentials);
	const token = credentials.accessToken;
	const requestUrl = new URL(url, DEFAULT_MAX_BASE_URL);
	const pathname = new URL(baseURL).pathname.replace(/\/$/, '') + requestUrl.pathname;
	const decodedPathname = decodeMaxUrlForTokenCheck(pathname);
	if (
		token &&
		(pathname.includes(token) ||
			decodedPathname.includes(token) ||
			[...requestUrl.searchParams.entries()].some(
				([key, value]) => key.includes(token) || value.includes(token),
			) ||
			JSON.stringify(options.query ?? {}).includes(JSON.stringify(token).slice(1, -1)))
	)
		throw new Error('Set the MAX access token in credentials only.');
	return {
		baseURL,
		...(baseURL === DEFAULT_MAX_BASE_URL ? { agentOptions: { ca: MAX_API_ROOT_CA } } : {}),
		url,
		method,
		qs: omitUndefinedProperties(options.query),
		body: options.body,
		headers: omitUndefinedProperties(options.headers),
		arrayFormat: options.arrayFormat,
		ignoreHttpStatusErrors: options.ignoreHttpStatusErrors,
		json: options.json ?? true,
		returnFullResponse: options.returnFullResponse,
		timeout: options.timeout,
		disableFollowRedirect: true,
	};
};

// Only retry on a different host when the TLS handshake failed before sending HTTP data.
function missingIssuer(error: unknown): boolean {
	const e = asRecord(error);
	if (!e) return false;
	for (const source of [e, asRecord(e.errorResponse), asRecord(e.cause)]) {
		if (source && (source.response || source.statusCode ||
			[source.status, source.httpCode].some(value => /^[1-5]\d{2}$/.test(String(value))))) return false;
	}
	const cause = asRecord(e.errorResponse) ?? asRecord(e.cause);
	return [
		'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
		'UNABLE_TO_GET_ISSUER_CERT',
		'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
	].includes(String(cause?.code ?? e.code ?? e.httpCode));
}

export const isScheduledPost = (method: string, normalizedPath: string): boolean => {
	if (method !== 'POST') return false;
	// Recognize alternate spellings before deciding whether a write is safe to retry.
	const pathname = normalizedPath.split('?')[0].replace(/%([\da-f]{2})/gi, (_, hex) =>
		String.fromCharCode(parseInt(hex, 16)));
	return /^\/+scheduled-messages\/*$/.test(pathname);
};

export const maxApiRequest = async (
	context: MaxRequestHelperContext,
	credentials: MaxApiCredentialsShape,
	method: IHttpRequestMethods,
	path: string,
	options: MaxApiRequestOptions = {},
): Promise<unknown> => {
	const automatic = !credentials.useCustomBaseUrl && (credentials.apiDomain ?? 'auto') === 'auto';
	let target = credentials;
	let retries = 0;
	for (;;) {
		const requestOptions = buildMaxApiRequestOptions(target, method, path, options);
		const unsubscribe = method === 'DELETE' && /^\/subscriptions\/?$/.test(requestOptions.url.split('?')[0]);
		try {
			const response = await context.helpers.httpRequestWithAuthentication.call(
				context,
				MAX_API_CREDENTIAL_NAME,
				requestOptions,
			);
			const result = asRecord(options.returnFullResponse ? asRecord(response)?.body : response);
			if (!options.ignoreHttpStatusErrors && (result?.success === false || result?.success === 'false')) {
				if (result.message === 'errors.send-message.channel-notify')
					throw toMaxNodeApiError(getMaxNode(context), { message: result.message });
				if (options.returnSubscriptionRefusal && method === 'POST' && path === '/subscriptions')
					return { success: false };
				if (unsubscribe && result.code === 'not.found') {
					const status = extractMaxStatusCode(response);
					if (status === undefined || status === 404 || (status >= 200 && status < 300)) {
						return options.returnFullResponse ? { ...asRecord(response), success: true } : { success: true };
					}
					throw toMaxNodeApiError(getMaxNode(context), {
						statusCode: status, message: 'MAX rejected the webhook subscription request.',
					});
				}
				throw toMaxNodeApiError(getMaxNode(context), {
					code: result.code,
					message:
						unsubscribe || path === '/subscriptions'
							? 'MAX rejected the webhook subscription request.'
							: 'MAX rejected the request.',
				});
			}
			return response;
		} catch (error) {
			const status = extractMaxStatusCode(error);
			if (options.returnSubscriptionRefusal && method === 'POST' && path === '/subscriptions' &&
				(status === 400 || status === 401 || status === 403 ||
					(status === 429 && !['ETIMEDOUT', 'ESOCKETTIMEDOUT', 'ECONNRESET', 'ECONNABORTED']
						.some(code => hasMaxErrorCode(error, code))) ||
					(status === undefined && hasMaxErrorCode(error, 'ENOTFOUND')))) return { success: false };
			if (unsubscribe && hasMaxErrorCode(error, 'not.found')) {
				if (status === undefined || status === 404) {
					if (!options.returnFullResponse) return { success: true };
					const source = asRecord(error);
					const wrapped = asRecord(source?.errorResponse);
					const reply = asRecord(source?.response) ?? asRecord(wrapped?.response) ??
						asRecord(asRecord(source?.cause)?.response) ?? wrapped;
					return {
						success: true,
						statusCode: status,
						headers: reply?.headers,
						body: reply?.data ?? reply?.body ?? { code: 'not.found' },
					};
				}
			}
			// A second attempt can create another scheduled post even with the same key.
			if (status === 429 && options.retryOnRateLimit !== false && !isScheduledPost(method, requestOptions.url)
				&& retries < 3 && !options.ignoreHttpStatusErrors) {
				await sleep(1000 * 2 ** retries++);
				continue;
			}
			if (automatic && target === credentials && status === undefined && missingIssuer(error)) {
				target = { ...credentials, apiDomain: 'legacy' };
				continue;
			}
			throw toMaxNodeApiError(getMaxNode(context), error);
		}
	}
};

export const extractMaxPaginationItems = (response: unknown, responseItemsKey: string): IDataObject[] => {
	const responseRecord = asRecord(response);
	const rawItems = responseRecord?.[responseItemsKey];

	if (!Array.isArray(rawItems)) {
		return [];
	}

	return rawItems.filter((item): item is IDataObject => {
		return !!item && typeof item === 'object' && !Array.isArray(item);
	});
};

export const extractMaxPaginationMarker = (
	response: unknown,
	responseMarkerKey = 'marker',
): string | undefined => {
	const responseRecord = asRecord(response);
	const marker = responseRecord?.[responseMarkerKey];

	return typeof marker === 'string' && marker.length > 0 ? marker : undefined;
};

export const maxPaginatedRequest = async (
	context: MaxRequestHelperContext,
	credentials: MaxApiCredentialsShape,
	method: IHttpRequestMethods,
	path: string,
	options: MaxPaginationOptions,
): Promise<IDataObject[]> => {
	const responseMarkerKey = options.responseMarkerKey ?? 'marker';
	const requestMarkerKey = options.requestMarkerKey ?? 'marker';
	const requestLimitKey = options.requestLimitKey ?? 'limit';
	const limit = options.limit ?? DEFAULT_MAX_PAGINATION_LIMIT;
	const maxPages = options.maxPages ?? DEFAULT_MAX_PAGINATION_MAX_PAGES;

	let marker = options.initialMarker;
	const collectedItems: IDataObject[] = [];

	for (let pageIndex = 0; pageIndex < maxPages; pageIndex++) {
		const query: IDataObject = {
			...(options.query ?? {}),
			[requestLimitKey]: limit,
		};

		if (marker) {
			query[requestMarkerKey] = marker;
		}

		const response = await maxApiRequest(context, credentials, method, path, {
			...options,
			query,
		});
		const pageItems = extractMaxPaginationItems(response, options.responseItemsKey);
		collectedItems.push(...pageItems);

		const nextMarker = extractMaxPaginationMarker(response, responseMarkerKey);
		if (!nextMarker || pageItems.length === 0) {
			break;
		}

		marker = nextMarker;
	}

	return collectedItems;
};
