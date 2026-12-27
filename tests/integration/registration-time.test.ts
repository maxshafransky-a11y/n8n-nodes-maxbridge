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

for (const mode of ['absent', 'different', 'unreadable']) {
	test('an unverified new URL cannot retire the original registration: ' + mode, async () => {
		const f = fixture(1);
		await hook.create.call(f.context);
		f.move();
		const original = f.context.helpers.httpRequestWithAuthentication;
		let posted = false;
		f.context.helpers.httpRequestWithAuthentication = async (id, o) => {
			const result: any = await original(id, o);
			if (o.method === 'POST') posted = true;
			if (posted && o.method === 'GET') {
				if (mode === 'unreadable') throw new Error('offline');
				if (mode === 'different') result.subscriptions.push({
					url: path + '-next', time: 1700000001000, update_types: ['bot_added'],
				});
			}
			return result;
		};
		f.calls.length = 0;
		await assert.rejects(hook.create.call(f.context));
		assert.equal(posted, true);
		assert.equal(f.context.getWorkflowStaticData().subscriptionUrl, path);
		await hook.delete.call(f.context).catch(() => {});
		assert.equal(f.calls.includes('DELETE'), false);
		assert.equal(f.calls.filter(m => m === 'POST').length, 1);
	});
}

for (const version of [1, 2]) {
	test('a new removal rechecks the saved registration after a read failure or HTTP 429 v' + version, async () => {
		for (const readFailure of [false, true]) for (const replaced of [false, true]) {
			const f = fixture(version);
			await hook.create.call(f.context);
			const original = f.context.helpers.httpRequestWithAuthentication;
			const requests: string[] = [];
			let fail = true;
			f.context.helpers.httpRequestWithAuthentication = async (id, o) => {
				requests.push(o.method);
				if (fail && o.method === (readFailure ? 'GET' : 'DELETE')) {
					fail = false;
					throw { response: { status: readFailure ? 503 : 429 } };
				}
				return original(id, o);
			};
			await assert.rejects(hook.delete.call(f.context));
			assert.deepEqual(requests, readFailure ? ['GET'] : ['GET', 'DELETE']);
			requests.length = 0;
			if (replaced) {
				f.change(1700000000001);
				await assert.rejects(hook.delete.call(f.context), /already registered|ownership/i);
				assert.deepEqual(requests, ['GET']);
			} else {
				assert.equal(await hook.delete.call(f.context), true);
				assert.deepEqual(requests, ['GET', 'DELETE']);
			}
		}
	});

	test('removal never retries ambiguous writes or an untracked rate-limited URL v' + version, async () => {
		for (const status of [429, 500, 503, 'timeout']) {
			const legacy = status === 429;
			const f = fixture(version, legacy);
			if (!legacy) await hook.create.call(f.context);
			const original = f.context.helpers.httpRequestWithAuthentication;
			let attempts = 0;
			f.context.helpers.httpRequestWithAuthentication = async (id, o) => {
				if (o.method === 'DELETE') {
					attempts++;
					if (status === 'timeout') throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' });
					throw { response: { status } };
				}
				return original(id, o);
			};
			await assert.rejects(hook.delete.call(f.context));
			await assert.rejects(hook.delete.call(f.context));
			assert.equal(attempts, 1);
		}
	});
}

for (const operation of ['create', 'delete'] as const) {
	test('HTTP 429 does not repeat Trigger ' + operation + ' against a replaced URL', async () => {
		const f = fixture(2);
		if (operation === 'delete') await hook.create.call(f.context);
		const original = f.context.helpers.httpRequestWithAuthentication;
		let writes = 0;
		f.context.helpers.httpRequestWithAuthentication = async (id, o) => {
			if (o.method !== 'GET' && ++writes === 1) {
				f.change(1700000000005);
				throw { response: { status: 429 } };
			}
			return original(id, o);
		};
		await assert.rejects(hook[operation].call(f.context));
		assert.equal(writes, 1);
	});
}

