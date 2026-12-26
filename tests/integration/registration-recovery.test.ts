const assert = require('node:assert/strict');
const { test } = require('node:test');
const { MaxTrigger } = require('../../dist/nodes/MaxTrigger/MaxTrigger.node');
const trigger = new MaxTrigger();
const hooks = trigger.webhookMethods.default;
const url = 'https://fixture.invalid/webhook/original';
const other = url + '-new';
const time = 1700000000000;

function fixture(version: number, next = url) {
	const state: any = {};
	const calls: string[] = [];
	const events = ['message_created', 'bot_started'];
	const remote = new Map<string, any>();
	let failures = 0;
	let status = 503;
	let reply: any = true;
	let broken: any;
	let posted = false;
	const ctx = {
		getNode: () => ({ name: 'MAX', typeVersion: version }),
		getNodeParameter: (key, fallback) => ['events', 'updateTypes'].includes(key) ? events : fallback,
		getWorkflowStaticData: () => state, getNodeWebhookUrl: () => next,
		getMode: () => 'trigger', getActivationMode: () => 'update',
		getCredentials: async () => ({}), getHeaderData: () => ({}),
		getBodyData: () => ({ update_type: events[0] }),
		getResponseObject: () => ({ status() {}, json() {} }),
		helpers: { httpRequestWithAuthentication: async (_, req) => {
			calls.push(req.method);
			if (req.method === 'GET') {
				if (posted && failures-- > 0) throw { response: { status } };
				return { subscriptions: broken ?? [...remote.values()] };
			}
			if (req.method === 'POST') {
				posted = true;
				remote.set(req.body.url, { url: req.body.url, time: time + 1, update_types: events });
			} else if (req.method === 'DELETE') remote.delete(req.qs.url);
			return { success: reply };
		} },
	};
	return { ctx, state, calls, remote,
		setList: (x) => { broken = x; },
		setSuccess: (x) => { reply = x; },
		readFailures: (count, code = 503) => { failures = count; status = code; },
	};
}

