const { test } = require('node:test');
const assert = require('node:assert/strict');
const { executeMessageResource } = require('../../dist/nodes/Max/actions/message');
const { executeAdditionalResource } = require('../../dist/nodes/Max/actions/resources');

function execute(row, requests) {
	const context = {
		getNode: () => ({ name: 'MAX' }),
		getInputData: () => [{ json: {} }],
		continueOnFail: () => false,
		getNodeParameter: (key, index, fallback) => Object.hasOwn(row, key) ? row[key] : fallback,
		helpers: { httpRequestWithAuthentication: async (_, request) => {
			requests.push(request);
			return { success: true };
		} },
	};
	return row.operation === 'removeMember' ? executeAdditionalResource(context, {}, 'chat') :
		executeMessageResource(context, {});
}

for (const operation of ['edit', 'answerCallback']) {
	test(operation + ' preserves explicit empty attachment arrays with or without text', async () => {
		for (const text of ['updated', '']) {
			const requests = [];
			await execute({ operation, text, messageId: 'm1', callbackId: 'c1',
				additionalFields: { attachmentsJson: '[]' } }, requests);
			const body = requests[0].body;
			assert.deepEqual((operation === 'edit' ? body : body.message).attachments, []);
		}
	});
}

const send = { operation: 'send', recipientType: 'user', userId: '123', text: 'hello' };
const image = { type: 'image', payload: { url: 'https://fixture.invalid/image.png' } };
const sendFiles = (files, requests, requireFile = true) => execute({
	...send, additionalFields: { requireFile, attachmentsJson: JSON.stringify(files) },
}, requests);

for (const type of ['file', 'video', 'audio']) {
	test('Require File checks every URL-only ' + type + ' before sending', async () => {
		const bad = { type, payload: { url: image.payload.url } };
		for (const files of [[bad], [image, bad]]) {
			const requests = [];
			await assert.rejects(sendFiles(files, requests), /require file|upload|token/i);
			assert.equal(requests.length, 0);
		}
		const requests = [];
		await sendFiles([{ type, payload: { token: 'fixture' } }], requests);
		await sendFiles([bad], requests, false);
		assert.equal(requests.length, 2);
	});
}

test('Require File still accepts a URL for an image', async () => {
	const requests = [];
	await sendFiles([image], requests);
	assert.deepEqual(requests[0].body.attachments, [image]);
});

for (const [operation, key, query] of [
	['delete', 'messageId', 'message_id'], ['removeMember', 'userId', 'user_id'],
	['send', 'userId', 'user_id'], ['send', 'chatId', 'chat_id'],
]) {
	test(operation + ' rejects unsafe numeric ' + key + ' but preserves exact strings', async () => {
		const row = { ...send, operation, recipientType: key === 'chatId' ? 'chat' : 'user', chatId: '-42' };
		const requests = [];
		for (const n of [JSON.parse('9007199254740993'), -9007199254740992, 0.5]) {
			await assert.rejects(execute({ ...row, [key]: n }, requests), /string|text/i);
			assert.equal(requests.length, 0);
		}
		for (const value of ['9007199254740993', Number.MAX_SAFE_INTEGER]) {
			await execute({ ...row, [key]: value }, requests);
			assert.equal(requests.at(-1).qs[query], String(value));
		}
	});
}
