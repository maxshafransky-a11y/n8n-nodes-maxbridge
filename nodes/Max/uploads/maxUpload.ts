import { extractMaxStatusCode, hasMaxErrorCode, toMaxNodeApiError } from '../errors/maxApiError';
import { getMaxNode } from '../maxNodeContext';
import { decodeMaxUrlForTokenCheck } from '../transport/maxApiRequest';
import type { IDataObject, IHttpRequestOptions, INode } from 'n8n-workflow';

export type MaxUploadType = 'image' | 'video' | 'audio' | 'file';

// MIME detection and file name limits adapted from Wildbots (MIT).
/** At least 5 minutes, plus 1 second per megabyte for large files. */
export function uploadTimeoutMs(size: number): number {
	return Math.max(300_000, Math.ceil(size / 1000));
}

/** Formats MAX accepts as images and videos (dev.max.ru, POST /uploads); anything else is sent as a file. */
const IMAGE_MIME = new Set([
	'image/jpeg',
	'image/jpg',
	'image/pjpeg',
	'image/png',
	'image/gif',
	'image/tiff',
	'image/bmp',
	'image/x-ms-bmp',
	'image/heic',
	'image/heif',
]);
const VIDEO_MIME = new Set(['video/mp4', 'video/quicktime', 'video/x-matroska', 'video/webm']);

export function uploadTypeFromMime(mimeType: string | undefined): MaxUploadType {
	const mime = (mimeType ?? '').split(';')[0].trim().toLowerCase();
	if (IMAGE_MIME.has(mime)) return 'image';
	if (VIDEO_MIME.has(mime)) return 'video';
	if (mime.startsWith('audio/')) return 'audio';
	return 'file';
}

const MAX_FILE_NAME_LENGTH = 200;
function shortenFileName(name: string): string {
	if (name.length <= MAX_FILE_NAME_LENGTH) return name;
	const dot = name.lastIndexOf('.');
	const ext = dot > 0 && name.length - dot <= 16 ? name.slice(dot) : '';
	return name.slice(0, MAX_FILE_NAME_LENGTH - ext.length) + ext;
}

export interface MaxUploadPayload {
	type: MaxUploadType;
	binaryProperty: string;
}

export interface MaxBinaryUploadInput {
	data: Buffer;
	fileName?: string;
	mimeType?: string;
}

export interface MaxUploadLinkResponse extends IDataObject {
	url: string;
	token?: string;
}

export interface MaxUploadResult extends IDataObject {
	token?: string;
	retval?: string;
}

export interface MaxMessageAttachment {
	type: MaxUploadType;
	payload: IDataObject;
}

export interface MaxUploadRequestContext {
	getNode?: () => INode;
	helpers: {
		httpRequest: (requestOptions: IHttpRequestOptions) => Promise<unknown>;
	};
}

export interface MaxUploadRequestCredentials {
	accessToken?: string;
}

export const DEFAULT_ATTACHMENT_RETRY_COUNT = 5;
export const DEFAULT_ATTACHMENT_RETRY_BASE_DELAY_MS = 250;

export const buildMaxUploadRequestQuery = (type: MaxUploadType): IDataObject => ({ type });

export const buildMaxUploadRetryDelays = (
	retryCount = DEFAULT_ATTACHMENT_RETRY_COUNT,
	baseDelayMs = DEFAULT_ATTACHMENT_RETRY_BASE_DELAY_MS,
): number[] => {
	const safeRetryCount = Math.max(0, Math.floor(retryCount));
	const safeBaseDelayMs = Math.max(1, Math.floor(baseDelayMs));
	const delays: number[] = [];

	for (let index = 0; index < safeRetryCount; index++) {
		delays.push(safeBaseDelayMs * 2 ** index);
	}

	return delays;
};

export const createMaxUploadPayload = (payload: MaxUploadPayload): MaxUploadPayload => ({
	type: payload.type,
	binaryProperty: payload.binaryProperty,
});

