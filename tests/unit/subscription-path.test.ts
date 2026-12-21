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
