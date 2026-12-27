const assert = require('node:assert/strict');
const { Max } = require('../../dist/nodes/Max/Max.node.js');
const { NodeHelpers } = require('n8n-workflow');
const description = new Max().description;
const props = description.properties;
function field(name: string) {
	return props.find((p: any) => p.name === name && p.displayOptions?.show?.resource?.includes('message'));
}
assert.deepEqual(
	field('keyboard').options.map((o: any) => o.value),
	['none', 'buttons', 'json'],
);
assert.equal(field('buttons').options[0].values.find((p: any) => p.name === 'type').options.length, 7);
assert.equal(field('attachments').options[0].values.find((p: any) => p.name === 'source').options.length, 5);
assert.deepEqual(
	field('attachmentsMode').options.map((o: any) => o.value),
	['keep', 'replace', 'remove'],
);
assert.ok(field('format').options.some((o: any) => o.value === 'plain'));
assert.equal(field('format').default, 'markdown');
assert.equal(field('updateMessage').default, true);
assert.equal(field('additionalFields').options.find((p: any) => p.name === 'splitLongText').default, false);
assert.match(field('text').hint, /Split Long Text/);
for (const supplied of [undefined, false, true]) {
	const additionalFields = supplied === undefined ? {} : { splitLongText: supplied };
	const parameters = { resource: 'message', operation: 'send', additionalFields };
	const node = { name: 'MAX', type: 'max', typeVersion: 1, parameters };
	const resolved = NodeHelpers.getNodeParameters(props, parameters, true, false, node, description);
	assert.equal(resolved.additionalFields?.splitLongText === true, supplied === true);
}
for (const operation of ['send', 'edit', 'answerCallback']) {
	const params = {
		resource: 'message',
		operation,
		keyboard: 'buttons',
		buttons: { button: [{ type: 'message', text: 'OK', row: 2 }] },
		attachmentsMode: 'replace',
		attachments: { attachment: [{ source: 'url', url: 'https://example.org/picture' }] },
	};
	const node = { name: 'MAX Bridge', type: 'max', typeVersion: 1, parameters: params };
	const resolved = NodeHelpers.getNodeParameters(props, params, true, false, node, description);
	assert.equal(resolved.attachments.attachment[0].source, 'url');
	assert.equal(resolved.buttons.button[0].text, 'OK');
}
for (const operation of ['send', 'edit', 'answerCallback']) {
	for (const flag of [{}, { updateMessage: true }, { updateMessage: false }]) {
		const params = {
			resource: 'message', operation, ...flag,
			text: 'Keep this', format: 'html', additionalFields: { notify: false },
			attachmentsMode: 'replace', keyboard: 'buttons',
			buttons: { button: [{ type: 'message', text: 'OK', row: 1 }] },
			attachments: { attachment: [{ source: 'url', url: 'https://example.org/test.png' }] },
		};
		const node = { name: 'MAX Bridge', type: 'max', typeVersion: 1, parameters: params };
		const resolved = NodeHelpers.getNodeParameters(props, params, true, false, node, description);
		const hidden = operation === 'answerCallback' && flag.updateMessage === false;
		for (const key of ['text', 'format', 'additionalFields', 'keyboard'] as const) {
			assert.deepEqual(resolved[key], hidden ? undefined : params[key], operation + ': ' + key);
		}
		assert.equal(resolved.buttons?.button[0].text, hidden ? undefined : 'OK');
		assert.equal(resolved.attachments?.attachment[0].source, hidden ? undefined : 'url');
	}
}
console.log('n8n message fields for send, edit and callbacks passed');
