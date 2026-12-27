const assert = require('node:assert/strict');
const { test } = require('node:test');
const { MaxTrigger } = require('../../dist/nodes/MaxTrigger/MaxTrigger.node.js');
const trigger = new MaxTrigger();
const hook = trigger.webhookMethods.default;
const url = 'https://fixture.invalid/webhook/alpha';

function fixture() {
	const state: any = { subscriptionUrl: url };
	const params: any = { updateTypes: ['message_created'], webhookPath: '', webhookSecret: '' };
	const requests: any[] = [];
	let prior: any;
	let remote: any = { url, update_types: params.updateTypes };
	let headers = {};
	let status = 200;
	let replies = 0;
	const ctx = {
		getNodeWebhookUrl: () => url,
		getCredentials: async () => ({}),
		getNodeParameter: (key: string, def: unknown) => params[key] ?? def,
		getWorkflowStaticData: () => state,
		getHeaderData: () => headers,
		getBodyData: () => ({ update_type: 'message_created' }),
		getResponseObject: () => ({
			status: (code: number) => { status = code; },
			json: (body: any) => { replies++; assert.match(body.message, /invalid/i); },
		}),
		helpers: {
			httpRequestWithAuthentication: async (_type: string, o: any) => {
				requests.push(o);
				if (o.method === 'GET') return { subscriptions: [prior, remote].filter(Boolean) };
				if (o.method === 'DELETE' && prior?.url === o.qs.url) prior = undefined;
				if (o.method === 'POST' && remote?.url !== o.body.url) prior = remote;
				if (o.method === 'POST') remote = { url: o.body.url, time: 1700000000000, update_types: o.body.update_types };
				return { success: true };
			},
		},
	};
	return {
		state, params, ctx, requests, setRemote: (r: any) => { remote = r; },
		deliver: async (key?: string) => {
			headers = key ? { 'x-max-bot-api-secret': key } : {};
			status = 200;
			replies = 0;
			const result = await trigger.webhook.call(ctx);
			if (!result.workflowData) {
				assert.equal(status, 401);
				assert.equal(replies, 1);
				assert.equal(result.noWebhookResponse, true);
			}
			return !!result.workflowData;
		},
	};
}

test('upgrade URL-only state once without dropping a working URL', async () => {
	for (const manual of ['', 'current-secret', 'legacy_secret']) {
		const { state, params, ctx, requests, deliver } = fixture();
		params.webhookSecret = manual;
		assert.equal(await hook.checkExists.call(ctx), false);
		assert.deepEqual(state, { subscriptionUrl: url });
		await hook.create.call(ctx);
		assert.equal(await hook.checkExists.call(ctx), true);
		assert.deepEqual(requests.map((r: any) => r.method), ['GET', 'GET', 'POST', 'GET', 'GET']);
		const actual = requests[2].body.secret;
		assert.ok(actual && (!manual || actual === manual));
		assert.equal(await deliver(actual), true);
		assert.equal(await deliver('wrong-key'), false);
		assert.equal(await deliver(), false);
	}
});

test('a matching URL alone never proves registration ownership', async () => {
	for (const path of ['', 'alpha']) {
		for (const previous of [undefined, 'https://fixture.invalid/webhook/old']) {
			const f = fixture();
			f.params.webhookPath = path;
			if (previous) f.state.subscriptionUrl = previous;
			else delete f.state.subscriptionUrl;
			await assert.rejects(hook.checkExists.call(f.ctx), /already registered/i);
			await assert.rejects(hook.create.call(f.ctx), /already registered/i);
			assert.deepEqual(f.requests.map(r => r.method), previous ? ['GET', 'GET', 'GET'] : ['GET', 'GET']);
			assert.equal(f.state.subscriptionUrl, previous);
		}
	}
});

test('invalid secret sends the HTTP response itself exactly once', async () => {
	const f = fixture();
	f.params.webhookSecret = 'chosen-secret';
	assert.equal(await f.deliver('wrong-key'), false);
});

