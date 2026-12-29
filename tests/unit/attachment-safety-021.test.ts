const { test } = require('node:test');
const assert = require('node:assert/strict');
const { NodeHelpers } = require('n8n-workflow');
const { Max } = require('../../dist/nodes/Max/Max.node.js');
const node = new Max();
const image = { type: 'image', payload: { token: 'image' } };
const file = { type: 'file', payload: { token: 'file' } };
const chat = { chat_id: -5, title: 'Chat', participants: {}, pinned_message: {}, custom: 1 };
function fixture(typeVersion: number, values: Record<string, unknown>, tool = false) {
	const name = tool ? 'maxTool' : 'max';
	const parameters = { resource: 'message', text: 'test', chatId: '-5', recipientType: 'chat',
		messageId: 'mid.1', callbackId: 'cb', updateMessage: true, ...values };
	const info = { name: 'MAX', typeVersion, type: 'n8n-nodes-maxbridge.' + name, parameters };
	const requests: any[] = [];
	const context = {
		getCredentials: async () => ({}),
		getNode: () => info,
		getInputData: () => [{ json: {} }],
		getNodeParameter: (name: string, _i: number, fallback: unknown) => parameters[name] ?? fallback,
		continueOnFail: () => false,
		helpers: { httpRequestWithAuthentication: async (_auth: string, req: any) => {
			requests.push(req);
			return values.resource === 'chat' ? chat : { success: true };
		} },
	};
	return {
		run: () => node.execute.call(context), requests,
		resolved: () => NodeHelpers.getNodeParameters(node.description.properties, parameters,
			true, false, info, { ...node.description, name }),
	};
}

test('the editor offers action v2 and still loads v1', () => {
	assert.deepEqual(node.description.version, [1, 2]);
	assert.equal(node.description.defaultVersion, 2);
});
for (const operation of ['edit', 'answerCallback']) {
	for (const typeVersion of [1, 2]) {
		test(operation + ' v' + typeVersion + ' preserves the intended meaning of Keep, Replace and Remove', async () => {
			for (const attachmentsMode of ['keep', 'remove', 'replace']) {
				for (const list of [[], [image]]) {
					const f = fixture(typeVersion, { operation, attachmentsMode,
						additionalFields: { attachmentsJson: JSON.stringify(list) } });
					if (attachmentsMode === 'replace' && !list.length) {
						await assert.rejects(f.run(), /Remove All/);
						assert.equal(f.requests.length, 0);
						continue;
					}
					await f.run();
					const body = f.requests[0].body;
					const message = operation === 'edit' ? body : body.message;
					const retain = typeVersion === 2 && attachmentsMode === 'keep';
					assert.equal(Object.hasOwn(message, 'attachments'), !retain);
					assert.deepEqual(message.attachments, retain ? undefined : attachmentsMode === 'remove' ? [] : list);
				}
			}
		});
	}
}
for (const operation of ['send', 'edit', 'answerCallback']) {
	test(operation + ' keeps the old JSON contract and validates new JSON before HTTP', async () => {
		for (const [version, mode] of [[1, 'keep'], [1, 'replace'], [2, 'replace']] as const) {
			for (const list of [Array(13).fill(image), [image, file], [image, { type: 'sticker' }]]) {
				const f = fixture(version, { operation, attachmentsMode: mode,
					additionalFields: { attachmentsJson: list } });
				if (version === 1 && (list[1].type === 'file' ||
					(list.length === 13 && operation !== 'send' && mode === 'keep'))) {
					await f.run();
					assert.equal(f.requests.length, 1);
					continue;
				}
				await assert.rejects(f.run(), /12 attachments|grouped|sticker/);
				assert.equal(f.requests.length, 0);
			}
			const valid = fixture(version, { operation, attachmentsMode: mode,
				additionalFields: { attachmentsJson: Array(12).fill(image) } });
			await valid.run();
			assert.equal(valid.requests.length, 1);
		}
	});
}
test('Update returns the full chat by default and only selected fields on request', async () => {
	for (const version of [1, 2]) {
		for (const tool of [false, true]) {
			const params = { resource: 'chat', operation: 'update', updateFields: { title: 'Chat' } };
			const run = async (fields: any) => (await fixture(version, { ...params, ...fields }, tool).run())[0][0].json;
			assert.deepEqual(await run({}), chat);
			assert.deepEqual(await run({ simplify: false }), chat);
			if (version === 1) {
				assert.deepEqual(await run({ simplify: true }), chat);
				assert.deepEqual(await run({ simplify: 'selectedFields', selectedFields: ['title'] }), chat);
				continue;
			}
			assert.deepEqual(await run({ simplify: true }), { chat_id: -5, title: 'Chat' });
			if (tool) assert.deepEqual(await run({ simplify: 'selectedFields', selectedFields: ['title'] }),
				{ chat_id: -5, title: 'Chat' });
		}
	}
});

test('n8n resolves JSON for Send, old edits and explicit Replace only', () => {
	for (const version of [1, 2]) {
		for (const operation of ['send', 'edit', 'answerCallback']) {
			for (const attachmentsMode of ['keep', 'replace', 'remove']) {
				const values = { operation, attachmentsMode, additionalFields: { attachmentsJson: '[]', notify: false } };
				const params = fixture(version, values).resolved();
				const showJson = version === 1 || operation === 'send' || attachmentsMode === 'replace';
				assert.equal(params.additionalFields.attachmentsJson, showJson ? '[]' : undefined,
					[version, operation, attachmentsMode].join(' '));
				assert.equal(params.additionalFields.notify, false);
			}
		}
	}
});

for (const operation of ['send', 'edit', 'answerCallback']) {
	test(operation + ' v2 rejects two JSON keyboards before HTTP and preserves v1', async () => {
		const keyboard = { type: 'inline_keyboard', payload: {
			buttons: [[{ type: 'callback', text: 'OK', payload: 'ok' }]],
		} };
		const values = { operation, attachmentsMode: 'replace',
			additionalFields: { attachmentsJson: JSON.stringify([keyboard, image, keyboard]) } };
		const current = fixture(2, values);
		await assert.rejects(current.run(), /one inline keyboard/);
		assert.equal(current.requests.length, 0);

		const old = fixture(1, values);
		await old.run();
		const body = old.requests[0].body;
		assert.deepEqual((body.message ?? body).attachments, [keyboard, image, keyboard]);

		const valid = fixture(2, { ...values,
			additionalFields: { attachmentsJson: JSON.stringify([image, keyboard]) } });
		await valid.run();
		assert.equal(valid.requests.length, 1);
	});
}