for (const version of [1, 2]) {
	test('incomplete subscription lists never prove absence v' + version, async () => {
		for (const malformed of [null, {}, { url: '' }, { url: '  ' }, { url: 12 }, { url: 'invalid' }]) {
			for (const pending of [true, false]) {
				const f = fixture(version);
				Object.assign(f.state, { subscriptionUrl: url, subscriptionTime: time, removalPending: pending });
				f.setList([malformed]);
				await assert.rejects(hooks.delete.call(f.ctx));
				assert.equal(f.state.subscriptionUrl, url);
				assert.equal(f.state.removalPending, pending);
				assert.deepEqual(f.calls, ['GET']);
				f.setList([]);
				assert.equal(await hooks.delete.call(f.ctx), true);
				assert.equal(f.state.subscriptionUrl, undefined);
			}
			const fresh = fixture(version);
			fresh.setList([malformed]);
			await assert.rejects(hooks.create.call(fresh.ctx));
			assert.deepEqual(fresh.calls, ['GET']);
		}
	});

	test('an explicit 429 rolls back only the staged legacy secret v' + version, async () => {
		const f = fixture(version);
		f.state.subscriptionUrl = url;
		f.ctx.helpers.httpRequestWithAuthentication = async (_, req) => {
			f.calls.push(req.method);
			if (req.method === 'GET') return { subscriptions: [{ url, time, update_types: ['message_created'] }] };
			throw { response: { status: 429 } };
		};
		assert.equal(await hooks.checkExists.call(f.ctx), false);
		await assert.rejects(hooks.create.call(f.ctx));
		assert.deepEqual(f.calls, ['GET', 'GET', 'POST']);
		assert.equal(f.state.generatedSecret, undefined);
		assert.ok((await trigger.webhook.call(f.ctx)).workflowData);
	});

	test('proxy success strings confirm create and removal v' + version, async () => {
		const f = fixture(version);
		f.setSuccess('true');
		await hooks.create.call(f.ctx);
		assert.equal(f.state.subscriptionUrl, url);
		await hooks.delete.call(f.ctx);
		assert.equal(f.state.subscriptionUrl, undefined);
		assert.equal(f.remote.size, 0);
	});

	for (const manual of [false, true]) {
		test('first activation never replays a confirmed POST after lost reads v' + version + ' manual=' + manual, async () => {
			const f = fixture(version);
			const read = f.ctx.getNodeParameter;
			if (manual) f.ctx.getNodeParameter = (key, fallback) => {
				if (key === 'webhookSecret') return 'fixture-secret';
				if (key === 'additionalFields') return { webhookSecret: 'fixture-secret' };
				return read(key, fallback);
			};
			f.readFailures(3);
			await assert.rejects(hooks.create.call(f.ctx), /ownership/i);
			assert.equal(f.state.subscriptionUrl, undefined);
			assert.equal(f.state.generatedSecret, undefined);
			assert.deepEqual(f.calls, ['GET', 'POST', 'GET', 'GET', 'GET']);
			const state = JSON.parse(JSON.stringify(f.state));
			const resumed = { ...f.ctx, getWorkflowStaticData: () => state };
			await assert.rejects(hooks.checkExists.call(resumed), /registered|ownership/i);
			await assert.rejects(hooks.create.call(resumed), /ownership/i);

			// A stale empty list and automatic cleanup must not clear the protection.
			f.setList([]);
			await hooks.delete.call({ ...resumed, getMode: () => 'internal' });
			assert.equal(await hooks.checkExists.call(resumed), false);
			await assert.rejects(hooks.create.call(resumed), /Webhook Path/i);
			assert.deepEqual(f.calls.filter(method => method !== 'GET'), ['POST']);
			f.setList(undefined);
			assert.equal(await hooks.delete.call(resumed), true);
			await assert.rejects(hooks.create.call(resumed), /Webhook Path/i);
			assert.equal(f.remote.size, 1);

			// Explicit deactivation can release the guard once the owner resolved the conflict.
			f.remote.clear();
			assert.equal(await hooks.delete.call(resumed), true);
			assert.equal(await hooks.create.call(resumed), true);
			assert.equal(await hooks.checkExists.call(resumed), true);
			assert.deepEqual(f.calls.filter(method => method !== 'GET'), ['POST', 'POST']);
		});
	}

	test('an owner can recover a first registration by selecting a different free path v' + version, async () => {
		const f = fixture(version);
		f.readFailures(3);
		await assert.rejects(hooks.create.call(f.ctx), /ownership/i);
		const moved = { ...f.ctx, getNodeWebhookUrl: () => other };
		await assert.rejects(hooks.create.call(moved), /ownership/i);
		assert.equal(f.remote.size, 1);
		f.remote.clear();
		assert.equal(await hooks.create.call(moved), true);
		assert.equal(await hooks.checkExists.call(moved), true);
		assert.equal(f.state.subscriptionUrl, other);
		assert.deepEqual(f.calls.filter(method => method !== 'GET'), ['POST', 'POST']);
	});

	for (const changedTime of [false, true]) {
		test('legacy recovery requires ownership after three failed reads v' + version + ' changed=' + changedTime, async () => {
			const f = fixture(version);
			f.state.subscriptionUrl = url;
			f.remote.set(url, { url, time, update_types: ['message_created'] });
			f.readFailures(3);
			assert.equal(await hooks.checkExists.call(f.ctx), false);
			await assert.rejects(hooks.create.call(f.ctx), /GET \/subscriptions.*ownership/i);
			assert.deepEqual(f.calls.slice(-4), ['POST', 'GET', 'GET', 'GET']);
			assert.equal(f.state.removalPending, true);
			assert.equal(f.state.subscriptionUrl, url);
			assert.equal(f.state.subscriptionTime, time);
			assert.ok(f.state.generatedSecret);
			if (!changedTime) f.remote.get(url).time = time;

			if (changedTime) await assert.rejects(hooks.checkExists.call(f.ctx), /ownership/i);
			else assert.equal(await hooks.checkExists.call(f.ctx), false);
			await assert.rejects(hooks.create.call(f.ctx), /ownership/i);
			await assert.rejects(hooks.delete.call(f.ctx), /ownership/i);
			assert.deepEqual(f.calls.filter(method => method !== 'GET'), ['POST']);
			assert.equal(f.remote.size, 1);

			// Only the verified owner can resolve the conflict outside this workflow.
			f.remote.delete(url);
			assert.equal(await hooks.create.call(f.ctx), true);
			assert.equal(await hooks.checkExists.call(f.ctx), true);
			assert.equal(f.state.removalPending, undefined);
			assert.deepEqual(f.calls.filter(method => method !== 'GET'), ['POST', 'POST']);
		});
	}

	for (const start of ['fresh', 'legacy', 'reactivated', 'move']) {
		test('two failed reads after accepted POST recover without a second write v' + version + ' ' + start, async () => {
			const f = fixture(version, start === 'move' ? other : url);
			if (start === 'legacy' || start === 'move') {
				f.state.subscriptionUrl = url;
				f.remote.set(url, { url, time, update_types: ['message_created'] });
			}
			if (start === 'move') f.state.subscriptionTime = time;
			if (start === 'reactivated') f.state.generatedSecretUrl = url;
			f.readFailures(2);
			assert.equal(await hooks.checkExists.call(f.ctx), false);
			await hooks.create.call(f.ctx);
			assert.equal(await hooks.checkExists.call(f.ctx), true);
			assert.equal(f.calls.filter(m => m === 'POST').length, 1);
			assert.equal(f.calls.filter(m => m === 'DELETE').length, start === 'move' ? 1 : 0);
			assert.equal(f.remote.size, 1);
			assert.equal(f.state.subscriptionUrl, f.ctx.getNodeWebhookUrl());
		});
	}
	test('exhausted read retries preserve the earlier address without removing either listener v' + version, async () => {
		const f = fixture(version, other);
		Object.assign(f.state, { subscriptionUrl: url, subscriptionTime: time });
		f.remote.set(url, { url, time });
		f.readFailures(100);
		await assert.rejects(hooks.create.call(f.ctx), /confirm|verify|check/i);
		assert.equal(f.calls.filter(m => m === 'POST').length, 1);
		assert.equal(f.calls.includes('DELETE'), false);
		assert.equal(f.calls.slice(f.calls.indexOf('POST') + 1).length, 3);
		assert.equal(f.state.subscriptionUrl, url);
		assert.equal(f.state.removalPending, true);
		assert.equal(f.remote.size, 2);
	});
}

