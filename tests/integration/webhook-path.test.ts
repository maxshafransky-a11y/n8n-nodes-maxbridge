const assert = require('node:assert/strict');
const { Workflow, NodeHelpers } = require('n8n-workflow');
const { MaxTrigger } = require('../../dist/nodes/MaxTrigger/MaxTrigger.node.js');
const trigger = new MaxTrigger();
const hook = trigger.webhookMethods.default;
const spec = trigger.description.webhooks[0];
function resolve(path?: string, test = false) {
	const node = {
		name: 'MAX',
		type: 'maxTrigger',
		id: 'n1',
		typeVersion: 1,
		position: [0, 0],
		webhookId: 'stable-id',
		parameters: path === undefined ? {} : { webhookPath: path },
	};
	const wf = new Workflow({
		id: 'wf',
		nodes: [node],
		connections: {},
		active: false,
		nodeTypes: { getByNameAndVersion: () => trigger },
	});
	const field = (v: any) => wf.expression.getSimpleParameterValue(node, v, 'trigger', {});
	return NodeHelpers.getNodeWebhookUrl(
		test ? 'https://host/webhook-test' : 'https://host/webhook',
		wf.id,
		node,
		field(spec.path),
		field(spec.isFullPath),
	);
}
async function run() {
	assert.equal(resolve('max/orders-1'), 'https://host/webhook/max/orders-1');
	assert.equal(resolve('max/orders-1', true), 'https://host/webhook-test/max/orders-1');
	assert.equal(resolve(), 'https://host/webhook/stable-id/webhook');
	assert.equal(resolve(''), resolve());
	const field = trigger.description.properties.find((p: any) => p.name === 'webhookPath');
	assert.equal(field.noDataExpression, true);
	let state: any = {};
	let path = 'max/orders-1';
	let test = false;
	let reject = false;
	let occupied = false;
	let internal = false;
	let uncertain: string[] | undefined;
	let readAfterTimeout = false;
	const calls: any[] = [];
	const registered = new Set<string>();
	const ctx = {
		getMode: () => (internal ? 'internal' : test ? 'manual' : 'trigger'),
		getNodeWebhookUrl: () => resolve(path, test),
		getWorkflowStaticData: () => state,
		getCredentials: async () => ({}),
		getNodeParameter: (name: string, d: any) =>
			name === 'webhookPath' ? path : name === 'updateTypes' ? ['message_created'] : d,
		getHeaderData: () => ({ 'x-max-bot-api-secret': state.generatedSecret }),
		getBodyData: () => ({}),
		helpers: {
			httpRequestWithAuthentication: async (_: string, o: any) => {
				calls.push(o);
				if (uncertain && o.method === 'DELETE' && o.qs.url === state.subscriptionUrl) {
					readAfterTimeout = true;
					throw { code: 'ETIMEDOUT' };
				}
				if (uncertain && o.method === 'GET' && readAfterTimeout) {
					readAfterTimeout = false;
					return { subscriptions: uncertain.map((url) => ({ url, time: 1700000000000, update_types: ['message_created'] })) };
				}
				if (o.method === 'GET') return { subscriptions: occupied ? [{ url: resolve(path, test) }] :
					[...registered].map(url => ({ url, time: 1700000000000, update_types: ['message_created'] })) };
				if (!reject && o.method === 'POST') registered.add(o.body.url);
				if (!reject && o.method === 'DELETE') registered.delete(o.qs.url);
				return { success: !reject };
			},
		},
	};
	for (path of ['https://other.test/a', '../a', '/a', 'a//b', 'a?b', 'abc/:id', ' abc', 'a#b', 'a%2Fb']) {
		await assert.rejects(hook.checkExists.call(ctx), /path/i);
		await assert.rejects(hook.create.call(ctx), /path/i);
	}
	assert.equal(calls.length, 0);
	path = 'max/orders-1';
	occupied = true;
	await assert.rejects(hook.checkExists.call(ctx), /already|reserved|another/);
	await hook.delete.call(ctx);
	assert.deepEqual(
		calls.map((c) => c.method),
		['GET'],
	);
	occupied = false;
	await hook.create.call(ctx);
	const secret = state.generatedSecret;
	const old = state.subscriptionUrl;
	assert.ok((await trigger.webhook.call(ctx)).webhookResponse.skipped);
	path = 'new-name';
	let denied = 0;
	const previousKeyRequest = {
		...ctx,
		getHeaderData: () => ({ 'x-max-bot-api-secret': secret }),
		getResponseObject: () => ({ status: (code: number) => { denied = code; }, json: () => {} }),
	};
	assert.ok((await trigger.webhook.call(previousKeyRequest)).noWebhookResponse);
	assert.equal(denied, 401);
	assert.equal(await hook.checkExists.call(ctx), false);
	reject = true;
	await assert.rejects(hook.create.call(ctx));
	assert.equal(state.subscriptionUrl, old);
	assert.ok(state.generatedSecret === secret);
	reject = false;
	await hook.create.call(ctx);
	assert.equal(calls.at(-4).body.url, resolve(path));
	assert.equal(calls.at(-3).method, 'GET');
	assert.equal(calls.at(-2).method, 'GET');
	assert.equal(calls.at(-1).qs.url, old);
	assert.equal(state.subscriptionUrl, resolve(path));
	const rotated = state.generatedSecret;
	assert.ok(rotated && rotated !== secret);
	assert.ok(calls.at(-4).body.secret === rotated);
	assert.ok((await trigger.webhook.call(previousKeyRequest)).noWebhookResponse);
	test = true;
	await hook.create.call(ctx);
	assert.equal(calls.at(-2).body.url, resolve(path, true));
	assert.equal(calls.at(-1).method, 'GET');
	internal = true;
	await hook.delete.call(ctx);
	assert.equal(calls.at(-1).qs.url, resolve(path, true));
	assert.equal(state.subscriptionUrl, resolve(path));
	assert.ok(state.generatedSecret === rotated);
	internal = false;
	test = false;
	const previous = state.subscriptionUrl;
	path = 'renamed';
	uncertain = [previous, resolve(path)];
	await assert.rejects(hook.create.call(ctx));
	assert.equal(calls.at(-2).method, 'DELETE');
	assert.equal(calls.at(-1).method, 'GET');
	assert.equal(calls.at(-2).qs.url, previous);
	assert.equal(state.unconfirmedUrl, resolve(path));
	assert.equal(state.subscriptionUrl, previous);
	uncertain = [resolve(path)];
	registered.delete(previous);
	const beforeRecovery = calls.length;
	await hook.create.call(ctx);
	// No old registration remains on read-back. Never delete it again.
	assert.deepEqual(calls.slice(beforeRecovery).map((call: any) => call.method), ['GET', 'GET']);
	assert.equal(state.subscriptionUrl, resolve(path));
	assert.ok(state.generatedSecret !== rotated);
	uncertain = undefined;
	const retained = state.generatedSecret;
	await hook.delete.call(ctx);
	state = JSON.parse(JSON.stringify(state));
	await hook.create.call(ctx);
	assert.ok(state.generatedSecret === retained);
	await hook.delete.call(ctx);
	path = 'different';
	await hook.create.call(ctx);
	assert.ok(state.generatedSecret !== retained);
	state = { generatedSecret: retained };
	await assert.rejects(hook.create.call(ctx), /already registered/i);
	registered.clear();
	await hook.create.call(ctx);
	assert.ok(state.generatedSecret !== retained);
	console.log('n8n default URL, custom path, rename and test isolation passed');
}
run().catch((e) => {
	console.error(e);
	process.exitCode = 1;
});