test('failed activation cannot delete a working URL in the same n8n cleanup context', async () => {
	for (const scenario of ['offline', 'occupied']) {
		const f = fixture(1, true);
		const original = f.context.helpers.httpRequestWithAuthentication;
		if (scenario === 'occupied') f.move();
		let initial = true;
		f.context.helpers.httpRequestWithAuthentication = async (id, o) => {
			if (initial) {
				initial = false;
				if (scenario === 'offline') throw new Error('offline');
				return { subscriptions: [{ url: path + '-next', time: 1710000000000 }] };
			}
			return original(id, o);
		};
		await assert.rejects(hook.checkExists.call(f.context));
		const cleanup = { ...f.context, getMode: () => 'internal', getActivationMode: () => 'update' };
		// n8n 2 removes its local route only after the cleanup hook resolves.
		assert.equal(await hook.delete.call(cleanup), true);
		assert.equal(f.context.getWorkflowStaticData().subscriptionUrl, path);
		assert.equal(f.calls.includes('DELETE'), false);
	}
});

test('an unobserved 0.1.5 URL cannot be deleted by a new path after reloading old data', async () => {
	const f = fixture(1, true);
	f.move();
	await assert.rejects(hook.create.call(f.context));
	const cleanup = { ...f.context, getMode: () => 'internal', getActivationMode: () => 'update' };
	// A legacy manager may reload pristine 0.1.5 state rather than pass the in-memory marker.
	cleanup.getWorkflowStaticData = () => ({ subscriptionUrl: path });
	await hook.delete.call(cleanup).catch(() => {});
	assert.ok(f.calls.every(m => m === 'GET'));
});

test('after losing DELETE A a changed registration B cannot be adopted', async () => {
	for (const error of [{ code: 'ETIMEDOUT' }, { response: { status: 500 } }]) {
		const f = fixture(1);
		await hook.create.call(f.context);
		f.move();
		let created = false;
		let removed = false;
		f.context.helpers.httpRequestWithAuthentication = async (_, request) => {
			if (request.method === 'POST') created = true;
			if (request.method === 'DELETE') {
				removed = true;
				throw error;
			}
			if (request.method === 'GET') return { subscriptions: [
				...removed ? [] : [{ url: path, time: 1700000000000 }],
				...created ? [{ url: path + '-next', time: removed ? 1700000000002 : 1700000000001 }] : [],
			] };
			return { success: true };
		};
		await assert.rejects(hook.create.call(f.context));
		assert.equal(removed, true);
		assert.notEqual(f.context.getWorkflowStaticData().subscriptionUrl, path + '-next');
	}
});

test('a transient read failure after confirmed POST retries only the read', async () => {
	for (const version of [1, 2]) {
		for (const fault of ['timeout', 'unavailable', 'persistent', 'forbidden', 'conflict']) {
			const f = fixture(version);
			const original = f.context.helpers.httpRequestWithAuthentication;
			const methods: string[] = [];
			let posted = false;
			let reads = 0;
			f.context.helpers.httpRequestWithAuthentication = async (id, o) => {
				methods.push(o.method);
				if (o.method === 'POST') posted = true;
				if (posted && o.method === 'GET') {
					if (++reads === 1 || fault === 'persistent') {
						if (fault === 'timeout') throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' });
						throw { response: { status: fault === 'forbidden' ? 403 : 503 } };
					}
					if (fault === 'conflict') return { subscriptions: [{ url: path, time: 1700000000001, update_types: ['bot_started'] }] };
				}
				return original(id, o);
			};
			if (fault === 'timeout' || fault === 'unavailable') {
				assert.equal(await hook.create.call(f.context), true);
				assert.equal(f.context.getWorkflowStaticData().subscriptionTime, 1700000000000);
			} else {
				await assert.rejects(hook.create.call(f.context));
				assert.equal(f.context.getWorkflowStaticData().subscriptionUrl, undefined);
			}
			const expectedReads = fault === 'forbidden' ? 1 : fault === 'persistent' ? 3 : 2;
			assert.deepEqual(methods, ['GET', 'POST', ...Array(expectedReads).fill('GET')]);
		}
	}
});