for (const version of [1, 2]) {
	for (const initial of ['new', 'known', 'move']) {
		test('a missing read-back time cannot authorize removal v' + version + ' ' + initial, async () => {
			for (const invalid of [undefined, null, 0, -1, 1.25, 'unknown']) {
				const f = fixture(version, initial === 'move' ? other : url);
				if (initial !== 'new') {
					Object.assign(f.state, { subscriptionUrl: url, subscriptionTime: time });
					f.remote.set(url, { url, time, update_types: ['message_created'] });
				}
				const original = f.ctx.helpers.httpRequestWithAuthentication;
				f.ctx.helpers.httpRequestWithAuthentication = async (id, req) => {
					const result = await original(id, req);
					if (req.method === 'POST') f.remote.get(req.body.url).time = invalid;
					return result;
				};
				await assert.rejects(hooks.create.call(f.ctx), /time|confirm|check|verify/i);
				assert.equal(f.state.subscriptionTime, initial === 'new' ? undefined : time);
				assert.equal(f.state.subscriptionUrl, initial === 'new' ? undefined : url);
				f.remote.set(url, { url, time: time + 10, update_types: ['bot_started'] });
				if (initial === 'new') await hooks.delete.call(f.ctx);
				else await assert.rejects(hooks.delete.call(f.ctx));
				assert.equal(f.calls.includes('DELETE'), false);
				assert.equal(f.calls.filter(m => m === 'POST').length, 1);
				assert.equal(f.remote.get(url).time, time + 10);
			}
		});
	}
}

