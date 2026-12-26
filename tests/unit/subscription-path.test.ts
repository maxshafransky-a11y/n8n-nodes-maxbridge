const { test } = require('node:test');
const assert = require('node:assert/strict');
const { maxApiRequest } = require('../../dist/nodes/Max/transport/maxApiRequest.js');

const paths = [
	'/subscriptions',
	'subscriptions',
	'https://platform-api2.max.ru/subscriptions',
	'https://platform-api.max.ru/subscriptions?url=https%3A%2F%2Fexample.com',
	'/subscriptions?url=https%3A%2F%2Fexample.com',
	'/subscriptions/',
];
const node = { name: 'MAX', type: 'max', typeVersion: 1, parameters: {} };
const context = (reply: unknown, throws = false) => ({
	getNode: () => node,
	helpers: { httpRequestWithAuthentication: async () => {
		if (throws) throw reply;
		return reply;
	} },
});

for (const path of paths) {
	test(`DELETE ${path}: not.found response is idempotent`, async () => {
		assert.deepEqual(await maxApiRequest(context({ success: false, code: 'not.found' }), {}, 'DELETE', path), { success: true });
	});
	test(`DELETE ${path}: not.found exception is idempotent`, async () => {
		const error = { response: { status: 404, data: { code: 'not.found' } } };
		assert.deepEqual(await maxApiRequest(context(error, true), {}, 'DELETE', path), { success: true });
	});
}

test('other methods, paths, and error codes still fail', async () => {
	for (const [method, path, code] of [
		['POST', '/subscriptions', 'not.found'],
		['DELETE', '/messages', 'not.found'],
		['DELETE', '/subscriptions/other', 'not.found'],
		['DELETE', '/subscriptions/', 'other.error'],
	]) {
		await assert.rejects(maxApiRequest(context({ success: false, code }), {}, method, path));
		await assert.rejects(maxApiRequest(context({ response: { status: 400, data: { code } } }, true), {}, method, path));
	}
});

test('unsafe absolute addresses remain rejected', async () => {
	for (const path of ['https://example.invalid/subscriptions', '//example.invalid/subscriptions', 'https://user@platform-api2.max.ru/subscriptions']) {
		await assert.rejects(maxApiRequest(context({ success: false, code: 'not.found' }), {}, 'DELETE', path));
	}
});

test('ignoreHttpStatusErrors preserves the original response', async () => {
	const reply = { success: false, code: 'not.found' };
	assert.equal(await maxApiRequest(context(reply), {}, 'DELETE', '/subscriptions/', { ignoreHttpStatusErrors: true }), reply);
});

for (const status of [401, 403, 500]) {
	test(`not.found cannot hide HTTP ${status} during unsubscribe`, async () => {
		const data = { success: false, code: 'not.found' };
		const query = { url: 'https://example.test/hook' };
		for (const error of [
			{ response: { status, data } },
			{ httpCode: String(status), errorResponse: data },
			{ cause: { response: { status, data } } },
		]) {
			await assert.rejects(maxApiRequest(context(error, true), {}, 'DELETE', 'subscriptions/', { query }));
		}
		await assert.rejects(maxApiRequest(context({ statusCode: status, body: data }), {}, 'DELETE',
			'/subscriptions', { query, returnFullResponse: true }));
	});
}

test('unsubscribe preserves response metadata when Return Full Response is enabled', async () => {
	const reply = { statusCode: 200, headers: { 'x-id': 'test' }, body: { success: false, code: 'not.found' } };
	const result = await maxApiRequest(context(reply), {}, 'DELETE', 'subscriptions', { returnFullResponse: true });
	assert.deepEqual(result, { ...reply, success: true });
});

test('a known HTTP status precludes retry on a different host', async () => {
	for (const status of [429, 500]) {
		for (const reason of [{ status }, { cause: { status } }, { errorResponse: { status } }, { status: String(status) }]) {
			let attempts = 0;
			const ctx = { getNode: () => node, helpers: { httpRequestWithAuthentication: async () => {
				attempts++;
				throw { code: 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', ...reason };
			} } };
			await assert.rejects(maxApiRequest(ctx, {}, 'POST', '/scheduled-messages'));
			assert.equal(attempts, 1);
		}
	}
});

test('idempotent unsubscribe keeps available metadata on HTTP exceptions', async () => {
	const data = { code: 'not.found' };
	for (const error of [
		{ response: { status: 404, headers: { 'x-id': 'test' }, data } },
		{ httpCode: '404', errorResponse: { headers: { 'x-id': 'test' }, body: data } },
	]) {
		const result = await maxApiRequest(context(error, true), {}, 'DELETE', '/subscriptions', { returnFullResponse: true });
		assert.equal(result.success, true);
		assert.equal(result.statusCode, 404);
		assert.equal(result.headers['x-id'], 'test');
		assert.deepEqual(result.body, data);
	}
});

for (const [label, error] of Object.entries({
	stringStatus: { response: { status: '403', data: { code: 'not.found' } } },
	stringCode: { statusCode: '500', code: 'not.found' },
	wrapped: { cause: { httpCode: '401', code: 'not.found' } },
	payloadConflict: { response: { status: 500, data: { statusCode: 404, code: 'not.found' } } },
	wrappedConflict: { errorResponse: { code: 'not.found', statusCode: 404 }, httpCode: '403' },
})) {
	test('unsubscribe keeps HTTP refusal despite not.found in ' + label, async () => {
		await assert.rejects(maxApiRequest(context(error, true), {}, 'DELETE', '/subscriptions'));
	});
}
test('the HTTP envelope takes precedence over an application status', async () => {
	const error = { response: { status: '404', data: { code: 'not.found', statusCode: 500 } } };
	const reply = await maxApiRequest(context(error, true), {}, 'DELETE', '/subscriptions', { returnFullResponse: true });
	assert.equal(reply.statusCode, 404);
	assert.equal(reply.success, true);
});

test('full unsubscribe response keeps nested NodeApiError headers and body', async () => {
	const { NodeApiError } = require('n8n-workflow');
	const data = { code: 'not.found', message: 'original body', traceId: 'test' };
	const headers = { 'request-id': 'sample' };
	const error = new NodeApiError(node, { isAxiosError: true, response: { status: 404, data, headers } }, { httpCode: '404' });
	const result = await maxApiRequest(context(error, true), {}, 'DELETE', '/subscriptions', { returnFullResponse: true });
	assert.deepEqual(result.headers, headers);
	assert.deepEqual(result.body, data);
});
