const assert = require('node:assert/strict');
const { NodeHelpers } = require('n8n-workflow');
const { Max } = require('../../dist/nodes/Max/Max.node.js');

const node = new Max();
const description = node.description;
const requests: any[] = [];
const key = '04c50f14-f669-40e0-94af-64d9907f4346';
const params = {
	resource: 'rawApi', operation: 'call', httpMethod: 'POST', path: '/scheduled-messages',
	query: '{"chat_id":"-42"}', body: '{"text":"test","scheduled_at":1893456000000}',
	idempotencyKey: key,
};
const run = async (changes: Record<string, unknown>, continueOnFail = false) => {
	const values = { ...params, ...changes };
	const fixture = { name: 'MAX', type: 'max', typeVersion: 1, parameters: values };
	const fields = NodeHelpers.getNodeParameters(description.properties, values, true, false, fixture, description);
	const result = await node.execute.call({
		getNode: () => fixture,
		getInputData: () => [{ json: {} }],
		getCredentials: async () => ({}),
		getNodeParameter: (k: string, _i: number, d: unknown) => fields[k] ?? d,
		continueOnFail: () => continueOnFail,
		helpers: {
			httpRequestWithAuthentication: async (_type: string, options: any) => {
				requests.push(options);
				return { message: { body: { mid: 'current' } } };
			},
		},
	});
	return result[0][0].json;
};
async function verify() {
	for (const path of [
		'/scheduled-messages', 'scheduled-messages', '/scheduled-messages/', 'scheduled-messages/',
		'/scheduled-messages?chat_id=1', 'scheduled-messages?chat_id=1',
		'/scheduled-messages/?chat_id=1', 'scheduled-messages/?chat_id=1',
	]) {
		const values = { resource: 'rawApi', operation: 'call', httpMethod: 'POST', path };
		const fixture = { name: 'MAX', type: 'max', typeVersion: 1, parameters: values };
		const fields = NodeHelpers.getNodeParameters(description.properties, values, true, false, fixture, description);
		assert.equal(fields.idempotencyKey, '', `idempotencyKey default for ${path}`);
		assert.equal(fields.checkScheduledQueue, false, `checkScheduledQueue default for ${path}`);
		const saved = { ...values, idempotencyKey: key, checkScheduledQueue: true };
		const savedFixture = { ...fixture, parameters: saved };
		const savedFields = NodeHelpers.getNodeParameters(description.properties, saved, true, false, savedFixture, description);
		assert.equal(savedFields.idempotencyKey, key, `idempotencyKey saved for ${path}`);
		assert.equal(savedFields.checkScheduledQueue, true, `checkScheduledQueue saved for ${path}`);
	}
	for (const changes of [
		{ path: '/messages' }, { path: '/scheduled-messages/123' },
		{ path: '/scheduled-messages-other' }, { path: '//scheduled-messages' },
		{ httpMethod: 'GET' }, { httpMethod: 'PUT' }, { resource: 'message' },
	]) {
		const values = { resource: 'rawApi', operation: 'call', httpMethod: 'POST', path: '/scheduled-messages', ...changes };
		const fixture = { name: 'MAX', type: 'max', typeVersion: 1, parameters: values };
		const fields = NodeHelpers.getNodeParameters(description.properties, values, true, false, fixture, description);
		assert.equal(fields.idempotencyKey, undefined, JSON.stringify(changes));
		assert.equal(fields.checkScheduledQueue, undefined, JSON.stringify(changes));
	}
	await run({});
	assert.deepEqual(requests[0].headers, { 'Idempotency-Key': key });
	assert.deepEqual(requests[0].body, JSON.parse(params.body));
	await run({ path: 'scheduled-messages', idempotencyKey: ' ' + key + ' ' });
	assert.deepEqual(requests[1].headers, { 'Idempotency-Key': key });
	for (const change of [
		{ idempotencyKey: '' }, { idempotencyKey: undefined }, { httpMethod: 'PUT' },
		{ httpMethod: 'GET' }, { httpMethod: 'DELETE' }, { path: '/messages' },
	]) {
		const response = await run(change);
		assert.equal(requests.at(-1).headers, undefined);
		assert.equal(response.message.body.mid, 'current');
	}
	const before = requests.length;
	for (const bad of ['bad', key.replace('-4', '-1'), key.replace('-9', '-7'), key + '\r\nX: foo']) {
		await assert.rejects(run({ idempotencyKey: bad }), /UUID v4/);
	}
	assert.match((await run({ idempotencyKey: 'invalid' }, true)).error, /UUID v4/);
	assert.equal(requests.length, before);
	console.log('Scheduled post keys, response IDs and legacy raw calls passed');
}
verify().catch((error) => { console.error(error); process.exitCode = 1; });
