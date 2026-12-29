const assert = require('node:assert/strict');
const { test } = require('node:test');
const { NodeHelpers } = require('n8n-workflow');
const { Max } = require('../../dist/nodes/Max/Max.node.js');

const description = new Max().description;
function params(values, version, tool = false) {
	const name = tool ? 'maxTool' : 'max';
	const node = { name: 'MAX', type: 'n8n-nodes-maxbridge.' + name, typeVersion: version, parameters: values };
	return NodeHelpers.getNodeParameters(description.properties, values, true, false, node, { ...description, name });
}

test('24 operations have descriptions and article-free action labels', () => {
	const operations = description.properties.filter(p => p.name === 'operation').flatMap(p => p.options);
	assert.equal(operations.length, 24);
	for (const operation of operations) {
		assert.ok(operation.description, operation.name);
		assert.doesNotMatch(operation.action, /\b(?:a|an|the)\b/i, operation.name);
	}
});

test('Attachment Type remains available in version 1 but is hidden for version 2 Upload Binary', () => {
	for (const version of [1, 2]) {
		for (const operation of ['getUploadUrl', 'uploadAndReturnAttachment', 'uploadBinary']) {
			const values = { resource: 'upload', operation, attachmentType: 'video' };
			assert.equal(params(values, version).attachmentType, version === 2 && operation === 'uploadBinary' ? undefined : 'video', `${version} ${operation}`);
		}
	}
});

test('Chat Update exposes output controls without changing the old full-response default', () => {
	for (const version of [1, 2]) {
		for (const tool of [false, true]) {
			const base = { resource: 'chat', operation: 'update', chatId: '-42' };
			if (version === 1) {
				assert.equal(params({ ...base, simplify: true }, version, tool).simplify, undefined);
				continue;
			}
			assert.equal(params(base, version, tool).simplify, false);
			assert.equal(params({ ...base, simplify: true }, version, tool).simplify, true);
			assert.equal(params({ ...base, simplify: false }, version, tool).simplify, false);
			if (tool) assert.deepEqual(params({ ...base, simplify: 'selectedFields', selectedFields: ['title'] }, version, tool).selectedFields, ['title']);
		}
	}
	const output = description.properties.find(p => p.displayName === 'Output' && p.displayOptions.show.resource.includes('chat') && p.displayOptions.show.operation.includes('update'));
	assert.deepEqual(output.options.map(o => o.name).sort(), ['Raw', 'Selected Fields', 'Simplified']);
});

test('self-hosted n8n 3 notice is bilingual and does not add workflow settings', () => {
	const { MaxTrigger } = require('../../dist/nodes/MaxTrigger/MaxTrigger.node.js');
	for (const desc of [description, new MaxTrigger().description]) {
		const notices = desc.properties.filter(p => p.type === 'notice' && p.name === 'migrationNotice');
		assert.equal(notices.length, 1);
		assert.equal(desc.documentationUrl, 'https://github.com/maxshafransky-a11y/n8n-nodes-maxbridge#readme');
		const [notice] = notices;
		assert.equal(notice.displayOptions, undefined);
		const plain = notice.displayName.replace(/<[^>]+>/g, '');
		assert.ok(plain.length <= 210);
		assert.match(plain, /Docs/);
		assert.match(plain, /Allow(s)? all unverified packages/i);
		assert.match(plain, /Разрешают все непроверенные пакеты/i);
		assert.match(plain, /\sN8N_COMMUNITY_PACKAGES_ENABLED=true\s+N8N_UNVERIFIED_PACKAGES_ENABLED=true(\s|$)/);
		assert.match(notice.displayName, /n8n 3/);
		assert.match(notice.displayName, /server/i);
		assert.match(notice.displayName, /сервер/i);
		assert.match(notice.displayName, /N8N_COMMUNITY_PACKAGES_ENABLED=true/);
		assert.match(notice.displayName, /N8N_UNVERIFIED_PACKAGES_ENABLED=true/);
		for (const typeVersion of [1, 2]) {
			const node = { name: desc.displayName, type: desc.name, typeVersion, parameters: {} };
			const resolved = NodeHelpers.getNodeParameters(desc.properties, {}, true, false, node, desc);
			assert.equal(resolved[notice.name], '');
			const saved = NodeHelpers.getNodeParameters(desc.properties, resolved, false, false, node, desc);
			assert.equal(Object.hasOwn(saved ?? {}, notice.name), false);
		}
	}
});
