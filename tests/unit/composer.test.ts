const assert = require('node:assert/strict');
const { splitMessageText, buildInlineKeyboard } = require('../../dist/nodes/Max/actions/compose.js');
const text = 'a'.repeat(3999) + '👨‍👩‍👧‍👦' + 'z';
const parts = splitMessageText(text);
assert.equal(parts.join(''), text);
assert.ok(parts.every((part) => part.length <= 4000));
assert.equal(parts[1], '👨‍👩‍👧‍👦z');
for (const value of [
	'a'.repeat(4000) + '\n',
	'я'.repeat(4000) + '  ',
	'a'.repeat(3998) + '🙂' + '\r\n',
	' '.repeat(3999) + 'AB',
	'a'.repeat(4000) + ' '.repeat(4000) + 'z',
	'left' + ' '.repeat(7998) + 'right',
	'а'.repeat(7999) + 'б\n',
	...['\u0301', '\u20dd', '\ufe0f'].map(mark => 'a'.repeat(3000) + ' ' + mark + 'b'.repeat(1000)),
]) {
	const chunks = splitMessageText(value);
	assert.equal(chunks.join(''), value);
	assert.ok(chunks.every((s: string) => s.trim() && s.length <= 4000), 'No blank or oversized message');
	const boundaries = new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(value);
	let offset = 0;
	for (const chunk of chunks) {
		assert.equal(boundaries.containing(offset)?.index, offset);
		offset += chunk.length;
	}
}
for (const value of [' '.repeat(4000) + 'x', 'x' + '\n'.repeat(4000), 'a' + ' '.repeat(7999) + 'b']) {
	assert.throws(() => splitMessageText(value), /whitespace/i);
}
assert.deepEqual(
	buildInlineKeyboard({
		rows: [
			{
				buttons: [
					{ type: 'link', text: 'Site', url: 'https://example.com' },
					{ type: 'callback', text: 'OK', payload: 'yes' },
				],
			},
		],
	}),
	{
		type: 'inline_keyboard',
		payload: {
			buttons: [
				[
					{ type: 'link', text: 'Site', url: 'https://example.com' },
					{ type: 'callback', text: 'OK', payload: 'yes' },
				],
			],
		},
	},
);
assert.throws(() => buildInlineKeyboard({ rows: [{ buttons: [{ type: 'callback', text: 'No' }] }] }));

const { executeMessageResource } = require('../../dist/nodes/Max/actions/message.js');
const run = async () => {
	const calls = [];
	const params = {
		operation: 'send',
		recipientType: 'chat',
		chatId: '42',
		text: 'a'.repeat(4000) + '🙂',
		additionalFields: {
			splitLongText: true,
			replyToMessageId: 'old',
			attachmentsJson: '[{"type":"file","payload":{"token":"x"}}]',
		},
		keyboard: { rows: [{ buttons: { button: [{ type: 'callback', text: 'OK', payload: 'yes' }] } }] },
	};
	const context = {
		getInputData: () => [{ json: {} }],
		getNodeParameter: (key, i, fallback) => (params[key] === undefined ? fallback : params[key]),
		continueOnFail: () => false,
		getNode: () => ({ name: 'Max' }),
		helpers: {
			httpRequestWithAuthentication: async (_auth, options) => {
				calls.push(options.body);
				return { message: { body: { mid: 'x' } } };
			},
		},
	};
	await executeMessageResource(context, {});
	assert.equal(calls.length, 2);
	assert.equal(calls[0].text.length, 4000);
	assert.deepEqual(calls[0].link, { type: 'reply', mid: 'old' });
	assert.equal(calls[0].attachments[0].type, 'file');
	assert.equal(calls[1].text, '🙂');
	assert.equal(calls[1].attachments[0].type, 'inline_keyboard');
	assert.equal(calls[1].link, undefined);
	assert.equal(calls[0].format, undefined);
	assert.equal(calls[1].format, undefined);
	calls.length = 0;
	context.helpers.httpRequestWithAuthentication = async (_auth, options) => {
		calls.push(options.body);
		if (calls.length === 2) throw new Error('failure');
		return { message: { body: { mid: 'first' } } };
	};
	await assert.rejects(() => executeMessageResource(context, {}), /1 part\(s\) were already sent/);
	assert.equal(calls.length, 2);
	params.text = 'file';
	params.additionalFields = { binaryProperty: 'data', binaryType: 'file' };
	params.keyboard = {};
	calls.length = 0;
	context.helpers.assertBinaryData = () => ({ fileName: 'x.txt', mimeType: 'text/plain' });
	context.helpers.getBinaryDataBuffer = async () => Buffer.from('hello');
	context.helpers.httpRequestWithAuthentication = async (_auth, options) => {
		if (options.url === '/uploads') return { url: 'https://upload.example' };
		calls.push(options.body);
		return {};
	};
	context.helpers.httpRequest = async () => ({ token: 'uploaded' });
	await executeMessageResource(context, { accessToken: 'secret' });
	assert.deepEqual(calls[0].attachments, [{ type: 'file', payload: { token: 'uploaded' } }]);
};
run().catch((error) => {
	console.error(error);
	process.exitCode = 1;
});
