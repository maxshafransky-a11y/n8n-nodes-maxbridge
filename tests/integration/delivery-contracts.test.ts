const assert = require('node:assert/strict');
const { test } = require('node:test');
const { Max } = require('../../dist/nodes/Max/Max.node');
const node = new Max();

function fixture(params: any, keep = false) {
	const fields: string[] = [];
	const calls: string[] = [];
	const binary = Object.freeze({ data: { mimeType: 'video/mp4' }, target: { mimeType: 'video/mp4' }, ' target ': { mimeType: 'video/mp4' } });
	const responses: any[] = [];
	const helpers = {
		assertBinaryData: (_: number, name: keyof typeof binary) => binary[name],
		getBinaryDataBuffer: async (_: number, name: string) => { fields.push(name); return Buffer.from('test'); },
		httpRequest: async (): Promise<any> => ({ success: true }),
		httpRequestWithAuthentication: async (_: string, o: any) => {
			calls.push(o.url);
			if (o.url === '/uploads') return { url: 'https://files.invalid', token: 'slot' };
			if (responses.length) return responses.shift();
			return { message: { body: { mid: 'posted' } } };
		},
	};
	const values: any = {
		resource: 'message', operation: 'send', recipientType: 'chat', chatId: '-42', text: 'Test',
		messageId: 'mid', callbackId: 'id', updateMessage: true, attachmentsMode: 'replace',
		additionalFields: { requireFile: true }, ...params,
	};
	const ctx = {
		getNode: () => ({ name: 'MAX', typeVersion: 1 }), getCredentials: async () => ({}),
		getInputData: () => [{ json: {}, binary }], continueOnFail: () => keep,
		getNodeParameter: (name: string, _: number, fallback: unknown) => Object.hasOwn(values, name) ? values[name] : fallback,
		helpers,
	};
	return { fields, calls, helpers, responses, run: async () => (await node.execute.call(ctx))[0][0].json };
}

for (const [resource, operation, key] of [['message', 'getAll', 'messages'], ['chat', 'getMembers', 'members']]) {
	test(operation + ' checks Limit per item before requesting a page', async () => {
		for (const limit of ['abc', '', ' ', null, false, true, [], [2], {}, 0, -1, 1.5, '1.2', NaN, Infinity, '9007199254740993']) {
			const f = fixture({ resource, operation, limit });
			await assert.rejects(f.run(), /Limit must be a positive integer/);
			assert.deepEqual(f.calls, []);
			const keep = fixture({ resource, operation, limit }, true);
			assert.match((await keep.run()).error, /Limit must be a positive integer/);
			assert.deepEqual(keep.calls, []);
		}
		for (const fields of [{}, { limit: 2 }, { limit: ' 2 ' }, { returnAll: true, limit: null }]) {
			const f = fixture({ resource, operation, ...fields });
			f.responses.push({ [key]: [{ user_id: 45, timestamp: 1700000000000 }] });
			assert.equal((await f.run()).user_id, 45);
			assert.equal(f.calls.length, 1);
		}
	});
}

for (const [resource, field] of [['message', 'messageId'], ['video', 'videoId']]) {
	test('invalid expression values cannot become literal IDs for ' + resource, async () => {
		for (const value of [null, undefined, false, {}, ['id'], Infinity, NaN]) {
			const f = fixture({ resource, operation: 'get', [field]: value });
			await assert.rejects(f.run(), /required/i);
			assert.deepEqual(f.calls, []);
		}
		for (const value of [42, 'abc']) {
			const f = fixture({ resource, operation: 'get', [field]: value });
			await f.run();
			assert.equal(f.calls.length, 1);
		}
	});
}

const file = (binaryPropertyName: unknown) => ({ attachment: [{ source: 'binary', binaryPropertyName, mediaType: 'video' }] });
for (const operation of ['send', 'edit', 'answerCallback']) {
	test(operation + ' rejects empty explicit file selection before upload', async () => {
		for (const field of ['', ' ', null, undefined, 0]) {
			const t = fixture({ operation, attachments: file(field) }, true);
			const result = await t.run();
			assert.deepEqual(t.fields, []);
			assert.deepEqual(t.calls, []);
			assert.match(result.error, /Input Binary Field/);
		}
		for (const field of ['target', 'data', ' target ']) {
			const t = fixture({ operation, attachments: file(field) });
			await t.run();
			assert.deepEqual(t.fields, [field]);
		}
	});
}

