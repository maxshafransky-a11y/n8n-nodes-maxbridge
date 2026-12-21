const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Max } = require('../../dist/nodes/Max/Max.node.js');
const { NodeOperationError } = require('n8n-workflow');

function scenario(operation: string, attachment: any, extra: any = {}) {
	const calls: any[] = [];
	const params: any = {
		resource: 'message', operation, recipientType: 'chat', chatId: `legacy-${operation}`,
		messageId: 'mid', callbackId: 'cb', text: 'hello', updateMessage: true,
		attachmentsMode: 'keep', additionalFields: { attachmentsJson: JSON.stringify([attachment]) }, ...extra,
	};
	const run = () => new Max().execute.call({
		getInputData: () => [{ json: {} }], getCredentials: async () => ({}),
		getNode: () => ({ name: 'MAX', parameters: params }), continueOnFail: () => false,
		getNodeParameter: (key: string, _index: number, fallback: any) => params[key] ?? fallback,
		helpers: { httpRequestWithAuthentication: async (_: string, options: any) => {
			calls.push(options); return { success: true, message: { body: { mid: 'saved' } } };
		} },
	});
	return { run, calls };
}

const keyboard = (buttons: any) => ({ type: 'inline_keyboard', payload: { buttons } });
for (const operation of ['send', 'edit', 'answerCallback']) {
	for (const [name, attachment] of [
		['missing payload', { type: 'inline_keyboard' }],
		['null buttons', keyboard(null)], ['object buttons', keyboard({})],
		['empty buttons', keyboard([])], ['null row', keyboard([null])],
		['object row', keyboard([{}])], ['empty row', keyboard([[]])],
		['null button', keyboard([[null]])], ['number button', keyboard([[1]])],
		['string button', keyboard([['hello']])], ['array button', keyboard([[[]]])],
		['missing text', keyboard([[{ type: 'callback' }]])],
		['null text', keyboard([[{ text: null }]])], ['number text', keyboard([[{ text: 3 }]])],
		['blank text', keyboard([[{ text: '  ' }]])], ['long text', keyboard([[{ text: 'x'.repeat(129) }]])],
		['incomplete link', keyboard([[{ type: 'link', text: 'Site', url: 'https://' }]])],
		['oversized link', keyboard([[{ type: 'link', text: 'Site', url: 'https://example.org/' + 'x'.repeat(2048) }]])],
		['invalid open_app payload', keyboard([[{ type: 'open_app', text: 'a', payload: 3 }]])],
	] as [string, any][]) {
		test(`${operation}: rejects ${name} before request`, async () => {
			const s = scenario(operation, attachment);
			await assert.rejects(s.run(), NodeOperationError);
			assert.equal(s.calls.length, 0);
		});
	}
	test(`${operation}: normalizes the same link that it validates and preserves extra fields`, async () => {
		const url = 'https://example.org/path';
		const link = Object.freeze({ type: 'link', text: ' Site ', url: ' '.repeat(2048) + url, extra: 'keep' });
		const attachment = { ...keyboard([[link]]), extra: 123 };
		const s = scenario(operation, attachment, { additionalFields: { attachmentsJson: [attachment] } });
		await s.run();
		const body = operation === 'answerCallback' ? s.calls[0].body.message : s.calls[0].body;
		assert.deepEqual(body.attachments, [{ ...keyboard([[{ ...link, url }]]), extra: 123 }]);
		assert.equal(attachment.payload.buttons[0][0].url, ' '.repeat(2048) + url);
	});
	test(`${operation}: preserves legacy buttons, unknown types and extra fields`, async () => {
		const attachment = { ...keyboard([[{ type: 'custom_future', text: 'x'.repeat(128), custom: { value: 1 } }, { type: 'open_app', text: 'A', payload: 'go', extra: true }]]), extra: 'keep' };
		const s = scenario(operation, attachment);
		await s.run();
		assert.equal(s.calls.length, 1);
		const body = operation === 'answerCallback' ? s.calls[0].body.message : s.calls[0].body;
		assert.deepEqual(body.attachments, [attachment]);
	});
}

test('remove and callback without update skip unused legacy keyboard', async () => {
	for (const [operation, extra] of [['edit', { attachmentsMode: 'remove' }], ['answerCallback', { updateMessage: false, notification: 'OK' }]] as [string, any][]) {
		const s = scenario(operation, keyboard([[null]]), extra);
		await s.run();
		assert.equal(s.calls.length, 1);
	}
});
