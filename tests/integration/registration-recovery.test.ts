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
				remote.set(next, { url: next, time: time + 1, update_types: events });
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
