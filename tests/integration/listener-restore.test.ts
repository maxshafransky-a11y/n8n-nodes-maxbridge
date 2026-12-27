const { test } = require('node:test');
const assert = require('node:assert/strict');
const { MaxTrigger } = require('../../dist/nodes/MaxTrigger/MaxTrigger.node');
const trigger = new MaxTrigger();
const hook = trigger.webhookMethods.default;
const live = 'https://demo.invalid/webhook/tasks';
const preview = 'https://demo.invalid/webhook-test/tasks';

function fixture(typeVersion: number, manual = '') {
	const state: any = { subscriptionUrl: live };
	const calls: string[] = [];
	const remote = new Map([[live, ['message_created']]]);
	let status = 200;
	const params: any = { updateTypes: ['message_created'], events: ['message_created'], webhookSecret: manual, additionalFields: { webhookSecret: manual } };
	const context = (mode = 'trigger', url = live, activation = 'init') => ({
		getNode: () => ({ name: 'Trigger', typeVersion }),
		getMode: () => mode, getActivationMode: () => activation,
		getNodeWebhookUrl: () => url, getWorkflowStaticData: () => state,
		getNodeParameter: (k: string, d: any) => params[k] ?? d,
		getCredentials: async () => ({}), getHeaderData: () => ({}),
		getBodyData: () => ({ update_type: 'message_created' }),
		getResponseObject: () => ({ status: (s: number) => { status = s; }, json() {} }),
		helpers: { httpRequestWithAuthentication: async (_: string, o: any) => {
			calls.push(o.method);
			if (o.method === 'GET') return { subscriptions: [...remote].map(([url, update_types]) => ({ url, time: 1700000000000, update_types })) };
			if (o.method === 'DELETE') remote.delete(o.qs.url);
			if (o.method === 'POST') remote.set(o.body.url, o.body.update_types);
			return { success: true };
		} },
	});
	return { state, calls, context, remote, status: () => status };
}

for (const version of [1, 2]) {
	for (const secret of ['', 'old_manual']) {
		test(`restore matching 0.1.5 URL without replacing it v${version} manual=${!!secret}`, async () => {
			for (const mode of ['activate', 'init', 'leadershipChange', 'update']) {
				const f = fixture(version, secret);
				const ctx = f.context('trigger', live, mode);
				assert.equal(await hook.checkExists.call(ctx), true);
				assert.deepEqual(f.calls, ['GET']);
				assert.equal(!!(await trigger.webhook.call(ctx)).workflowData, !secret);
				f.remote.set(live, ['message_callback']);
				assert.equal(await hook.checkExists.call(ctx), false);
				f.state.generatedSecret = 'pending';
				f.remote.set(live, ['message_created']);
				assert.equal(await hook.checkExists.call(ctx), false);
			}
		});

		test(`restore on a second read without rewriting 0.1.5 v${version} manual=${!!secret}`, async () => {
			for (const mode of ['activate', 'init', 'leadershipChange', 'update']) {
				const f = fixture(version, secret);
				const ctx = f.context('trigger', live, mode);
				const request = ctx.helpers.httpRequestWithAuthentication;
				ctx.helpers.httpRequestWithAuthentication = async (id, req) => {
					if (req.method === 'POST') { f.calls.push(req.method); throw { response: { status: 504 } }; }
					return request(id, req);
				};
				f.remote.clear();
				assert.equal(await hook.checkExists.call(ctx), false);
				f.remote.set(live, ['message_created']);
				assert.equal(await hook.create.call(ctx), true);
				assert.deepEqual(f.calls, ['GET', 'GET']);
				assert.equal(f.state.subscriptionTime, 1700000000000);
				assert.equal(f.state.generatedSecret, undefined);
				const authorized = { ...ctx, getHeaderData: () => secret ? { 'x-max-bot-api-secret': secret } : {} };
				assert.ok((await trigger.webhook.call(authorized)).workflowData);
			}
		});

		for (const occupied of [true, false]) {
			test(`test cleanup never removes production v${version} manual=${!!secret} occupied=${occupied}`, async () => {
				const f = fixture(version, secret);
				const ctx = f.context('manual', preview, 'manual');
				if (occupied) {
					f.remote.set(preview, ['message_created']);
					await assert.rejects(hook.checkExists.call(ctx), /already registered/i);
				} else await hook.create.call(ctx);
				for (let i = 0; i < 2; i++) await hook.delete.call(f.context('internal', preview, 'update'));
				assert.equal(f.remote.has(live), true);
				assert.equal(f.remote.has(preview), occupied);
				assert.equal(f.calls.filter(m => m === 'DELETE').length, occupied ? 0 : 1);
			});
		}
	}
	test('missing static data does not authorize an unsigned event v' + version, async () => {
		const f = fixture(version);
		const ctx: any = f.context();
		delete ctx.getWorkflowStaticData;
		assert.equal((await trigger.webhook.call(ctx)).workflowData, undefined);
		assert.equal(f.status(), 401);
	});
}

for (const fault of [400, 401, 403, 'ENOTFOUND', 'ETIMEDOUT', 500]) {
	test('legacy renewal retains protection for ambiguous failures only ' + fault, async () => {
		const f = fixture(1);
		const ctx = f.context();
		ctx.helpers.httpRequestWithAuthentication = async (_: string, o: any) => {
			if (o.method === 'GET') return { subscriptions: [] };
			throw typeof fault === 'number' ? { response: { status: fault } } : { code: fault };
		};
		await assert.rejects(hook.create.call(ctx));
		const uncertain = fault === 'ETIMEDOUT' || fault === 500;
		assert.equal(!!f.state.generatedSecret, uncertain);
		assert.equal(!!(await trigger.webhook.call(ctx)).workflowData, !uncertain);
	});
}

for (const version of [1, 2]) {
	test('manual validation failure keeps the cleanup bound to its test URL v' + version, async () => {
		for (const method of ['checkExists', 'create']) {
			const f = fixture(version);
			const ctx = f.context('manual', preview, 'manual');
			const param = ctx.getNodeParameter;
			ctx.getNodeParameter = (k: string, d: any) => k === 'webhookPath' ? 'a//b' :
				k === 'additionalFields' ? { webhookPath: 'a//b' } : param(k, d);
			await assert.rejects(hook[method].call(ctx), /webhook path/);
			await hook.delete.call(f.context('internal', preview));
			assert.deepEqual(f.calls, []);
			assert.equal(f.remote.has(live), true);
		}
	});

	test('n8n tracks subscription changes even after an intermediate save v' + version, async () => {
		const { Workflow } = require('n8n-workflow');
		const wf = new Workflow({ id: 'wf', nodes: [], connections: {}, active: false, nodeTypes: {} });
		const f = fixture(version);
		f.remote.clear();
		const node = { id: 'node', name: 'Test', typeVersion: version, credentials: { maxApi: { id: 'bot' } } };
		const ctx = { ...f.context(), getWorkflow: () => ({ id: 'wf' }), getNode: () => node,
			getWorkflowStaticData: (k: string) => wf.getStaticData(k, node) };
		const request = ctx.helpers.httpRequestWithAuthentication;
		ctx.helpers.httpRequestWithAuthentication = async (id: string, o: any) => {
			wf.staticData.__dataChanged = false;
			return request(id, o);
		};
		await hook.create.call(ctx);
		assert.equal(wf.staticData.__dataChanged, true);
		assert.equal(await hook.checkExists.call(ctx), true);
		assert.equal(wf.staticData.__dataChanged, false);
		await hook.delete.call(ctx);
		assert.equal(wf.staticData.__dataChanged, true);
	});
}
