const assert = require('node:assert/strict');
const { test } = require('node:test');
const { NodeOperationError, NodeApiError } = require('n8n-workflow');
const { executeMessageResource } = require('../../dist/nodes/Max/actions/message.js');
const { executeRawApiResource } = require('../../dist/nodes/Max/actions/rawApi.js');
const { executeUploadResource } = require('../../dist/nodes/Max/actions/upload.js');
const { executeAdditionalResource } = require('../../dist/nodes/Max/actions/resources.js');

const makeContext = (values, version = 2, handler = async () => ({ success: true }), continued = false) => ({
	getInputData: () => [{ json: {} }, { json: {} }],
	getNode: () => ({ name: 'MAX', type: 'max', typeVersion: version, parameters: {} }),
	getNodeParameter: (key, index, fallback) => {
		const value = values[key];
		return Array.isArray(value) ? value[index] : value === undefined ? fallback : value;
	},
	continueOnFail: () => continued,
	helpers: { httpRequestWithAuthentication: handler, assertBinaryData: () => { throw new Error('binary accessed'); } },
});
const matches = (type, text, index = 1) => (error) => {
	assert.ok(error instanceof type);
	assert.match(error.message, text);
	assert.equal(error.context.itemIndex, index);
	return true;
};

test('401 and 403 offer safe guidance and retain item index and continueOnFail format', async () => {
	for (const status of [401, 403]) {
		let calls = 0;
		const handler = async () => { if (++calls === 2) throw { response: { status, data: { message: 'secret response' } } }; return {}; };
		const ctx = makeContext({ operation: 'getInfo' }, 2, handler);
		await assert.rejects(executeAdditionalResource(ctx, {}, 'bot'), (error) => {
			matches(NodeApiError, status === 401 ? /401/ : /Forbidden/)(error);
			assert.match(error.description, /check.*(connection|credential|permission)/i);
			assert.doesNotMatch(JSON.stringify(error), /secret response/);
			return true;
		});
		calls = 0;
		const result = await executeAdditionalResource(makeContext({ operation: 'getInfo' }, 2, handler, true), {}, 'bot');
		assert.equal(typeof result[1].json.error, 'string');
		assert.doesNotMatch(result[1].json.error, /secret response/);
		assert.deepEqual(result[1].pairedItem, { item: 1 });
	}
});

test('message identifiers and JSON errors name the field and item', async () => {
	await assert.rejects(executeMessageResource(makeContext({ operation: 'delete', messageId: ['ok', ''] }), {}), matches(NodeOperationError, /Message ID is required/));
	await assert.rejects(executeMessageResource(makeContext({ operation: 'answerCallback', callbackId: ['ok', ''], updateMessage: false, notification: 'ok' }), {}), matches(NodeOperationError, /Callback ID is required/));
	await assert.rejects(executeMessageResource(makeContext({ operation: 'send', recipientType: 'chat', chatId: '123', text: 'hello', additionalFields: [{}, { attachmentsJson: '{' }] }), {}), matches(NodeOperationError, /Attachments/));
});

test('new send and raw API validate input without breaking old nodes or large ID strings', async () => {
	let requests = [];
	const handler = async (_credential, options) => { requests.push(options); return {}; };
	const send = { operation: 'send', recipientType: 'chat', chatId: 'abc', text: 'hello' };
	await assert.rejects(executeMessageResource(makeContext(send, 2, handler), {}), matches(NodeOperationError, /Chat ID.*number/i, 0));
	assert.equal(requests.length, 0);
	await executeMessageResource(makeContext(send, 1, handler), {});
	assert.equal(requests[0].qs.chat_id, 'abc');
	requests = [];
	await executeMessageResource(makeContext({ ...send, chatId: '-12345678901234567890' }, 2, handler), {});
	assert.equal(requests[0].qs.chat_id, '-12345678901234567890');
	requests = [];
	const raw = { httpMethod: 'GET', path: '' };
	await assert.rejects(executeRawApiResource(makeContext(raw, 2, handler), {}), matches(NodeOperationError, /Path.*required/i, 0));
	assert.equal(requests.length, 0);
	await executeRawApiResource(makeContext(raw, 1, handler), {});
	assert.equal(requests.length, 2);
});

test('upload URL is checked before accessing binary data', async () => {
	await assert.rejects(executeUploadResource(makeContext({ operation: 'uploadBinary', uploadUrl: ['', ''], binaryProperty: 'data' }), {}), matches(NodeOperationError, /Upload URL.*required/i, 0));
});

