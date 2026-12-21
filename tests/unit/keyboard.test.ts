const assert = require('node:assert/strict');
const {
	buildInlineKeyboard,
	keyboardFromParams,
	splitMessageText,
} = require('../../dist/nodes/Max/actions/compose.js');
const inputs = [
	{ type: 'callback', text: 'OK', payload: 'ok', row: 2 },
	{ type: 'link', text: 'Site', url: 'https://example.org', row: 1 },
	{ type: 'message', text: 'Send', row: 2 },
	{ type: 'request_contact', text: 'Phone', row: 1 },
	{ type: 'request_geo_location', text: 'Place', row: 1, quick: true },
	{ type: 'clipboard', text: 'Copy', payload: 'data', row: 2 },
	{ type: 'open_app', text: 'Open', webApp: 'demo', contactId: 17, row: 3 },
];
function from(params: any) {
	return keyboardFromParams(
		{
			getNode: () => ({ name: 'MAX' }),
			getNodeParameter: (name: string, i: number, d: any) => params[name] ?? d,
		},
		0,
	);
}
assert.equal(buildInlineKeyboard({ rows: [{ buttons: [inputs[2]] }] }).payload.buttons[0][0].type, 'message');
const result = from({ keyboard: 'buttons', buttons: { button: inputs } });
assert.deepEqual(
	result.payload.buttons.map((r: any[]) => r.map((b) => b.type)),
	[['link', 'request_contact', 'request_geo_location'], ['callback', 'message', 'clipboard'], ['open_app']],
);
assert.deepEqual(result.payload.buttons[2][0], {
	type: 'open_app',
	text: 'Open',
	web_app: 'demo',
	contact_id: 17,
});
for (const keyboardJson of [result, JSON.stringify(result.payload), result.payload.buttons]) {
	assert.deepEqual(from({ keyboard: 'json', keyboardJson }), result);
}
const prefix = 'https://example.org/';
for (const url of ['https://', 'http:// ', 'https://bad host/x', 'mailto:user', prefix + 'a'.repeat(2049 - prefix.length)]) {
	const link = { type: 'link', text: 'Site', url };
	assert.throws(() => from({ keyboard: 'buttons', buttons: { button: [link] } }), /URL/);
	assert.throws(() => from({ keyboard: 'json', keyboardJson: [[link]] }), /URL/);
}
for (const url of [' '.repeat(2048) + prefix, '  http://example.org/a?b=2#part ', prefix + 'x'.repeat(2048 - prefix.length)]) {
	const link = Object.freeze({ type: 'link', text: 'Site', url, extension: true });
	const ui = from({ keyboard: 'buttons', buttons: { button: [link] } }).payload.buttons[0][0];
	const json = from({ keyboard: 'json', keyboardJson: [[link]] }).payload.buttons[0][0];
	assert.equal(ui.url, url.trim());
	assert.deepEqual(json, { ...link, url: ui.url });
	assert.equal(link.url, url);
}
const validJsonButton = { type: 'callback', text: 'x'.repeat(127) + ' ', payload: 'ok', extra: 'preserved' };
assert.deepEqual(from({ keyboard: 'json', keyboardJson: [[validJsonButton]] }).payload.buttons[0][0], validJsonButton);
assert.throws(
	() => from({ keyboard: 'json', keyboardJson: [[{ ...validJsonButton, text: 'x'.repeat(128) + ' ' }]] }),
	(e: any) => e.name === 'NodeOperationError',
);
assert.equal(from({ keyboard: 'buttons', buttons: { button: [{ type: 'message', text: '  OK  ' }] } }).payload.buttons[0][0].text, 'OK');
for (const keyboardJson of [
	'{{',
	'[[]]',
	[[null]],
	[[{ type: 'callback', text: 'A' }]],
	[[{ type: 'link', text: 'x', url: 'bad' }]],
	[Array(4).fill(inputs[1])],
	[Array(8).fill(inputs[2])],
	Array(31).fill([inputs[2]]),
]) {
	assert.throws(
		() => from({ keyboard: 'json', keyboardJson }),
		(e: any) => e.name === 'NodeOperationError',
	);
}
const first = 'я'.repeat(3010) + '\n\n';
const all = first + 'ё'.repeat(1060);
assert.deepEqual(splitMessageText(all), [first, 'ё'.repeat(1060)]);
console.log('Seven button types, JSON validation and paragraph boundaries passed');
