const assert = require('node:assert/strict');
const { test } = require('node:test');
const { NodeHelpers } = require('n8n-workflow');
const { Max } = require('../../dist/nodes/Max/Max.node.js');
const { executeAdditionalResource } = require('../../dist/nodes/Max/actions/resources.js');

const description = new Max().description;
const props = description.properties;
const targets = [
	['bot', 'getInfo', 'user_id', 'username', 'avatar_url'],
	['chat', 'get', 'chat_id', 'title', 'icon'],
	...['getMembership', 'getAdmins', 'getMembers'].map(op => ['chat', op, 'user_id', 'first_name', 'last_access_time']),
];
function parameters(values, tool) {
	const name = tool ? 'maxTool' : 'max';
	const node = { name: 'MAX', type: 'n8n-nodes-maxbridge.' + name, typeVersion: 1, parameters: values };
	return NodeHelpers.getNodeParameters(props, values, true, false, node, { ...description, name });
}

test('Output is tool-only and keeps old Simplify values for chat, member and bot reads', () => {
	for (const [resource, operation, , , field] of targets) {
		const values = { resource, operation };
		const output = props.find(p => p.displayName === 'Output' && p.displayOptions.show.resource.includes(resource)
			&& p.displayOptions.show.operation.includes(operation));
		assert.ok(output, operation);
		assert.deepEqual(output.displayOptions.show['@tool'], [true]);
		assert.deepEqual(output.options.map(o => o.name).sort(), ['Raw', 'Selected Fields', 'Simplified']);
		for (const tool of [false, true]) {
			for (const simplify of [true, false, undefined]) {
				const p = parameters(simplify === undefined ? values : { ...values, simplify }, tool);
				assert.equal(p.simplify, simplify ?? true);
				assert.equal(p.selectedFields, undefined);
			}
			const p = parameters({ ...values, simplify: 'selectedFields', selectedFields: [field] }, tool);
			assert.deepEqual(p.selectedFields, tool ? [field] : undefined);
		}
	}
	const send = parameters({ resource: 'message', operation: 'send' }, true);
	assert.equal(send.simplify, undefined);
	assert.equal(send.selectedFields, undefined);
});

test('Output keeps resource identifiers, filters each member and leaves raw responses untouched', async () => {
	for (const [resource, operation, id, standard, optional] of targets) {
		const many = operation === 'getMembers' || operation === 'getAdmins';
		const rows = Array.from({ length: many ? 2 : 1 }, (_, i) =>
			Object.freeze({ [id]: 10 + i, [standard]: 'standard', [optional]: 'extra', unrelated: 'private' }));
		for (const [simplify, fields, keys] of [
			[true, [], [id, standard]], [false, [], [id, standard, optional, 'unrelated']],
			['selectedFields', [optional, 'unrelated'], [id, optional]], ['selectedFields', [], [id]],
		]) {
			const p = parameters({ resource, operation, simplify, selectedFields: fields, chatId: '-42' }, true);
			const result = await executeAdditionalResource({
				getInputData: () => [{ json: {} }],
				getNode: () => ({ type: 'n8n-nodes-maxbridge.maxTool', typeVersion: 1 }),
				getNodeParameter: (key, i, fallback) => Object.hasOwn(p, key) ? p[key] : fallback,
				continueOnFail: () => false,
				helpers: { httpRequestWithAuthentication: async () => many ? { members: rows } : rows[0] },
			}, {}, resource);
			assert.deepEqual(result.map(item => item.json), rows.map(row =>
				Object.fromEntries(keys.map(key => [key, row[key]]))), operation);
			assert.ok(result.every(item => item.pairedItem.item === 0));
		}
	}
});