for (const operation of ['send', 'edit', 'answerCallback', 'uploadBinary', 'uploadAndReturnAttachment']) {
	test(operation + ' stops after multipart refusal', async () => {
		for (const success of ['false', false]) for (const keep of [true, false]) {
			const refusal = { success, token: 'unused' };
			const json = JSON.stringify(refusal);
			for (const body of [refusal, json, Buffer.from(json)]) {
				const t = fixture(operation.startsWith('upload') ? {
					resource: 'upload', operation, attachmentType: 'video', binaryProperty: 'target', uploadUrl: 'https://files.invalid',
				} : { operation, attachments: file('target') }, keep);
				t.helpers.httpRequest = async () => body;
				if (keep) assert.match((await t.run()).error, /upload failed/i);
				else await assert.rejects(t.run(), /upload failed/i);
				assert.deepEqual(t.calls, operation === 'uploadBinary' ? [] : ['/uploads']);
			}
		}
	});
}

test('split Send stops at the first unconfirmed part and lists only confirmed IDs', async () => {
	for (const reply of [{}, null, undefined, '', { message: { body: { mid: '  ' } } }]) {
		const t = fixture({ text: 'x'.repeat(4001), additionalFields: { splitLongText: true } }, true);
		t.responses.push(reply);
		const result = await t.run();
		assert.equal(t.calls.length, 1);
		assert.match(result.error, /confirm.*part 1/i);
		assert.doesNotMatch(result.error, /already sent/i);
	}
	const partial = fixture({ text: 'x'.repeat(8001), additionalFields: { splitLongText: true } });
	partial.responses.push({ message: { body: { mid: 'm.1' } } }, {});
	await assert.rejects(partial.run(), /confirm.*part 2.*m\.1/i);
	assert.equal(partial.calls.length, 2);
	const single = fixture({ additionalFields: {} });
	single.responses.push({});
	await single.run();
	assert.equal(single.calls.length, 1);
});

test('button validation identifies the position without echoing the label', async () => {
	const label = 'fixture-private';
	for (const button of [
		{ type: 'callback', text: label },
		{ type: 'callback', text: label.repeat(10), payload: 'ok' },
		{ type: 'clipboard', text: label, payload: 'a'.repeat(1025) },
		{ type: label, text: 'unknown' },
	]) {
		for (const values of [{ keyboard: 'buttons', buttons: { button: [button] } }, { keyboard: 'json', keyboardJson: [[button]] }]) {
			const ctx = fixture(values, true);
			const result = await ctx.run();
			assert.doesNotMatch(result.error, /fixture-private/);
			assert.match(result.error, /row 1.*button 1/i);
			assert.deepEqual(ctx.calls, []);
		}
	}
});

test('HTTP failures expose only status and safe field hints', async () => {
	const { NodeApiError } = require('n8n-workflow');
	for (const message of ['Bad chat_id', 'Bad chat_id with private-marker', 'private-marker']) {
		const raw = { response: { status: 400, data: { message, code: 'private-marker' } } };
		for (const err of [
			raw,
			Object.assign(new Error('private-marker'), raw),
			new NodeApiError({ name: 'Max' }, raw, { httpCode: '400' }),
		]) {
			for (const keep of [true, false]) {
				const t = fixture({ additionalFields: {} }, keep);
				t.helpers.httpRequestWithAuthentication = async () => { throw err; };
				let summary: string;
				if (keep) summary = (await t.run()).error;
				else {
					const failure = await t.run().catch((e: Error) => e);
					assert.ok(failure instanceof NodeApiError);
					assert.doesNotMatch(JSON.stringify(failure), /private-marker/);
					summary = failure.message;
				}
				assert.doesNotMatch(summary, /private-marker/);
				assert.match(summary, /400/);
				assert.equal(summary.includes('Bad chat_id'), message === 'Bad chat_id');
			}
		}
	}
});
