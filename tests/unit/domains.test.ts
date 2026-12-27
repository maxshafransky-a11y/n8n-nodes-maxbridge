const assert = require('node:assert/strict');
const { X509Certificate } = require('node:crypto');
const {
	maxApiRequest,
	buildMaxApiRequestOptions,
} = require('../../dist/nodes/Max/transport/maxApiRequest.js');
const { NodeApiError } = require('n8n-workflow');
const { isMaxAttachmentNotReadyError } = require('../../dist/nodes/Max/errors/maxApiError.js');

async function main() {
	const customCalls: string[] = [];
	const customContext = { helpers: { async httpRequestWithAuthentication(_name: string, options: any) {
		customCalls.push(options.baseURL);
		return { ok: true };
	} } };
	for (const baseUrl of ['https://proxy.test?', 'https://proxy.test/#', 'https://proxy.test/path?', 'https://proxy.test/path#']) {
		await assert.rejects(maxApiRequest(customContext, { useCustomBaseUrl: true, baseUrl }, 'GET', '/me'));
		assert.deepEqual(customCalls, []);
	}
	for (const baseUrl of ['https://proxy.test/path', 'https://proxy.test/a%3Fb%23c']) {
		await maxApiRequest(customContext, { useCustomBaseUrl: true, baseUrl }, 'GET', '/me');
	}
	assert.deepEqual(customCalls, ['https://proxy.test/path', 'https://proxy.test/a%3Fb%23c']);
	const primary = 'https://platform-api2.max.ru';
	const accessToken = 'DummyBridgeValue';
	const imported = Object.freeze({ accessToken, useCustomBaseUrl: true });
	for (const host of [accessToken, 'prefix-dummybridgevalue', 'DUMMYBRIDGEVALUE', '%44ummyBridgeValue']) {
		const credentials = Object.freeze({ ...imported, baseUrl: 'https://' + host + '.example.test/api' });
		const before = customCalls.length;
		await assert.rejects(maxApiRequest(customContext, credentials, 'GET', '/me'),
			/Set the MAX access token in credentials only/);
		assert.equal(customCalls.length, before);
	}
	const trusted = 'https://proxy.test:8443/100%advert';
	await maxApiRequest(customContext, { ...imported, baseUrl: trusted }, 'GET', '/me');
	assert.equal(customCalls.at(-1), trusted);
	for (const apiDomain of ['auto', 'api2', 'legacy']) {
		const saved = { accessToken, apiDomain, useCustomBaseUrl: false, baseUrl: 'https://' + accessToken + '.test' };
		assert.equal(buildMaxApiRequestOptions(saved, 'GET', '/me').baseURL,
			apiDomain === 'legacy' ? 'https://platform-api.max.ru' : primary);
	}
	const options = buildMaxApiRequestOptions({}, 'GET', 'me');
	assert.equal(options.baseURL, primary);
	assert.equal(options.disableFollowRedirect, true);
	assert.ok(!options.skipSslCertificateValidation);
	assert.ok(options.agentOptions?.ca, 'API2 must use the verified public root');
	const root = new X509Certificate(options.agentOptions.ca);
	assert.equal(root.ca, true);
	assert.ok(root.verify(root.publicKey));
	assert.equal(
		root.fingerprint256.replaceAll(':', ''),
		'D26D2D0231B7C39F92CC738512BA54103519E4405D68B5BD703E9788CA8ECF31',
	);
	for (const url of [
		'https://example.test',
		'https://platform-api2.max.ru.example.test',
		'https://platform-api.max.ru',
	]) {
		const custom = buildMaxApiRequestOptions({ useCustomBaseUrl: true, baseUrl: url }, 'GET', 'me');
		assert.equal(custom.baseURL, url);
		assert.equal(custom.agentOptions, undefined);
	}
	const calls: string[] = [];
	let failure: unknown;
	const ctx = {
		helpers: {
			async httpRequestWithAuthentication(name: string, opts: any) {
				assert.equal(this, ctx);
				assert.equal(name, 'maxApi');
				assert.equal(opts.agentOptions.ca, options.agentOptions.ca);
				calls.push(opts.baseURL);
				if (failure) throw failure;
				return { ok: true };
			},
		},
	};
	const send = () => maxApiRequest(ctx, { apiDomain: 'api2' }, 'POST', '/messages');
	await send();
	assert.deepEqual(calls, [primary]);
	for (failure of [
		{ cause: { code: 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY' } },
		new NodeApiError(
			{ name: 'MAX' },
			{ code: 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', message: 'unable to get local issuer certificate' },
		),
		{ code: 'ETIMEDOUT' },
		{ code: 'CERT_HAS_EXPIRED' },
		{ response: { status: 500 }, message: 'issuer certificate' },
		{ code: 'ECONNRESET' },
	]) {
		calls.length = 0;
		await assert.rejects(send());
		assert.deepEqual(calls, [primary]);
	}
	for (const path of ['//other.test/path', '/me?access_token=x', '/me?%61ccess_token=x']) {
		assert.throws(() => buildMaxApiRequestOptions({}, 'GET', path));
	}
	assert.throws(() => buildMaxApiRequestOptions({}, 'GET', 'me', { query: { access_token: 'x' } }));
	const auth = { accessToken: 'dummy' };
	const queryCalls: string[] = [];
	const queryContext = {
		helpers: {
			async httpRequestWithAuthentication(_name: string, request: any) {
				queryCalls.push(request.url);
				return { ok: true };
			},
		},
	};
	for (const path of ['/me?dummy=x', '/me?prefix-d%75mmy-suffix=x', '/me?q=d%75mmy']) {
		await assert.rejects(maxApiRequest(queryContext, auth, 'GET', path), /credentials only/);
		assert.deepEqual(queryCalls, []);
	}
	// Path credentials must be stopped before the HTTP helper, including custom base paths.
	for (const [credentials, path] of [
		[auth, '/chats/prefix-dummy-suffix/messages'],
		[auth, '/chats/prefix-d%75mmy-suffix/messages'],
		[auth, '/chats/%FFd%75mmy/messages'],
		[{ accessToken: 'token%secret' }, '/chats/token%25secret/messages'],
		[{ accessToken: 'ключ' }, '/chats/%D0%BA%D0%BB%D1%8E%D1%87/messages'],
		[{ ...auth, useCustomBaseUrl: true, baseUrl: 'https://proxy.test/prefix-dummy-suffix' }, '/me'],
		[{ ...auth, useCustomBaseUrl: true, baseUrl: 'https://proxy.test/prefix-d%75mmy-suffix' }, '/me'],
	] as const) {
		await assert.rejects(maxApiRequest(queryContext, credentials, 'GET', path), (error: any) => {
			assert.match(error.message, /credentials only/);
			assert.ok(!String(error.stack).includes(credentials.accessToken));
			assert.ok(!String(error.stack).includes('d%75mmy'));
			return true;
		});
		assert.deepEqual(queryCalls, []);
	}
	for (const path of ['/chats/id%2F42', '/chats/100%ready', '/chats/100%25ready']) {
		await maxApiRequest(queryContext, auth, 'GET', path);
	}
	assert.deepEqual(queryCalls, ['/chats/id%2F42', '/chats/100%ready', '/chats/100%25ready']);
	queryCalls.length = 0;
	await maxApiRequest(queryContext, auth, 'GET', '/me?name=normal&limit=10');
	assert.deepEqual(queryCalls, ['/me?name=normal&limit=10']);
	assert.throws(() => buildMaxApiRequestOptions(auth, 'GET', '/me?token=d%75mmy'));
	assert.throws(() => buildMaxApiRequestOptions(auth, 'GET', '/me', { query: { q: ['dummy'] } }));
	assert.throws(() =>
		buildMaxApiRequestOptions(
			{ ...auth, useCustomBaseUrl: true, baseUrl: 'https://proxy.test?token=dummy' },
			'GET',
			'me',
		),
	);
	failure = { code: 'ERR_BAD_REQUEST', response: { data: { code: 'attachment.not.ready' } } };
	await assert.rejects(
		send(),
		(error: any) => isMaxAttachmentNotReadyError(error) && error.name === 'NodeApiError',
	);
	const credential = new (require('../../dist/credentials/MaxApi.credentials.js').MaxApi)();
	for (const baseUrl of [
		'',
		'http://example.test/',
		'https://user:password@example.test',
		'https://example.test/?param',
		'https://example.test/#abc',
	]) {
		assert.throws(() => buildMaxApiRequestOptions({ useCustomBaseUrl: true, baseUrl }, 'GET', '/me'));
	}
	const node = { name: 'MAX', type: 'test', typeVersion: 1, parameters: {} };
	const workflow = new (require('n8n-workflow').Workflow)({
		nodes: [node], connections: {}, active: false, nodeTypes: { getByNameAndVersion() {} },
	});
	const { buildMaxUploadBinaryRequestOptions } = require('../../dist/nodes/Max/uploads/maxUpload');
	const form = new FormData();
	const checkProxy = (path: string, accessToken: string, blocked: boolean) => {
		const creds = { useCustomBaseUrl: true, baseUrl: 'https://proxy.test/' + path, accessToken };
		const actual = workflow.expression.getSimpleParameterValue(node, credential.test.request.baseURL,
			'internal', { $credentials: creds });
		const upload = () => buildMaxUploadBinaryRequestOptions(creds, creds.baseUrl, form);
		const request = () => buildMaxApiRequestOptions(creds, 'GET', '/me');
		if (blocked) {
			assert.equal(actual, '');
			assert.throws(request, /credentials only/);
			assert.throws(upload, /without a bot token/);
		} else {
			assert.equal(actual, creds.baseUrl, path);
			assert.equal(request().baseURL, creds.baseUrl);
			assert.equal(upload().url, creds.baseUrl);
			assert.equal(upload().headers?.Authorization, undefined);
		}
	};
	for (const path of ['100%advert', 'x%ff', 'a%', '%E0%A4%A', 'a%25/%41+%42', '%20%26%2B']) {
		checkProxy(path, 'dummy', false);
	}
	for (const path of ['%ad/d%75mmy', '%FFd%75mmy', 'd%75mmy%a0']) checkProxy(path, 'dummy', true);
	checkProxy('%D0%BA%D0%BB%D1%8E%D1%87%AD', 'ключ', true);
	checkProxy('token%25secret%FF', 'token%secret', true);
	for (let i = 0; i < 256; i++) {
		const octet = '%' + i.toString(16).padStart(2, '0');
		checkProxy('a' + octet + 'x', 'dummy', false);
		checkProxy('a' + octet + 'd%75mmy', 'dummy', true);
	}
	for (const path of ['a%', '100%ready', 'a%25', 'x%/a%2Fb/', 'x%%', 'd%75mmy%', '%/d%75mmy']) {
		const creds = { useCustomBaseUrl: true, baseUrl: 'https://proxy.test/' + path, accessToken: 'dummy' };
		const actual = workflow.expression.getSimpleParameterValue(node, credential.test.request.baseURL,
			'internal', { $credentials: creds });
		if (path.includes('d%75mmy')) {
			assert.equal(actual, '');
			assert.throws(() => buildMaxApiRequestOptions(creds, 'GET', '/me'), /credentials only/);
		} else {
			assert.equal(actual, buildMaxApiRequestOptions(creds, 'GET', '/me').baseURL);
			assert.equal(actual, creds.baseUrl.replace(/\/+$/, ''));
		}
	}
	for (const path of ['dummy', 'd%75mmy', 'allowed%2Fsegment']) {
		const baseUrl = 'https://proxy.test/' + path;
		const actual = workflow.expression.getSimpleParameterValue(node, credential.test.request.baseURL,
			'internal', { $credentials: { useCustomBaseUrl: true, baseUrl, accessToken: 'dummy' } });
		assert.equal(actual, path.startsWith('allowed') ? baseUrl : '');
	}
	assert.equal(credential.test.request.url, '/me');
	assert.ok(credential.test.request.baseURL.includes(primary));
	assert.equal(credential.test.request.disableFollowRedirect, true);
	const domain = credential.properties.find((p: any) => p.name === 'apiDomain');
	assert.deepEqual(
		domain.options.map((o: any) => o.value),
		['auto', 'api2', 'legacy'],
	);
	assert.equal(domain.default, 'auto');
	assert.equal(
		buildMaxApiRequestOptions(
			{ baseUrl: 'https://platform-api.max.ru', useCustomBaseUrl: false },
			'GET',
			'me',
		).baseURL,
		primary,
	);
	assert.equal(
		buildMaxApiRequestOptions({ apiDomain: 'legacy' }, 'GET', 'me').baseURL,
		'https://platform-api.max.ru',
	);
	const history: string[] = [];
	const request = (creds: any, err: any) =>
		maxApiRequest(
			{
				helpers: {
					httpRequestWithAuthentication: async (_: string, o: any) => {
						history.push(o.baseURL);
						if (o.baseURL === primary) throw err;
						assert.ok(!o.agentOptions);
						return { success: true };
					},
				},
			},
			creds,
			'POST',
			'/messages',
		);
	await request(
		{},
		new NodeApiError(
			{ name: 'test' },
			{ code: 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', message: 'unable to get local issuer certificate' },
		),
	);
	assert.deepEqual(history, [primary, 'https://platform-api.max.ru']);
	for (const err of [
		{ code: 'ETIMEDOUT' },
		{ code: 'ECONNRESET' },
		{ code: 'CERT_HAS_EXPIRED' },
		{ code: 'ERR_TLS_CERT_ALTNAME_INVALID' },
		{ httpCode: 500, code: 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY' },
	]) {
		history.length = 0;
		await assert.rejects(request({ apiDomain: 'auto' }, err));
		assert.deepEqual(history, [primary]);
	}
	history.length = 0;
	await assert.rejects(
		request({ useCustomBaseUrl: true, baseUrl: primary }, { code: 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY' }),
	);
	assert.deepEqual(history, [primary]);
	assert.equal(credential.authenticate.properties.headers.Authorization, '={{$credentials.accessToken}}');
	console.log('API2 certificate, domain isolation and token checks passed');
}
main().catch((err) => {
	console.error(err);
	process.exitCode = 1;
});
