import type { IDataObject, IExecuteFunctions, INodeExecutionData } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

import { extractMaxErrorMessage, toMaxNodeApiError } from '../errors/maxApiError';
import { getMaxNode } from '../maxNodeContext';
import type { MaxApiCredentialsShape } from '../transport/maxApiRequest';
import { maxApiRequest } from '../transport/maxApiRequest';
import {
	type MaxUploadType,
	buildMaxMessageAttachment,
	buildMaxUploadFormData,
	buildMaxUploadRequestQuery,
	maxUploadBinaryRequest,
} from '../uploads/maxUpload';
import { normalizeMaxNodeResponse } from './messageHelpers';

const asDataObject = (value: unknown, errorMessage: string): IDataObject => {
	if (!value || typeof value !== 'object' || Array.isArray(value)) {
		throw new Error(errorMessage);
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

export const uploadAttachment = async (
	context: IExecuteFunctions,
	credentials: MaxApiCredentialsShape,
	itemIndex: number,
	attachmentType: MaxUploadType,
	binaryProperty: string,
	fileName?: string,
): Promise<IDataObject> => {
	const binaryData = context.helpers.assertBinaryData(itemIndex, binaryProperty);
	const buffer = await context.helpers.getBinaryDataBuffer(itemIndex, binaryProperty);
	const uploadLinkResponse = asDataObject(
		await maxApiRequest(context, credentials, 'POST', '/uploads', {
			query: buildMaxUploadRequestQuery(attachmentType),
		}),
		'MAX upload link response must be an object.',
	);
	if (typeof uploadLinkResponse.url !== 'string' || uploadLinkResponse.url.length === 0) {
		throw new Error('MAX upload link response does not contain a valid upload URL.');
	}

	const uploadResult = asDataObject(
		await maxUploadBinaryRequest(
			context,
			credentials,
			uploadLinkResponse.url,
			buildMaxUploadFormData({
				data: buffer,
				fileName: fileName?.trim() || binaryData.fileName || binaryProperty,
				mimeType: binaryData.mimeType,
			}),
		),
		'MAX upload result must be an object.',
	);

	return {
		attachment: buildMaxMessageAttachment(attachmentType, uploadLinkResponse, uploadResult),
		uploadLink: uploadLinkResponse,
		uploadResult,
	};
};

export const executeUploadResource = async (
	context: IExecuteFunctions,
	credentials: MaxApiCredentialsShape,
): Promise<INodeExecutionData[]> => {
	const items = context.getInputData();
	const results: INodeExecutionData[] = [];

	for (let itemIndex = 0; itemIndex < items.length; itemIndex++) {
		try {
			const operation = context.getNodeParameter('operation', itemIndex) as string;
			let response: unknown;

			switch (operation) {
				case 'getUploadUrl': {
					const attachmentType = context.getNodeParameter('attachmentType', itemIndex) as MaxUploadType;
					response = await maxApiRequest(context, credentials, 'POST', '/uploads', {
						query: buildMaxUploadRequestQuery(attachmentType),
					});
					break;
				}
				case 'uploadBinary': {
					const binaryProperty = context.getNodeParameter('binaryProperty', itemIndex) as string;
					const uploadUrl = context.getNodeParameter('uploadUrl', itemIndex) as string;
					if (typeof uploadUrl !== 'string' || !uploadUrl.trim())
						throw new NodeOperationError(getMaxNode(context), 'Upload URL is required.', { itemIndex });
					const binaryData = context.helpers.assertBinaryData(itemIndex, binaryProperty);
					const buffer = await context.helpers.getBinaryDataBuffer(itemIndex, binaryProperty);
					response = await maxUploadBinaryRequest(
						context,
						credentials,
						uploadUrl,
						buildMaxUploadFormData({
							data: buffer,
							fileName: binaryData.fileName ?? binaryProperty,
							mimeType: binaryData.mimeType,
						}),
					);
					break;
				}
				case 'uploadAndReturnAttachment': {
					const attachmentType = context.getNodeParameter('attachmentType', itemIndex) as MaxUploadType;
					const binaryProperty = context.getNodeParameter('binaryProperty', itemIndex) as string;
					response = await uploadAttachment(context, credentials, itemIndex, attachmentType, binaryProperty);
					break;
				}
				default:
					throw new Error(`Unsupported upload operation: ${operation}`);
			}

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

			if (error instanceof NodeOperationError) error.context.itemIndex = itemIndex;
			throw error instanceof NodeOperationError ? error : toMaxNodeApiError(getMaxNode(context), error, itemIndex);
		}
	}

	return results;
};