for (const version of [1, 2]) for (const status of [429, 503]) {
	test('a later move can retry after a confirmed rollback v' + version + ' status=' + status, async () => {
		const f = fixture(version, other);
		Object.assign(f.state, { subscriptionUrl: url, subscriptionTime: time, manualSecret: false, generatedSecret: 'fixture' });
		f.remote.set(url, { url, time, update_types: ['message_created', 'bot_started'] });
		const original = f.ctx.helpers.httpRequestWithAuthentication;
		let reads = 0;
		let fail = true;
		f.ctx.helpers.httpRequestWithAuthentication = async (id, req) => {
			if (req.method === 'GET' && f.remote.has(other)) reads++;
			if (fail && ((status === 503 && reads === 2 && req.method === 'GET') ||
				(status === 429 && req.method === 'DELETE' && req.qs.url === url))) {
				fail = false;
				f.calls.push(req.method);
				throw { response: { status } };
			}
			return original(id, req);
		};
		await assert.rejects(hooks.create.call(f.ctx));
		assert.deepEqual([...f.remote.keys()], [url]);
		assert.equal(f.state.subscriptionUrl, url);
		assert.equal(f.state.subscriptionTime, time);
		assert.equal(await hooks.create.call(f.ctx), true);
		assert.deepEqual([...f.remote.keys()], [other]);
	});
}

for (const version of [1, 2]) {
	test('a failed move stays guarded when the old removal or rollback is uncertain v' + version, async () => {
		for (const reason of ['timeout', 'serverError', 'replacement', 'rollbackFailed']) {
			const f = fixture(version, other);
			Object.assign(f.state, { subscriptionUrl: url, subscriptionTime: time, manualSecret: false, generatedSecret: 'fixture' });
			f.remote.set(url, { url, time, update_types: ['message_created', 'bot_started'] });
			const original = f.ctx.helpers.httpRequestWithAuthentication;
			f.ctx.helpers.httpRequestWithAuthentication = async (id, req) => {
				if (req.method !== 'DELETE') return original(id, req);
				if (req.qs.url === url) {
					if (reason === 'timeout') throw { code: 'ETIMEDOUT' };
					if (reason === 'replacement') f.remote.get(url).time++;
					throw { response: { status: reason === 'serverError' ? 503 : 429 } };
				}
				if (reason === 'rollbackFailed') throw { response: { status: 503 } };
				return original(id, req);
			};
			await assert.rejects(hooks.create.call(f.ctx));
			assert.equal(f.state.removalPending, true);
			assert.equal(f.state.subscriptionTime, time);
			f.ctx.helpers.httpRequestWithAuthentication = original;
			f.calls.length = 0;
			await assert.rejects(hooks.create.call(f.ctx));
			await assert.rejects(hooks.delete.call(f.ctx));
			assert.ok(f.calls.every(method => method === 'GET'));
			assert.equal(f.remote.has(url), true);
		}
	});
}

for (const version of [1, 2]) {
	test('a move never deletes an address that was absent before registration v' + version, async () => {
		for (const savedTime of [undefined, time]) {
			const f = fixture(version, other);
			f.state.subscriptionUrl = url;
			if (savedTime) f.state.subscriptionTime = savedTime;
			const original = f.ctx.helpers.httpRequestWithAuthentication;
			f.ctx.helpers.httpRequestWithAuthentication = async (id, req) => {
				const result = await original(id, req);
				if (req.method === 'POST') f.remote.set(url, { url, time: time + 2, update_types: ['bot_started'] });
				return result;
			};
			await hooks.create.call(f.ctx);
			assert.equal(f.state.subscriptionUrl, other);
			assert.equal(f.state.subscriptionTime, time + 1);
			assert.equal(f.calls.includes('DELETE'), false);
			assert.equal(f.remote.get(url).time, time + 2);
			await hooks.delete.call(f.ctx);
			assert.deepEqual([...f.remote.keys()], [url]);
		}
	});
	test('a URL-only move cannot retire an unverified existing address v' + version, async () => {
		for (const unknownTime of [undefined, null, 0, time]) {
			const f = fixture(version, other);
			f.state.subscriptionUrl = url;
			f.remote.set(url, { url, time: unknownTime, update_types: ['message_created'] });
			await assert.rejects(hooks.create.call(f.ctx));
			assert.deepEqual(f.calls, ['GET']);
			assert.equal(f.state.subscriptionUrl, url);
		}
	});
}
