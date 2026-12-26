import type {
	IAuthenticateGeneric,
	ICredentialTestRequest,
	ICredentialType,
	Icon,
	INodeProperties,
} from 'n8n-workflow';

import { DEFAULT_MAX_BASE_URL, LEGACY_MAX_BASE_URL } from '../nodes/Max/transport/maxApiRequest';
import { MAX_API_ROOT_CA } from '../nodes/Max/transport/maxRoot';

// n8n evaluates this expression without Buffer. Compare bytes without requiring valid UTF-8
// and leave the original path untouched, including literal percent signs.
const excludesEncodedToken = `((bytes) =>
	!bytes(encodeURIComponent($credentials.baseUrl).replace(/%25/g, '%'))
		.includes(bytes(encodeURIComponent($credentials.accessToken)))
)(s => s.replace(/%([0-9a-f]{2})/gi, (pair, hex) => String.fromCharCode(parseInt(hex, 16))))`;

export class MaxApi implements ICredentialType {
	name = 'maxApi';

	displayName = 'MAX API';

	icon: Icon = {
		light: 'file:../icons/max.svg',
		dark: 'file:../icons/max.dark.svg',
	};

	documentationUrl = 'https://dev.max.ru/docs-api';

	properties: INodeProperties[] = [
		{
			displayName: 'Access Token',
			name: 'accessToken',
			type: 'string',
			typeOptions: {
				password: true,
			},
			default: '',
			required: true,
			description:
				'Bot token from the MAX bot panel. MAX supports only the Authorization header for token-based access.',
		},
		{
			displayName: 'API Domain',
			name: 'apiDomain',
			type: 'options',
			options: [
				{
					name: 'Automatic',
					value: 'auto',
					description: 'Use API2 first and try Legacy only for an untrusted TLS issuer',
				},
				{
					name: 'API2',
					value: 'api2',
					description: 'Use only platform-api2.max.ru with the built-in root CA',
				},
				{
					name: 'Legacy',
					value: 'legacy',
					description: 'Use only platform-api.max.ru while MAX supports it',
				},
			],
			default: 'auto',
			description: 'Automatic checks the token on API2. Select Legacy to check only the previous endpoint.',
			displayOptions: { hide: { useCustomBaseUrl: [true] } },
		},
		{
			displayName: 'Use Custom Base URL',
			name: 'useCustomBaseUrl',
			type: 'boolean',
			default: false,
			description:
				'Whether to use a trusted HTTPS server instead of the official MAX API. Custom servers use the host trust store.',
		},
		{
			displayName: 'Base URL',
			name: 'baseUrl',
			type: 'string',
			default: DEFAULT_MAX_BASE_URL,
			placeholder: DEFAULT_MAX_BASE_URL,
			displayOptions: {
				show: {
					useCustomBaseUrl: [true],
				},
			},
			description: 'Advanced override for the MAX API base URL',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '={{$credentials.accessToken}}',
			},
		},
	};

	// n8n resolves this request in RoutingNode. A custom server must never inherit MAX's CA.
	test: ICredentialTestRequest & { request: { agentOptions: string; disableFollowRedirect: boolean } } = {
		request: {
			baseURL: String.raw`={{ $credentials.useCustomBaseUrl ? (/^https:\/\/[^@\s\\/?#]+(?:\/[^?#\s\\]*)?$/i.test($credentials.baseUrl) && (!$credentials.accessToken || (!$credentials.baseUrl.includes($credentials.accessToken) && ${excludesEncodedToken})) ? $credentials.baseUrl.replace(/\/+$/, '') : '') : ($credentials.apiDomain === 'legacy' ? "${LEGACY_MAX_BASE_URL}" : "${DEFAULT_MAX_BASE_URL}") }}`,
			url: '/me',
			method: 'GET',
			disableFollowRedirect: true,
			agentOptions: `={{ ($credentials.useCustomBaseUrl ? ($credentials.baseUrl || '').replace(/\\/+$/, '') === "${DEFAULT_MAX_BASE_URL}" : $credentials.apiDomain !== 'legacy') ? { ca: ${JSON.stringify(MAX_API_ROOT_CA)} } : {} }}`,
		},
	};
}