export const buildMaxUploadFormData = (input: MaxBinaryUploadInput): FormData => {
	const formData = new FormData();
	const blob = new Blob([input.data], {
		type: input.mimeType ?? 'application/octet-stream',
	});

	formData.append('data', blob, shortenFileName(input.fileName ?? 'file'));
	return formData;
};

export const buildMaxUploadBinaryRequestOptions = (
	credentials: MaxUploadRequestCredentials,
	uploadUrl: string,
	formData: FormData,
): IHttpRequestOptions => {
	// The one-use multipart URL authorizes the upload. Never forward the bot token to it.
	const url = new URL(uploadUrl);
	if (
		url.protocol !== 'https:' ||
		url.username ||
		url.password ||
		[...url.searchParams.keys()].some((key) => /^(access_token|authorization)$/i.test(key)) ||
		(credentials.accessToken &&
			(uploadUrl.includes(credentials.accessToken) ||
				decodeMaxUrlForTokenCheck(url.href).includes(credentials.accessToken) ||
				[...url.searchParams].some(([key, value]) =>
					key.includes(credentials.accessToken!) || value.includes(credentials.accessToken!),
				)))
	) {
		throw new Error('Use the HTTPS upload URL returned by MAX without a bot token.');
	}

	const data = formData.get('data');
	return {
		timeout: uploadTimeoutMs(data instanceof Blob ? data.size : 0),
		url: uploadUrl,
		method: 'POST',
		body: formData,
		json: false,
		disableFollowRedirect: true,
	};
};

export const maxUploadBinaryRequest = async (
	context: MaxUploadRequestContext,
	credentials: MaxUploadRequestCredentials,
	uploadUrl: string,
	formData: FormData,
): Promise<unknown> => {
	try {
		const result = await context.helpers.httpRequest(
			buildMaxUploadBinaryRequestOptions(credentials, uploadUrl, formData),
		);
		if (result === undefined || result === null || result === '') return {};
		const body = Buffer.isBuffer(result) ? result.toString('utf8') : result;
		const parsed: unknown = typeof body === 'string'
			? (body.trimStart().startsWith('<') && /<retval>\s*1\s*<\/retval>/i.test(body)
				? { retval: '1' }
				: JSON.parse(body))
			: body;
		if (parsed && typeof parsed === 'object' && 'success' in parsed && (parsed.success === false || parsed.success === 'false')) {
			throw new Error('MAX rejected the upload.');
		}
		return parsed;
	} catch (error) {
		// Never forward the signed upload URL or the response payload.
		const code = ['ETIMEDOUT', 'ESOCKETTIMEDOUT', 'ECONNRESET', 'ECONNABORTED']
			.find((value) => hasMaxErrorCode(error, value));
		throw toMaxNodeApiError(getMaxNode(context), {
			message: 'MAX upload failed.', statusCode: extractMaxStatusCode(error), code,
		});
	}
};

export const extractMaxUploadAttachmentToken = (
	type: MaxUploadType,
	uploadLinkResponse?: Partial<MaxUploadLinkResponse>,
	uploadResult?: Partial<MaxUploadResult>,
): string | undefined => {
	if (type === 'video' || type === 'audio') {
		return uploadLinkResponse?.token ?? uploadResult?.token;
	}

	return uploadResult?.token ?? uploadLinkResponse?.token;
};

export const buildMaxMessageAttachment = (
	type: MaxUploadType,
	uploadLinkResponse?: Partial<MaxUploadLinkResponse>,
	uploadResult?: Partial<MaxUploadResult>,
): MaxMessageAttachment => {
	if (type === 'image' && uploadResult?.photos) return { type, payload: { photos: uploadResult.photos } };
	const attachmentToken = extractMaxUploadAttachmentToken(type, uploadLinkResponse, uploadResult);

	if (attachmentToken) {
		return {
			type,
			payload: {
				token: attachmentToken,
			},
		};
	}

	if (type === 'image' && uploadResult && Object.keys(uploadResult).length > 0) {
		return {
			type,
			payload: { ...uploadResult },
		};
	}

	throw new Error('MAX upload response does not contain attachment payload data.');
};
