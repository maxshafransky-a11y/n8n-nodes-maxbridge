const assert = require('node:assert/strict');
const { maxApiRequest } = require('../../dist/nodes/Max/transport/maxApiRequest.js');
async function run() {
	let attempts = 0;
	let reply: any = { success: false, message: 'failed' };
	let failure: any;
	const ctx = {
		helpers: {
			async httpRequestWithAuthentication(_: string, o: any) {
				attempts++;
				assert.equal(o.baseURL, 'https://platform-api2.max.ru');
				if (failure && attempts <= failure.times) throw failure.error;
				return reply;
			},
		},
	};
	const request = (method = 'POST', path = '/messages', opts = {}) =>
		maxApiRequest(ctx, {}, method, path, opts);
	await assert.rejects(request(), /rejected/i);
	assert.equal(attempts, 1);
	assert.equal(await request('POST', '/custom', { ignoreHttpStatusErrors: true }), reply);
	reply = { success: false, code: 'not.found' };
	assert.deepEqual(await request('DELETE', '/subscriptions'), { success: true });
	await assert.rejects(request('DELETE', '/messages'));
	attempts = 0;
	failure = { times: 1, error: { response: { status: 404, data: { code: 'not.found' } } } };
	assert.deepEqual(await request('DELETE', '/subscriptions'), { success: true });
	attempts = 0;
	reply = { success: true };
	failure = { times: 1, error: { httpCode: '429' } };
	assert.equal(await request(), reply);
	assert.equal(attempts, 2);
	attempts = 0;
	failure = { times: 8, error: { response: { status: 429 } } };
	await assert.rejects(request());
	assert.equal(attempts, 4);
	attempts = 0;
	const { NodeApiError } = require('n8n-workflow');
	const channelError = { code: 'proto.payload', message: 'errors.send-message.channel-notify' };
	reply = { success: false, ...channelError };
	failure = undefined;
	attempts = 0;
	await assert.rejects(request(), /channel.*Notify/);
	assert.equal(attempts, 1);
	reply = { success: true };
	for (const error of [
		{ response: { status: 400, data: channelError } },
		new NodeApiError({ name: 'MAX' }, channelError, { message: 'Bad request', httpCode: '400' }),
		{ message: 'Bad request', cause: { response: { body: JSON.stringify(channelError) } } },
	]) {
		attempts = 0;
		failure = { times: 1, error };
		await assert.rejects(request('POST', '/messages', { body: { notify: false } }),
			(e: any) => e instanceof NodeApiError && /channel.*Notify/.test(e.message));
		assert.equal(attempts, 1);
	}
	attempts = 0;
	failure = { times: 1, error: { code: 'proto.payload', message: 'Other payload error' } };
	await assert.rejects(request(), /Other payload error/);
	attempts = 0;
	failure = {
		times: 1,
		error: new NodeApiError({ name: 'MAX' }, { code: 'ERR_BAD_REQUEST', response: { status: 429 } }),
	};
	assert.equal(await request(), reply);
	assert.equal(attempts, 2);
	attempts = 0;
	failure = { times: 1, error: { httpCode: '401', response: { status: 429 } } };
	await assert.rejects(request());
	assert.equal(attempts, 1);
	console.log('MAX rejection, idempotent unsubscribe and 429 retry checks passed');
}
run().catch((e) => {
	console.error(e);
	process.exitCode = 1;
});
