import { NodeApiError } from 'n8n-workflow';
import type { IDataObject, JsonObject, INode } from 'n8n-workflow';

interface MaxErrorRecord extends Record<string, unknown> {
	message?: unknown;
	code?: unknown;
	status?: unknown;
	statusCode?: unknown;
	response?: unknown;
	data?: unknown;
	body?: unknown;
}

const asRecord = (value: unknown): MaxErrorRecord | undefined => {
	if (!value || typeof value !== 'object' || Array.isArray(value)) {
		return undefined;
	}

	return value as MaxErrorRecord;
};

const getNestedErrorRecords = (error: unknown): MaxErrorRecord[] => {
	const root = asRecord(error);
	if (!root) {
		return [];
	}

	const nested = [
		root,
		asRecord(root.response),
		asRecord(root.data),
		asRecord(root.body),
		asRecord(asRecord(root.response)?.data),
		asRecord(asRecord(root.response)?.body),
	].filter((entry): entry is MaxErrorRecord => entry !== undefined);

	return nested;
};

const extractStringProperty = (records: MaxErrorRecord[], propertyName: string): string | undefined => {
	for (const record of records) {
		const value = record[propertyName];
		if (typeof value === 'string' && value.length > 0) {
			return value;
		}
	}

	return undefined;
};

export interface MaxApiErrorDetails {
	message: string;
	code?: string;
	httpCode?: string;
	statusCode?: number;
}

export const extractMaxErrorCode = (error: unknown): string | undefined => {
	return (
		extractStringProperty(getNestedErrorRecords(error), 'code') ??
		extractStringProperty(getNestedErrorRecords(asRecord(error)?.cause), 'code') ??
		extractStringProperty(getNestedErrorRecords(asRecord(error)?.errorResponse), 'code')
	);
};

const fieldHint = (records: MaxErrorRecord[]): string | undefined => {
	for (const record of records) {
		if (typeof record.message === 'string' &&
			/^(?:bad|invalid|missing) (?:chat_id|user_id|message_id|callback_id|scheduled_at|text|attachments)$/i.test(record.message))
			return record.message;
	}
	return undefined;
};

export const extractMaxErrorMessage = (error: unknown): string => {
	if (error instanceof Error && error.message) {
		// Only echo field names from a fixed vocabulary. A server may include private input in its text.
		if (/^Request failed with status code \d{3}$/i.test(error.message)) {
			const detail = fieldHint(getNestedErrorRecords(error).slice(1));
			if (detail) return `${error.message}: ${detail}`;
		}
		return error.message;
	}

	if (typeof error === 'string' && error.length > 0) {
		return error;
	}

	const nestedRecords = getNestedErrorRecords(error);
	const nestedMessage =
		extractStringProperty(nestedRecords, 'message') ??
		extractStringProperty(nestedRecords, 'error') ??
		extractStringProperty(nestedRecords, 'description');

	if (nestedMessage) {
		return nestedMessage;
	}

	return 'Unknown MAX API error';
};

export const extractMaxStatusCode = (error: unknown): number | undefined => {
	const root = asRecord(error);
	const sources = [root, asRecord(root?.errorResponse), asRecord(root?.cause)];
	// An HTTP envelope takes precedence over similarly named fields in a MAX payload.
	const records = [
		...sources.flatMap((source) => [source, asRecord(source?.response)]),
		...sources.flatMap((source) => getNestedErrorRecords(source).slice(1)),
	];
	for (const record of records) {
		if (!record) continue;
		for (const value of [record.httpCode, record.statusCode, record.status]) {
			if ((typeof value === 'number' || typeof value === 'string') && /^[1-5]\d{2}$/.test(String(value)))
				return Number(value);
		}
	}
	return undefined;
};

export const getMaxApiErrorDetails = (error: unknown): MaxApiErrorDetails => {
	const code = extractMaxErrorCode(error);
	const statusCode = extractMaxStatusCode(error);

	return {
		message: extractMaxErrorMessage(error),
		code,
		statusCode,
		httpCode: typeof statusCode === 'number' ? `${statusCode}` : undefined,
	};
};

export const hasMaxErrorCode = (error: unknown, code: string): boolean => {
	const records = getNestedErrorRecords(error);
	return [
		...records,
		...getNestedErrorRecords(asRecord(error)?.cause),
		...getNestedErrorRecords(asRecord(error)?.errorResponse),
		...getNestedErrorRecords(asRecord(error)?.context),
	].some((record) => record.code === code);
};

export const isMaxAttachmentNotReadyError = (error: unknown): boolean =>
	hasMaxErrorCode(error, 'attachment.not.ready');

export const toMaxApiErrorResponse = (error: unknown): JsonObject => {
	const details = getMaxApiErrorDetails(error);
	const payload: IDataObject = {
		message: details.message,
	};

	if (details.code) {
		payload.code = details.code;
	}
	if (isMaxAttachmentNotReadyError(error)) payload.code = 'attachment.not.ready';

	if (details.statusCode) {
		payload.statusCode = details.statusCode;
	}

	return payload as JsonObject;
};

// The same failure can cross the transport, attachment retry and action boundaries.
const localErrors = new WeakSet<NodeApiError>();

export const toMaxNodeApiError = (node: INode, error: unknown, itemIndex?: number): NodeApiError => {
	if (error instanceof NodeApiError && localErrors.has(error)) {
		if (itemIndex !== undefined) error.context.itemIndex = itemIndex;
		return error;
	}
	const root = asRecord(error);
	const records = [error, root?.cause, root?.errorResponse].flatMap(getNestedErrorRecords);
	const status = records.flatMap(r => [r.httpCode, r.statusCode, r.status])
		.find(value => /^[1-5]\d{2}$/.test(String(value)));
	const channelNotify = records.some((record) =>
		[record.message, record.description, record.body, record.data, record.error].some(
			(value) => typeof value === 'string' && value.includes('errors.send-message.channel-notify'),
		),
	);
	let safe: NodeApiError;
	if (channelNotify) {
		const message = 'MAX channels require notifications. Enable Notify or omit notify in the request.';
		safe = new NodeApiError(node, { message }, { message, httpCode: '400' });
	} else if (error instanceof NodeApiError || status !== undefined || root?.response || root?.errorResponse) {
		// n8n may retain an echoed request in description, context.data or cause.
		const code = ['attachment.not.ready', 'not.found', 'ETIMEDOUT', 'ESOCKETTIMEDOUT', 'ECONNRESET', 'ECONNABORTED']
			.find((value) => hasMaxErrorCode(error, value));
		const httpCode = status === undefined ? undefined : String(status);
		const hint = fieldHint(records);
		const summary = httpCode === '403' ? 'Forbidden' :
			httpCode ? `MAX request failed (HTTP ${httpCode}).` : 'MAX request failed.';
		const message = hint ? `${summary} ${hint}.` : summary;
		const description = httpCode === '401' ? 'Check your connection credentials.' :
			httpCode === '403' ? 'Check your connection and bot permissions.' : undefined;
		safe = new NodeApiError(node, code ? { message, code } : { message }, { message, description, httpCode });
	} else {
		const details = getMaxApiErrorDetails(error);
		safe = new NodeApiError(node, toMaxApiErrorResponse(error), {
			message: details.message,
			httpCode: details.httpCode,
		});
	}
	if (itemIndex !== undefined) safe.context.itemIndex = itemIndex;
	localErrors.add(safe);
	return safe;
};
