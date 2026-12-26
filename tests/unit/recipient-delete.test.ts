const assert = require('node:assert/strict');
const { test } = require('node:test');
const { NodeOperationError } = require('n8n-workflow');
const { executeMessageResource } = require('../../dist/nodes/Max/actions/message.js');

function execute(rows, requests, response, keepGoing = false) {
	return executeMessageResource({
		getInputData: () => rows.map(() => ({ json: {} })),
		getNodeParameter: (key, index, fallback) =>
			Object.hasOwn(rows[index], key) ? rows[index][key] : fallback,
		continueOnFail: () => keepGoing,
		helpers: {
			httpRequestWithAuthentication: async (_, options) => {
				requests.push(options);
				return response;
			},
			assertBinaryData: () => assert.fail('Recipient validation must run before file processing'),
		},
	}, {});
}

test('Send rejects missing recipients before processing attachments or contacting MAX', async () => {
	const requests = [];
	for (const recipientType of ['chat', 'user']) {
		const label = recipientType === 'chat' ? 'Chat ID' : 'User ID';
		for (const id of [undefined, null, '', ' \n ', false, {}, []]) {
			const row = { operation: 'send', recipientType, [recipientType + 'Id']: id, text: 'Hi', additionalFields: { binaryProperty: 'data' } };
			await assert.rejects(execute([row], requests, {}), (error) =>
				error instanceof NodeOperationError && error.message.includes(label) && error.context.itemIndex === 0);
		}
	}
	assert.equal(requests.length, 0);
});

test('Send keeps valid IDs and item pairing around an empty expression with Continue On Fail', async () => {
	const send = { operation: 'send', recipientType: 'chat', text: 'Hello' };
	const requests = [];
	const result = await execute([
		{ ...send, chatId: -42 },
		{ ...send, chatId: '   ' },
		{ ...send, recipientType: 'user', userId: ' 9223372036854775807 ' },
	], requests, { success: true }, true);
	assert.deepEqual(requests.map(req => req.qs), [{ chat_id: '-42' }, { user_id: '9223372036854775807' }]);
	assert.deepEqual(result.map(item => item.pairedItem.item), [0, 1, 2]);
	assert.match(result[1].json.error, /Chat ID/);
	assert.equal(result[2].json.success, true);
});

test('Delete adds a confirmation only for explicit success and preserves legacy response fields', async () => {
	const row = { operation: 'delete', messageId: 'mid-original' };
	for (const success of [true, 'true']) {
		const body = Object.freeze({ success, detail: 'kept' });
		const [result] = await execute([row], [], body);
		assert.deepEqual(result.json, { ...body, deleted: true, messageId: 'mid-original' });
	}
	for (const reply of [null, undefined, {}, { success: 'unknown' }]) {
		const [result] = await execute([row], [], reply);
		assert.equal(result.json.deleted, undefined);
	}
	for (const success of [false, 'false']) {
		const [result] = await execute([row], [], { success }, true);
		assert.ok(result.json.error);
		assert.equal(result.json.deleted, undefined);
	}
});

test('Edit and Delete preserve returned IDs, using the request ID only as a fallback', async () => {
	for (const operation of ['edit', 'delete']) {
		const row = { operation, messageId: 'input', text: 'edited' };
		for (const [response, expected] of [
			[{ success: true, messageId: 'output' }, 'output'],
			[{ message: { body: { mid: 'server-mid' } } }, 'server-mid'],
			[{ success: true }, 'input'],
		]) {
			const [out] = await execute([row], [], response);
			assert.equal(out.json.messageId, expected);
		}
	}
});