for (const version of [1, 2]) for (const start of ['new', 'legacy', 'known', 'move']) {
	test('lost registration reply cannot replay on empty reads v' + version + ' ' + start, async () => {
		const f = fixture();
		const target = start === 'move' ? url + '-new' : url;
		if (start === 'new') delete f.state.subscriptionUrl;
		if (start === 'known' || start === 'move') Object.assign(f.state, {
			subscriptionTime: 1700000000000, manualSecret: false, generatedSecret: 'fixture',
		});
		f.setRemote(undefined);
		const request = f.ctx.helpers.httpRequestWithAuthentication;
		let lost = false;
		const ctx = { ...f.ctx, getNode: () => ({ name: 'MAX', typeVersion: version }),
			getNodeWebhookUrl: () => target,
			helpers: { httpRequestWithAuthentication: async (name, req) => {
				const response = await request(name, req);
				if (req.method === 'POST' && !lost) {
					lost = true;
					f.setRemote(undefined); // Subsequent list reads are stale.
					throw { cause: { code: 'ETIMEDOUT' } };
				}
				return response;
			} },
		};
		await assert.rejects(hook.create.call(ctx));
		const state = JSON.parse(JSON.stringify(f.state));
		assert.equal(state.unconfirmedUrl, target);
		assert.equal(state.subscriptionUrl, start === 'new' ? undefined : url);
		const restored = { ...ctx, getWorkflowStaticData: () => state };
		await hook.delete.call({ ...restored, getMode: () => 'internal' });
		for (const path of new Set([target, url])) {
			const retry = { ...restored, getNodeWebhookUrl: () => path };
			assert.equal(await hook.checkExists.call(retry), false);
			await assert.rejects(hook.create.call(retry), /ownership/i);
		}
		assert.deepEqual(f.requests.filter(r => r.method !== 'GET').map(r => r.method), ['POST']);
	});
}

test('a lost response never authorizes overwriting a matching or competing registration', async () => {
	for (const mismatch of [false, true]) {
		for (const reason of [{ code: 'ETIMEDOUT' }, { cause: { code: 'ETIMEDOUT' } }, { errorResponse: { code: 'ECONNRESET' } }]) {
			const f = fixture();
			f.params.webhookPath = 'alpha';
			delete f.state.subscriptionUrl;
			f.setRemote(undefined);
			const original = f.ctx.helpers.httpRequestWithAuthentication;
			f.ctx.helpers.httpRequestWithAuthentication = async (k: string, o: any) => {
				const response = await original(k, o);
				if (o.method === 'POST') {
					if (mismatch) f.setRemote({ url, update_types: ['bot_started'] });
					throw reason;
				}
				return response;
			};
			await assert.rejects(hook.create.call(f.ctx), /verify.*registration/i);
			assert.deepEqual(f.state, { unconfirmedUrl: url });
			assert.deepEqual(f.requests.map((r: any) => r.method), ['GET', 'POST', 'GET']);
			await assert.rejects(hook.checkExists.call(f.ctx), /registered/i);
		}
	}
});

test('delete retains local ownership until MAX confirms removal', async () => {
	for (const reply of [{}, { success: true }, { success: false, code: 'not.found' }]) {
		const f = fixture();
		f.state.manualSecret = true;
		f.ctx.helpers.httpRequestWithAuthentication = async (_, o) => o.method === 'GET'
			? { subscriptions: [{ url, time: 1700000000000, update_types: f.params.updateTypes }] } : (reply as any);
		if ('success' in reply) {
			assert.equal(await hook.delete.call(f.ctx), true);
			assert.deepEqual(f.state, {});
		} else {
			await assert.rejects(hook.delete.call(f.ctx));
			assert.deepEqual(f.state, { subscriptionUrl: url, manualSecret: true, removalPending: true });
		}
	}
});

test('an existing verified manual secret remains usable when changing the path', async () => {
	const f = fixture();
	f.params.webhookSecret = 'old.password';
	await hook.create.call(f.ctx);
	f.params.webhookPath = 'next';
	f.ctx.getNodeWebhookUrl = () => url + '-next';
	await hook.create.call(f.ctx);
	assert.equal(await hook.checkExists.call(f.ctx), true);
});

test('empty registration responses do not confirm a subscription', async () => {
	const f = fixture();
	f.ctx.helpers.httpRequestWithAuthentication = async (_, o) => o.method === 'GET'
		? { subscriptions: [] } : ({} as any);
	await assert.rejects(hook.create.call(f.ctx));
	assert.equal(f.state.subscriptionUrl, url);
	assert.equal(f.state.manualSecret, undefined);
	assert.equal(await f.deliver(), false);
});

test('invalid manual secrets for new registrations fail locally', async () => {
	for (const value of ['tiny', 'bad key', 'a'.repeat(257), 'тестовый']) {
		const f = fixture();
		delete f.state.subscriptionUrl;
		f.params.webhookSecret = value;
		await assert.rejects(hook.create.call(f.ctx), /secret/i);
		assert.equal(f.requests.length, 0);
	}
});