test('raw JSON error preserves item index', async () => {
	await assert.rejects(executeRawApiResource(makeContext({ httpMethod: 'GET', path: '/me', query: ['{}', '{'] }), {}), matches(NodeOperationError, /Raw API Query/));
	await assert.rejects(executeRawApiResource(makeContext({ httpMethod: 'POST', path: '/me', body: ['{}', '{'] }), {}), matches(NodeOperationError, /Raw API Body/));
	await assert.rejects(executeMessageResource(makeContext({ operation: 'send', recipientType: 'chat', chatId: '123', text: 'hello', additionalFields: [{}, { linkJson: '{' }] }), {}), matches(NodeOperationError, /Link \(JSON\)/));
});

test('message, raw API and upload HTTP failures retain the failing item and redact responses', async () => {
	const cases = [
		[executeMessageResource, { operation: 'delete', messageId: 'mid' }],
		[executeRawApiResource, { httpMethod: 'GET', path: '/me' }],
	];
	for (const [execute, params] of cases) {
		let calls = 0;
		const ctx = makeContext(params, 2, async () => {
			if (++calls === 2) throw { response: { status: 403, data: { message: 'private value' } } };
			return {};
		});
		await assert.rejects(execute(ctx, {}), (error) => {
			matches(NodeApiError, /Forbidden/)(error);
			assert.doesNotMatch(JSON.stringify(error), /private value/);
			return true;
		});
	}
	let calls = 0;
	const upload = makeContext({ operation: 'uploadBinary', binaryProperty: 'data', uploadUrl: 'https://example.com/upload' });
	upload.helpers.assertBinaryData = () => ({ fileName: 'test.txt', mimeType: 'text/plain' });
	upload.helpers.getBinaryDataBuffer = async () => Buffer.from('private binary');
	upload.helpers.httpRequest = async () => {
		if (++calls === 2) throw { response: { status: 403, data: { message: 'private value' } } };
		return {};
	};
	await assert.rejects(executeUploadResource(upload, {}), (error) => {
		matches(NodeApiError, /Forbidden/)(error);
		assert.doesNotMatch(JSON.stringify(error), /private value|private binary|example.com/);
		return true;
	});
});

test('malformed JSON errors identify the actual node for every message and raw API path', async (t) => {
	const secret = 'private-json-value';
	const malformed = `{${secret}`;
	const scenarios = [];
	for (const operation of ['send', 'edit', 'answerCallback']) {
		for (const [key, valid, label] of [
			['attachmentsJson', '[]', /Attachments/],
			['linkJson', '{"type":"reply","mid":"original"}', /Link/],
		]) {
			scenarios.push({
				name: `${operation} ${key}`,
				execute: executeMessageResource,
				label,
				params: { operation, recipientType: 'chat', chatId: '123', messageId: 'mid', callbackId: 'cb',
					text: 'hello', updateMessage: true, attachmentsMode: ['keep', 'replace'],
					additionalFields: [{ [key]: valid }, { [key]: malformed }] },
			});
		}
	}
	scenarios.push({ name: 'send reply link', execute: executeMessageResource, label: /Link/,
		params: { operation: 'send', recipientType: 'chat', chatId: '123', text: 'hello',
			additionalFields: [{}, { replyToMessageId: 'mid', linkJson: malformed }] } });
	for (const field of ['query', 'body']) {
		scenarios.push({ name: `raw ${field}`, execute: executeRawApiResource,
			label: field === 'query' ? /Raw API Query/ : /Raw API Body/,
			params: { httpMethod: 'POST', path: '/me', [field]: ['{}', malformed] } });
	}
	for (const version of [1, 2]) {
		for (const scenario of scenarios) {
			await t.test(`v${version} ${scenario.name}`, async () => {
				const node = { id: 'real-node-id', name: 'Renamed MAX', type: 'custom.max', typeVersion: version, position: [0, 0], parameters: {} };
				let calls = 0;
				const context = makeContext(scenario.params, version, async () => { calls++; return {}; });
				context.getNode = () => node;
				await assert.rejects(scenario.execute(context, {}), (error) => {
					matches(NodeOperationError, scenario.label)(error);
					assert.equal(error.node, node);
					assert.doesNotMatch(error.message, /private-json-value/);
					return true;
				});
				assert.equal(calls, 1);
				calls = 0;
				context.continueOnFail = () => true;
				const result = await scenario.execute(context, {});
				assert.equal(calls, 1);
				assert.equal(result.length, 2);
				assert.match(result[1].json.error, scenario.label);
				assert.doesNotMatch(result[1].json.error, /private-json-value/);
				assert.deepEqual(result[1].pairedItem, { item: 1 });
			});
		}
	}
});
