const assert = require('node:assert/strict');
const { test } = require('node:test');
const { MaxTrigger } = require('../../dist/nodes/MaxTrigger/MaxTrigger.node.js');

const hook = new MaxTrigger().webhookMethods.default;
const path = 'https://fixture.invalid/webhook/queue';
function fixture(typeVersion: number, legacy = false) {
	let data: any = legacy ? { subscriptionUrl: path } : {};
	let time: unknown = 1700000000000;
	let url = path;
	let present = legacy;
	let timeout = false;
	const calls: string[] = [];
	const context = {
		getNode: () => ({ name: 'MAX', typeVersion }),
		getMode: () => 'trigger', getActivationMode: () => 'init',
		getNodeWebhookUrl: () => url, getWorkflowStaticData: () => data,
		getNodeParameter: (_: string, fallback: any) => fallback,
		getCredentials: async () => ({}),
		helpers: { httpRequestWithAuthentication: async (_: string, o: any) => {
			calls.push(o.method);
			if (o.method === 'GET') return { subscriptions: present ? [{ url: path, time }] : [] };
			if (o.method === 'POST') present = true;
			if (o.method === 'DELETE') {
				if (timeout) throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' });
				present = false;
			}
			return { success: true };
		} },
	};
	return {
		calls, context,
		change: (value: unknown) => { time = value; },
		move: () => { url += '-next'; },
		disappear: () => { present = false; },
		loseRemoval: async () => {
			// n8n may not save in-memory removalPending if the delete hook throws.
			const persisted = JSON.stringify(data);
			timeout = true;
			await assert.rejects(hook.delete.call(context));
			timeout = false;
			data = JSON.parse(persisted);
			calls.length = 0;
		},
	};
}

for (const version of [1, 2]) {
	for (const legacy of [false, true]) {
		test(`a replacement at the same URL survives stale activation and cleanup v${version} legacy=${legacy}`, async () => {
			for (const time of [1700000000001, undefined, null, 0]) {
				const f = fixture(version, legacy);
				if (legacy) assert.equal(await hook.checkExists.call(f.context), true);
				else await hook.create.call(f.context);
				await f.loseRemoval();
				f.change(time);
				await assert.rejects(hook.checkExists.call(f.context), /already registered|ownership/i);
				await assert.rejects(hook.create.call(f.context), /already registered|ownership/i);
				f.move();
				await assert.rejects(hook.create.call(f.context), /already registered|ownership/i);
				await assert.rejects(hook.delete.call(f.context), /already registered|ownership/i);
				assert.ok(f.calls.length > 0 && f.calls.every(m => m === 'GET'));
			}
		});
		test(`unchanged and absent registrations remain recoverable v${version} legacy=${legacy}`, async () => {
			const f = fixture(version, legacy);
			if (legacy) assert.equal(await hook.checkExists.call(f.context), true);
			else await hook.create.call(f.context);
			await f.loseRemoval();
			assert.equal(await hook.checkExists.call(f.context), true);
			assert.equal(await hook.delete.call(f.context), true);
			assert.equal(f.calls.filter(m => m === 'DELETE').length, 1);
			await hook.create.call(f.context);
			f.disappear();
			f.calls.length = 0;
			assert.equal(await hook.delete.call(f.context), true);
			assert.deepEqual(f.calls, ['GET']);
		});
	}
}

test('after a lost DELETE response only confirmed absence allows local cleanup', async () => {
	for (const result of ['absent', 'unreadable', 'replaced']) {
		const f = fixture(2);
		await hook.create.call(f.context);
		let deletion = false;
		const original = f.context.helpers.httpRequestWithAuthentication;
		f.context.helpers.httpRequestWithAuthentication = async (id, request) => {
			if (request.method === 'DELETE') {
				deletion = true;
				if (result === 'absent') f.disappear();
				if (result === 'replaced') f.change(1700000000001);
				throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' });
			}
			if (deletion && result === 'unreadable') throw new Error('offline');
			return original(id, request);
		};
		if (result === 'absent') {
			assert.equal(await hook.delete.call(f.context), true);
			assert.equal(f.context.getWorkflowStaticData().subscriptionUrl, undefined);
		} else {
			await assert.rejects(hook.delete.call(f.context));
			assert.equal(f.context.getWorkflowStaticData().subscriptionUrl, path);
		}
	}
});

test('a duplicate URL in the registration list never permits a write', async () => {
	const f = fixture(1);
	await hook.create.call(f.context);
	const original = f.context.helpers.httpRequestWithAuthentication;
	f.context.helpers.httpRequestWithAuthentication = async (id, request) => {
		const response = await original(id, request);
		if (request.method === 'GET') response.subscriptions?.push({ url: path, time: 1700000000001 });
		return response;
	};
	f.calls.length = 0;
	await assert.rejects(hook.checkExists.call(f.context));
	await assert.rejects(hook.delete.call(f.context));
	assert.ok(f.calls.every(method => method === 'GET'));
});
