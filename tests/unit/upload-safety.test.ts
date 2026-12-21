const assert = require('node:assert/strict');
const {
	buildMaxUploadBinaryRequestOptions,
	maxUploadBinaryRequest,
	uploadTypeFromMime,
	buildMaxMessageAttachment,
	buildMaxUploadFormData,
} = require('../../dist/nodes/Max/uploads/maxUpload.js');
const { isMaxAttachmentNotReadyError } = require('../../dist/nodes/Max/errors/maxApiError.js');

async function checkUploads() {
	const credentials = { accessToken: 'dummy' };
	const data = new FormData();
	const slot = 'https://upload.example/once?sig=abc';
	const build = (url: string) => buildMaxUploadBinaryRequestOptions(credentials, url, data);
	assert.equal(build(slot).headers?.Authorization, undefined);
	assert.equal(build(slot).disableFollowRedirect, true);
	for (const url of ['http://example.test', slot + '&Access_Token=test', 'https://me:pass@example.test']) {
		assert.throws(() => build(url));
	}
	const send = (body: string) =>
		maxUploadBinaryRequest({ helpers: { httpRequest: async () => body } }, credentials, slot, data);
	assert.deepEqual(await send('{"token":"media"}'), { token: 'media' });
	assert.deepEqual(await send(''), {});
	assert.equal(build(slot).timeout, 300000);
	for (const [mime, expected] of [
		['image/PNG; q=1', 'image'],
		['video/webm', 'video'],
		['audio/mpeg', 'audio'],
		['image/svg+xml', 'file'],
	])
		assert.equal(uploadTypeFromMime(mime), expected);
	assert.deepEqual(await send('<retval>1</retval>'), { retval: '1' });
	assert.deepEqual(await send(Buffer.from('{"photos":{"id":{}}}')), { photos: { id: {} } });
	assert.deepEqual(await send('{"success":true,"token":"media"}'), { success: true, token: 'media' });
	assert.equal(buildMaxMessageAttachment('video', { token: 'slot' }, {}).payload.token, 'slot');
	assert.equal(buildMaxMessageAttachment('audio', { token: 'slot' }, {}).payload.token, 'slot');
	await assert.rejects(send('<retval>0</retval>'), (e: any) => e.name === 'NodeApiError');
	assert.deepEqual(buildMaxMessageAttachment('image', { token: 'slot' }, { photos: { abc: {} } }).payload, {
		photos: { abc: {} },
	});
	const file = buildMaxUploadFormData({ fileName: 'a'.repeat(240) + '.mp4', data: Buffer.from('test') }).get(
		'data',
	);
	assert.equal(file.name.length, 200);
	assert.ok(file.name.endsWith('.mp4'));
	assert.equal(isMaxAttachmentNotReadyError({ message: 'timeout for attachment.not.ready' }), false);
	assert.equal(
		isMaxAttachmentNotReadyError({
			code: 'ERR_BAD_REQUEST',
			response: { data: { code: 'attachment.not.ready' } },
		}),
		true,
	);
	console.log('Multipart and attachment safety checks passed');
}
checkUploads().catch((err) => {
	console.error(err);
	process.exitCode = 1;
});

const test = require('node:test');
const { executeUploadResource } = require('../../dist/nodes/Max/actions/upload.js');

test('upload URL rejects bot token in paths and compound query values before sending', async () => {
	const credentials = { accessToken: 'test-token' };
	for (const url of [
		'https://upload.example/path/test-token/file',
		'https://upload.example/path/test%2Dtoken/file',
		'https://upload.example/once?sig=before-test-token-after',
		'https://upload.example/once?test-token=value',
	]) {
		let sent = false;
		await assert.rejects(maxUploadBinaryRequest({ helpers: { httpRequest: async () => { sent = true; } } }, credentials, url, new FormData()));
		assert.equal(sent, false);
	}
});

test('both upload operations reject explicit failure in object, JSON and binary responses', async () => {
	for (const operation of ['uploadBinary', 'uploadAndReturnAttachment']) {
		for (const body of [{ success: false, token: 'media' }, '{"success":false,"token":"media"}', Buffer.from('{"success":false,"token":"media"}'), '{"success":false,"message":"<retval>1</retval>"}']) {
			for (const continueOnFail of [false, true]) {
				const context = {
					getInputData: () => [{ json: {} }],
					getNodeParameter: (key: string) => ({ operation, attachmentType: 'image', binaryProperty: 'data', uploadUrl: 'https://upload.example/once?sig=private' } as any)[key],
					continueOnFail: () => continueOnFail,
					helpers: {
						assertBinaryData: () => ({ fileName: 'file.png' }),
						getBinaryDataBuffer: async () => Buffer.from('content'),
						httpRequestWithAuthentication: async () => ({ url: 'https://upload.example/once?sig=private', token: 'slot' }),
						httpRequest: async () => body,
					},
				};
				if (continueOnFail) {
					const result = await executeUploadResource(context, { accessToken: 'secret' });
					assert.equal(typeof result[0].json.error, 'string');
				} else {
					await assert.rejects(executeUploadResource(context, { accessToken: 'secret' }), (e: any) => e.name === 'NodeApiError');
				}
			}
		}
	}
});

test('upload failures never expose temporary URL, tokens or binary content', async () => {
	const secrets = ['https://upload.example/once?sig=private', 'private', 'bot-secret', 'content-secret'];
	for (const operation of ['uploadBinary', 'uploadAndReturnAttachment']) for (const continueOnFail of [false, true]) {
		const context = {
			getInputData: () => [{ json: {} }],
			getNodeParameter: (key: string) => ({ operation, attachmentType: 'file', binaryProperty: 'data', uploadUrl: secrets[0] } as any)[key],
			continueOnFail: () => continueOnFail,
			helpers: {
				assertBinaryData: () => ({}),
				getBinaryDataBuffer: async () => Buffer.from(secrets[3]),
				httpRequestWithAuthentication: async () => ({ url: secrets[0], token: 'slot' }),
				httpRequest: async () => { throw new Error(secrets.join(' ')); },
			},
		};
		let result: unknown;
		try { result = await executeUploadResource(context, { accessToken: secrets[2] }); }
		catch (error) { result = error; assert.equal((error as Error).name, 'NodeApiError'); }
		const serialized = JSON.stringify(result) + String(result);
		for (const secret of secrets) assert.equal(serialized.includes(secret), false);
	}
});

test('multipart preserves only safe status and retry information on failure', async () => {
	const hidden = 'private-attachment-marker';
	const slot = 'https://upload.example/once?sig=' + hidden;
	for (const status of [429, 500, undefined]) {
		const code = status ? hidden : 'ETIMEDOUT';
		const ctx = { helpers: { httpRequest: async () => {
			throw { code, message: hidden, response: { status, data: { message: hidden }, headers: { 'x-id': hidden } } };
		} } };
		await assert.rejects(maxUploadBinaryRequest(ctx, {}, slot, new FormData()), (error: any) => {
			assert.equal(error.name, 'NodeApiError');
			assert.ok(!JSON.stringify(error).includes(hidden));
			if (status) assert.equal(String(error.httpCode), String(status));
			else assert.equal(error.errorResponse?.code, 'ETIMEDOUT');
			return true;
		});
	}
});
