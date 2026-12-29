import type { IExecuteFunctions, INodeExecutionData, INodeType, INodeTypeDescription } from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import { executeAdditionalResource } from './actions/resources';
import { botOperations, botFields } from './descriptions/BotDescription';
import { chatOperations, chatFields } from './descriptions/ChatDescription';
import { videoOperations, videoFields } from './descriptions/VideoDescription';
import { executeMessageResource } from './actions/message';
import { getMaxNode } from './maxNodeContext';
import { executeRawApiResource } from './actions/rawApi';
import { executeUploadResource } from './actions/upload';
import { migrationNotice } from './descriptions/shared';
import { messageDescription } from './descriptions/MessageDescription';
import { rawApiDescription } from './descriptions/RawApiDescription';
import { uploadDescription } from './descriptions/UploadDescription';
import type { MaxApiCredentialsShape } from './transport/maxApiRequest';

export class Max implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'MAX Bridge',
		name: 'max',
		documentationUrl: 'https://github.com/maxshafransky-a11y/n8n-nodes-maxbridge#readme',
		icon: {
			light: 'file:../../icons/max.svg',
			dark: 'file:../../icons/max.dark.svg',
		},
		group: ['transform'],
		version: [1, 2],
		defaultVersion: 2,
		usableAsTool: {
			replacements: {
				description: 'Use the MAX Bot API from an AI Agent tool connection',
				subtitle: '={{ "AI tool" }}',
			},
		},
		subtitle: '={{ $parameter["operation"] + ": " + $parameter["resource"] }}',
		description: 'Interact with the MAX Bot API',
		defaults: {
			name: 'MAX Bridge',
		},
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'maxApi',
				required: true,
			},
		],
		properties: [
			migrationNotice,
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Bot', value: 'bot' },
					{ name: 'Chat', value: 'chat' },
					{
						name: 'Message',
						value: 'message',
					},
					{
						name: 'Raw API',
						value: 'rawApi',
					},
					{
						name: 'Upload',
						value: 'upload',
					},
					{ name: 'Video', value: 'video' },
				],
				default: 'message',
			},
			botOperations,
			...botFields,
			chatOperations,
			...chatFields,
			videoOperations,
			...videoFields,
			...messageDescription,
			...uploadDescription,
			...rawApiDescription,
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const credentials = (await this.getCredentials('maxApi')) as MaxApiCredentialsShape;
		const resource = this.getNodeParameter('resource', 0) as string;

		switch (resource) {
			case 'bot':
			case 'chat':
			case 'video':
				return [await executeAdditionalResource(this, credentials, resource)];
			case 'message':
				if (this.getNodeParameter('operation', 0) === 'getAll')
					return [await executeAdditionalResource(this, credentials, resource)];
				return [await executeMessageResource(this, credentials)];
			case 'upload':
				return [await executeUploadResource(this, credentials)];
			case 'rawApi':
				return [await executeRawApiResource(this, credentials)];
			default:
				throw new NodeOperationError(getMaxNode(this), `Unsupported resource: ${resource}`);
		}
	}
}
