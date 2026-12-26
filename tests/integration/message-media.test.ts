const assert = require('node:assert/strict');
const { executeMessageResource } = require('../../dist/nodes/Max/actions/message.js');
const { executeUploadResource } = require('../../dist/nodes/Max/actions/upload.js');
const { NodeHelpers, NodeOperationError } = require('n8n-workflow');
const { Max } = require('../../dist/nodes/Max/Max.node.js');
const calls: any[] = [];
let params: any;
let binary: any;
let uploadResponse: any = '<retval>1</retval>';
let binaryCalls = 0;
let itemParams: any[] | undefined;
let retryOnFail = false;
let failAt = 0;
let sentAt: number[] = [];
const ctx = {
	getNode: () => ({ name: 'MAX', retryOnFail }),
	getInputData: () => (itemParams ?? [params]).map(() => Object.freeze({ json: Object.freeze({}) })),
	continueOnFail: () => false,
	getNodeParameter: (k: string, i: number, d: any) => (itemParams?.[i] ?? params)[k] ?? d,
	helpers: {
		assertBinaryData: () => ({ mimeType: 'video/mp4', fileName: 'v.mp4' }),
		getBinaryDataBuffer: async () => Buffer.from('content'),
		httpRequest: async (o: any) => {
			binary = o;
			binaryCalls++;
			return uploadResponse;
		},
		httpRequestWithAuthentication: async (_: string, o: any) => {
			calls.push(o);
            if ((o.url === '/messages' && o.method === 'POST') || o.url === '/answers') sentAt.push(Date.now());
            if (calls.length === failAt) throw new Error('simulated failure');
			if (o.url === '/uploads') return { url: 'https://slot.example/', token: 'media' };
			if (o.url === '/messages' && o.method === 'POST')
				return { message: { body: { mid: 'id' + calls.length } } };
			return { success: true };
		},
	},
};
const image = { source: 'url', url: 'https://images.example/x' };
const video = { source: 'binary', binaryPropertyName: 'data', mediaType: 'auto', fileName: 'clip.mp4' };
const key = { keyboard: 'buttons', buttons: { button: [{ type: 'message', text: 'Send' }] } };
const token = { source: 'token', tokenType: 'image', fileRef: 'abc' };
async function run(fields: any) {
	params = {
		operation: 'send',
		recipientType: 'chat',
		chatId: '-123',
		messageId: 'mid',
		callbackId: 'key',
		...fields,
	};
	calls.length = 0;
	sentAt = [];
	return (await executeMessageResource(ctx, {}))[0].json;
}
async function check() {
	{
		const buttons = { type: 'inline_keyboard', payload: { buttons: [[{ type: 'callback', text: 'OK', payload: 'ok' }]] } };
		const file = { type: 'file', payload: { token: 'fixture' } };
		const original = [file, buttons];
		await run({ text: 'x'.repeat(4001), additionalFields: { splitLongText: true, attachmentsJson: original } });
		assert.equal(calls.length, 2);
		// Legacy Attachments JSON keeps the original keyboard with the media on part one.
		assert.deepEqual(calls[0].body.attachments, [file, buttons]);
		assert.equal(calls[1].body.attachments, undefined);
		assert.deepEqual(original, [file, buttons]);
		await run({ text: 'short', additionalFields: { splitLongText: true, attachmentsJson: [buttons, file] } });
		assert.deepEqual(calls[0].body.attachments, [buttons, file]);
	}
	const description = new Max().description;
	for (const operation of ['send', 'edit', 'answerCallback']) {
		const values = { resource: 'message', operation, updateMessage: true, additionalFields: { requireFile: true } };
		const node = { name: 'MAX', type: 'max', typeVersion: 1, parameters: values };
		const resolved = NodeHelpers.getNodeParameters(description.properties, values, true, false, node, description);
		assert.equal(resolved.additionalFields?.requireFile, operation === 'send' ? true : undefined);
	}
	const sendOptions = description.properties.find((p: any) => p.name === 'additionalFields' && p.displayOptions?.show?.operation?.includes('send')).options;
	assert.equal(sendOptions.find((p: any) => p.name === 'requireFile').default, false);
	const lostValues = { resource: 'message', operation: 'send', recipientType: 'chat', chatId: '1', text: 'hello', attachments: '={{ $json.foo }}', additionalFields: { requireFile: true } };
	const lostNode = { name: 'MAX', type: 'max', typeVersion: 1, parameters: lostValues };
	const lost = NodeHelpers.getNodeParameters(description.properties, lostValues, true, false, lostNode, description);
	assert.deepEqual(lost.attachments, {});
	await assert.rejects(run(lost), (e: any) => e instanceof NodeOperationError && /file/i.test(e.message));
	assert.equal(calls.length, 0);
	const sendAttachments = description.properties.find((p: any) => p.name === 'attachments' && p.displayOptions?.show?.operation?.includes('send'));
	assert.match(sendAttachments.options[0].values.find((p: any) => p.name === 'binaryPropertyName').hint, /expression/i);
	for (const extra of [
		{ attachments: {} },
		{ ...key, attachments: {} },
		{ attachments: { attachment: [{ source: 'sticker', code: 'ok' }] } },
		{ attachments: { attachment: [{ source: 'location', latitude: 1, longitude: 2 }] } },
		{ additionalFields: { requireFile: true, attachmentsJson: '[{"type":"file","payload":{}}]' } },
	]) {
		await assert.rejects(run({ text: 'x'.repeat(4001), ...extra, additionalFields: { requireFile: true, ...extra.additionalFields } }), (e: any) => e instanceof NodeOperationError && /file/i.test(e.message));
		assert.equal(calls.length, 0);
	}
	await assert.rejects(run({ text: 'hello', attachments: { attachment: [{}] }, additionalFields: { requireFile: true } }), NodeOperationError);
	assert.equal(calls.length, 0);
	for (const operation of ['edit', 'answerCallback']) {
		await run({ operation, text: 'hello', additionalFields: { requireFile: true } });
		assert.equal(calls.length, 1);
	}
	await run({ text: 'hello', attachments: {} });
	assert.equal(calls.length, 1);
	params = { operation: 'uploadAndReturnAttachment', attachmentType: 'image', binaryProperty: 'data' };
	calls.length = 0;
	const uploadContext = { ...ctx, helpers: { ...ctx.helpers, httpRequest: async () => JSON.stringify({ photos: { hash: { token: 'photo-token' } } }) } };
	const uploadedImage = (await executeUploadResource(uploadContext, {}))[0].json.attachment;
	assert.deepEqual(uploadedImage, { type: 'image', payload: { photos: { hash: { token: 'photo-token' } } } });
	await run({ text: 'hello', additionalFields: { requireFile: true, attachmentsJson: JSON.stringify([uploadedImage]) } });
	assert.deepEqual(calls[0].body.attachments, [uploadedImage]);
	for (const photos of [{}, [], { hash: {} }, { hash: { token: '  ' } }, { hash: { token: 123 } }, { hash: null }, { hash: 'token' }, { ' ': { token: 'token' } }, { good: { token: 'token' }, bad: {} }]) {
		await assert.rejects(run({ text: 'hello', additionalFields: { requireFile: true, attachmentsJson: JSON.stringify([{ type: 'image', payload: { photos } }]) } }), (e: any) => e instanceof NodeOperationError && /file/i.test(e.message));
		assert.equal(calls.length, 0);
	}
	await assert.rejects(run({ text: 'hello', additionalFields: { requireFile: true, attachmentsJson: JSON.stringify([{ type: 'file', payload: uploadedImage.payload }]) } }), (e: any) => e instanceof NodeOperationError && /file/i.test(e.message));
	assert.equal(calls.length, 0);
	await run({ text: 'hello', additionalFields: { attachmentsJson: JSON.stringify([{ type: 'image', payload: { photos: {} } }]) } });
	assert.equal(calls.length, 1);
	const binaryImage = { source: 'binary', binaryPropertyName: 'data', mediaType: 'image' };
	for (const photos of [null, false, '', {}, [], { hash: {} }, { hash: { token: ' ' } }, { good: { token: 'ok' }, bad: {} }]) {
		uploadResponse = JSON.stringify({ photos, token: 'backup-media' });
		for (const extra of [[], [image]]) {
			binaryCalls = 0;
			await assert.rejects(run({ text: 'hello', attachments: { attachment: [binaryImage, ...extra] }, additionalFields: { requireFile: true } }), (e: any) => e instanceof NodeOperationError && /file/i.test(e.message));
			assert.equal(binaryCalls, 1);
			assert.deepEqual(calls.map(c => c.url), ['/uploads']);
		}
	}
	uploadResponse = JSON.stringify({ photos: { hash: { token: 'photo-token' } } });
	await run({ text: 'hello', attachments: { attachment: [binaryImage] }, additionalFields: { requireFile: true } });
	assert.deepEqual(calls.map(c => c.url), ['/uploads', '/messages']);
	assert.deepEqual(calls[1].body.attachments, [{ type: 'image', payload: { photos: { hash: { token: 'photo-token' } } } }]);
	uploadResponse = JSON.stringify({ photos: {} });
	await run({ text: 'hello', attachments: { attachment: [binaryImage] } });
	assert.deepEqual(calls.map(c => c.url), ['/uploads', '/messages']);
	await assert.rejects(run({ text: 'hello', additionalFields: { requireFile: true, binaryProperty: 'data', binaryType: 'image' } }), (e: any) => e instanceof NodeOperationError && /file/i.test(e.message));
	assert.deepEqual(calls.map(c => c.url), ['/uploads']);
	uploadResponse = '<retval>1</retval>';
	for (const attachments of [
		[{ type: 'image', payload: { photos: {} } }, { type: 'image', payload: { token: 'ok' } }],
		[{ type: 'image', payload: { photos: {}, token: 'ok' } }],
	]) {
		await assert.rejects(run({ text: 'hello', additionalFields: { requireFile: true, attachmentsJson: JSON.stringify(attachments) } }), (e: any) => e instanceof NodeOperationError && /file/i.test(e.message));
		assert.equal(calls.length, 0);
	}
	for (const extra of [
		{ attachments: { attachment: [image] } },
		{ attachments: { attachment: [video] } },
		{ attachments: { attachment: [{ source: 'token', tokenType: 'audio', fileRef: 'abc' }] } },
		{ additionalFields: { binaryProperty: 'data' } },
		{ additionalFields: { attachmentsJson: '[{"type":"file","payload":{"token":"abc"}}]' } },
	]) {
		await run({ text: 'hello', ...extra, additionalFields: { requireFile: true, ...extra.additionalFields } });
		assert.ok(calls.some(c => c.url === '/messages'));
	}
	params = { operation: 'send', recipientType: 'chat', chatId: 'same', text: 'hello', attachments: {}, additionalFields: { requireFile: true } };
	calls.length = 0;
	const errorResult = await executeMessageResource({ ...ctx, continueOnFail: () => true }, {});
	assert.match(errorResult[0].json.error, /file/i);
	assert.deepEqual(errorResult[0].pairedItem, { item: 0 });
	assert.equal(calls.length, 0);

	const result = await run({
		...key,
		text: 'plain',
		format: 'plain',
		attachments: { attachment: [image, video, token] },
	});
	assert.equal(calls.length, 2);
	assert.equal(calls[0].qs.type, 'video');
	assert.equal(binary.body.get('data').name, 'clip.mp4');
	assert.equal(calls[1].body.format, undefined);
	assert.deepEqual(
		calls[1].body.attachments.map((o: any) => o.type),
		['image', 'video', 'image', 'inline_keyboard'],
	);
	assert.deepEqual(calls[1].body.attachments[1].payload, { token: 'media' });
	assert.deepEqual(calls[1].body.attachments[2].payload, { token: 'abc' });
	assert.equal(result.messageId, 'id2');
	for (const operation of ['edit', 'answerCallback']) {
		const file = { type: 'file', payload: { token: 'file-token' } };
		const additionalFields = { attachmentsJson: JSON.stringify([file]) };
		await run({ operation, updateMessage: true, attachmentsMode: 'replace', additionalFields, ...key });
		const body = operation === 'edit' ? calls[0].body : calls[0].body.message;
		assert.equal(body.attachments.length, 2);
		assert.deepEqual(body.attachments[0], file);
		assert.equal(body.attachments[1].type, 'inline_keyboard');
	}
	const edit = await run({
		operation: 'edit',
		attachmentsMode: 'replace',
		attachments: { attachment: [{ source: 'sticker', code: 'ok' }] },
	});
	assert.equal(edit.messageId, 'mid');
	assert.deepEqual(calls[0].body.attachments, [{ type: 'sticker', payload: { code: 'ok' } }]);
	await run({ operation: 'edit', attachmentsMode: 'remove' });
	assert.deepEqual(calls[0].body, { attachments: [] });
	await run({ operation: 'edit', text: 'hello', attachmentsMode: 'keep' });
	assert.equal(calls[0].body.attachments, undefined);
	await run({ operation: 'edit', additionalFields: { attachmentsJson: '[]' } });
	assert.deepEqual(calls[0].body.attachments, []);
	const answer = await run({
		operation: 'answerCallback',
		keyboard: 'json',
		keyboardJson: '[[{"type":"request_contact","text":"Contact"}]]',
		attachmentsMode: 'replace',
		attachments: { attachment: [{ source: 'location', latitude: -12.5, longitude: 37 }] },
	});
	assert.equal(answer.callbackId, 'key');
	assert.deepEqual(calls[0].body.message.attachments[0], {
		type: 'location',
		latitude: -12.5,
		longitude: 37,
	});
	assert.equal(calls[0].body.message.attachments[1].type, 'inline_keyboard');
	await run({
		operation: 'answerCallback',
		updateMessage: false,
		text: 'skip',
		notification: 'OK',
		attachmentsMode: 'remove',
	});
	assert.deepEqual(calls[0].body, { notification: 'OK' });
	await run({ operation: 'answerCallback', text: 'legacy' });
	assert.equal(calls[0].body.message.text, 'legacy');
	// Native n8n expressions can resolve to null or undefined even with a default value.
	const file = { type: 'file', payload: { token: 'fixture-file' } };
	for (const operation of ['send', 'edit', 'answerCallback']) {
		for (const caption of [null, undefined, 0, false, {}, ['x'.repeat(4001)], '', '0']) {
			params = {
				operation, recipientType: 'chat', chatId: '-123', messageId: 'mid', callbackId: 'key',
				additionalFields: { attachmentsJson: JSON.stringify([file]), splitLongText: true },
			};
			calls.length = 0;
			await executeMessageResource({
				...ctx,
				getNode: () => ({ name: 'MAX', retryOnFail: true }),
				getNodeParameter: (k: string, i: number, d: any) => k === 'text' ? caption : ctx.getNodeParameter(k, i, d),
			}, {});
			assert.equal(calls.length, 1);
			const body = operation === 'answerCallback' ? calls[0].body.message : calls[0].body;
			assert.deepEqual(body.attachments, [file]);
			assert.equal(body.text, caption === '0' ? '0' : undefined);
			assert.equal(body.format, caption === '0' ? 'markdown' : undefined);
		}
	}
	assert.equal((await run({ operation: 'delete' })).messageId, 'mid');
	const splitEnabled = { splitLongText: true };
	for (const text of ['   ', '\t\r\n', ' '.repeat(4001)]) {
		for (const retry of [false, true]) {
			retryOnFail = retry;
			await run({ text, format: 'html', additionalFields: { ...splitEnabled, attachmentsJson: [file] } });
			assert.equal(calls.length, 1);
			assert.deepEqual(calls[0].body.attachments, [file]);
			assert.equal(calls[0].body.text, undefined);
			assert.equal(calls[0].body.format, undefined);
		}
		retryOnFail = false;
		await assert.rejects(run({ text, additionalFields: splitEnabled }), /requires text/);
		assert.equal(calls.length, 0);
	}
	await run({ text: '   ', attachments: { attachment: [video] }, additionalFields: splitEnabled });
	assert.equal(calls.length, 2);
	assert.equal(calls[1].body.attachments[0].type, 'video');
	assert.equal(calls[1].body.text, undefined);
	assert.equal(calls[1].body.format, undefined);
	await run({ text: '  0  ', format: 'html', additionalFields: splitEnabled });
	assert.equal(calls[0].body.text, '  0  ');
	assert.equal(calls[0].body.format, 'html');
	for (const text of ['а'.repeat(4001), 'я'.repeat(3999) + '🙂', '🙂'.repeat(2001), '   ']) {
		for (const additionalFields of [undefined, {}, { splitLongText: false }]) {
			for (const retry of [true, false]) {
				retryOnFail = retry;
				const result = await run({ text, format: 'markdown', additionalFields });
				assert.equal(calls.length, 1, 'Only an explicit Split Long Text may change a saved Send');
				assert.equal(calls[0].body.text, text);
				assert.equal(calls[0].body.format, 'markdown');
				assert.equal(result.messageIds, undefined);
			}
		}
	}
	const split = await run({ text: 'а'.repeat(4001), additionalFields: splitEnabled });
	assert.deepEqual(split.messageIds, ['id1', 'id2']);
	assert.equal(split.messageId, 'id2');
	const withNewline = 'я'.repeat(4000) + '\n';
	await run({ text: withNewline, additionalFields: splitEnabled, ...key });
	assert.equal(calls.length, 2);
	assert.equal(calls.map(call => call.body.text).join(''), withNewline);
	assert.ok(calls.every(call => call.body.text.trim()));
	assert.equal(calls[1].body.attachments[0].type, 'inline_keyboard');
	const beforeSplit = binaryCalls;
	for (const text of ['a' + ' '.repeat(4000), 'X' + '\u0301'.repeat(4000)]) {
		await assert.rejects(
			run({ text, attachments: { attachment: [video] }, additionalFields: splitEnabled }),
			(e: any) => e instanceof NodeOperationError && /whitespace|character/i.test(e.message),
		);
		assert.equal(calls.length, 0);
		assert.equal(binaryCalls, beforeSplit);
	}
	for (const fields of [
		{ ...key, attachments: { attachment: Array(12).fill(video) } },
		{ attachments: { attachment: [video, { source: 'location', latitude: 150, longitude: 22 }] } },
		{ attachments: { attachment: [video, { source: 'token', tokenType: 'audio', fileRef: 'a' }] } },
		{ attachments: { attachment: [video, { source: 'url', url: 'bad' }] } },
		{ additionalFields: { forwardMessageId: 'f' }, attachments: { attachment: [video] } },
		{ additionalFields: { forwardMessageId: 'f' }, text: 'x' },
		{ operation: 'edit', text: 'x'.repeat(4001) },
		{ operation: 'edit', attachmentsMode: 'replace' },
		{ operation: 'answerCallback', text: 'x'.repeat(4001) },
	]) {
		await assert.rejects(run(fields));
		assert.equal(calls.length, 0);
	}
	const sticker = { source: 'sticker', code: 'ok' };
	await run({ ...key, text: 'x'.repeat(4001), additionalFields: splitEnabled, attachments: { attachment: [sticker] } });
	assert.deepEqual(calls.map(c => c.body.attachments.map((a: any) => a.type)), [['sticker'], ['inline_keyboard']]);
	for (const operation of ['send', 'edit', 'answerCallback']) {
		for (const fields of [
			{ ...key, attachments: { attachment: [sticker] } },
			{ attachments: { attachment: [sticker, video] } },
			{ additionalFields: { attachmentsJson: '[{"type":"sticker"},{"type":"inline_keyboard"}]' } },
		]) {
			await assert.rejects(run({ operation, attachmentsMode: 'replace', ...fields }));
			assert.equal(calls.length, 0);
		}
	}
	await assert.rejects(run({ operation: 'edit', attachmentsMode: 'keep', additionalFields: { attachmentsJson: '[{"type":"sticker"},{"type":"file"}]' } }));
	await run({ ...key, attachments: { attachment: [{ source: 'token', tokenType: 'file', fileRef: 'abc' }] } });
	assert.deepEqual(calls[0].body.attachments.map((a: any) => a.type), ['file', 'inline_keyboard']);
	await run({ text: 'legacy', additionalFields: { linkJson: '{"type":"forward","mid":"f"}' } });
	assert.equal(calls[0].body.text, 'legacy');
	assert.equal(calls[0].body.link.mid, 'f');
	retryOnFail = true;
	await run({ text: 'x'.repeat(4000), format: 'html', additionalFields: splitEnabled });
	assert.equal(calls.length, 1);
	assert.equal(calls[0].body.format, 'html');
	await assert.rejects(run({ text: 'x'.repeat(4001), additionalFields: splitEnabled }), /retry/i);
	assert.equal(calls.length, 0);
	itemParams = [
		{ operation: 'send', recipientType: 'chat', chatId: 'same', text: 'first' },
		{ operation: 'send', recipientType: 'chat', chatId: 'same', text: 'x'.repeat(4001), additionalFields: splitEnabled },
	];
	calls.length = 0;
	await assert.rejects(executeMessageResource(ctx, {}), /retry/i);
	assert.equal(calls.length, 0);
	const continued = await executeMessageResource({ ...ctx, continueOnFail: () => true }, {});
	assert.equal(calls.length, 1);
	assert.equal(continued[0].json.messageId, 'id1');
	assert.match(continued[1].json.error, /retry/i);
	assert.deepEqual(continued[1].pairedItem, { item: 1 });
	itemParams = undefined;
	retryOnFail = false;
	failAt = 2;
	await assert.rejects(run({ text: 'x'.repeat(4001), additionalFields: splitEnabled }), /part 2.*already sent/i);
	assert.equal(calls.length, 2);
	failAt = 0;
	const common = { operation: 'send', recipientType: 'chat', chatId: 'same', text: 'hello' };
	itemParams = [common, common, common];
	calls.length = 0; sentAt = [];
	await executeMessageResource(ctx, {});
	assert.equal(sentAt.length, 3);
	assert.ok(sentAt[2] - sentAt[0] >= 1000, 'three sends within one second');
	itemParams = ['a', 'b', 'c'].map(callbackId => ({ ...common, operation: 'answerCallback', callbackId, notification: 'ok', updateMessage: false }));
	calls.length = 0; sentAt = [];
	await executeMessageResource(ctx, {});
	assert.ok(sentAt[2] - sentAt[0] >= 1000);
	itemParams = [{ ...common, text: 'x'.repeat(4001), additionalFields: splitEnabled }, common];
	calls.length = 0; sentAt = [];
	await executeMessageResource(ctx, {});
	assert.equal(sentAt.length, 3);
	assert.ok(sentAt[2] - sentAt[0] >= 1000);
	itemParams = undefined;
	console.log('Media, callback, edit, forwarding and split delivery checks passed');
}
check().catch((e) => {
	console.error(e);
	process.exitCode = 1;
});
