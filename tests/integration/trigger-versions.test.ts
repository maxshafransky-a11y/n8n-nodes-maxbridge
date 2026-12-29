const assert = require('node:assert/strict');
const { test } = require('node:test');
const { Workflow, NodeHelpers } = require('n8n-workflow');
const { MaxTrigger } = require('../../dist/nodes/MaxTrigger/MaxTrigger.node.js');
const trigger = new MaxTrigger();
const description = trigger.description;

function node(version: number, parameters: any) {
	return { name: 'MAX', type: 'maxTrigger', id: 'n1', typeVersion: version,
		position: [0, 0], webhookId: 'stable-id', parameters };
}

function resolved(version: number, parameters: any) {
	const n = node(version, parameters);
	const { migrationNotice, ...fields } = NodeHelpers.getNodeParameters(description.properties, parameters, true, false, n, description);
	assert.equal(migrationNotice, '');
	return fields;
}

function url(version: number, parameters: any, testMode = false) {
	const n = node(version, parameters);
	const wf = new Workflow({ id: 'wf', nodes: [n], connections: {}, active: false,
		nodeTypes: { getByNameAndVersion: () => trigger } });
	const evaluate = (value: any) => wf.expression.getSimpleParameterValue(n, value, 'trigger', {});
	const spec = description.webhooks[0];
	return NodeHelpers.getNodeWebhookUrl(testMode ? 'https://host/webhook-test' : 'https://host/webhook',
		wf.id, n, evaluate(spec.path), evaluate(spec.isFullPath));
}

test('n8n preserves old workflow fields and exposes the version 2 layout', () => {
	assert.deepEqual(description.version, [1, 2]);
	const old = { updateTypes: ['message_created'], webhookPath: 'max/orders-1', webhookSecret: 'legacy_secret' };
	assert.deepEqual(resolved(1, old), old);
	const saved = NodeHelpers.getNodeParameters(description.properties, old, false, false, node(1, old), description);
	assert.deepEqual(resolved(1, saved), old);
	assert.deepEqual(resolved(1, { updateTypes: [], webhookPath: '', webhookSecret: '' }),
		{ updateTypes: [], webhookPath: '', webhookSecret: '' });
	const empty = { updateTypes: [], webhookPath: '', webhookSecret: '' };
	const savedEmpty = NodeHelpers.getNodeParameters(description.properties, empty, false, false, node(1, empty), description);
	assert.deepEqual(resolved(1, savedEmpty), empty);
	assert.deepEqual(resolved(2, {}), { events: [], additionalFields: {} });
	const current = { events: ['message_created'], additionalFields: { webhookPath: 'max/orders-1', webhookSecret: 'chosen-secret' } };
	assert.deepEqual(resolved(2, current), current);
	assert.deepEqual(resolved(2, { additionalFields: { webhookPath: 'custom' } }),
		{ events: [], additionalFields: { webhookPath: 'custom' } });
	const oldEvents = description.properties.find((p: any) => p.name === 'updateTypes');
	const events = description.properties.find((p: any) => p.name === 'events');
	const additional = description.properties.find((p: any) => p.name === 'additionalFields');
	assert.equal(events.options.length, 23);
	for (const field of [oldEvents, events]) {
		assert.notEqual(field.required, true);
		assert.deepEqual(field.default, []);
		assert.match(field.description, /empty.*all events/i);
	}
	assert.deepEqual(events.options, oldEvents.options);
	assert.equal(additional.options.find((p: any) => p.name === 'webhookPath').noDataExpression, true);
	assert.equal(additional.options.find((p: any) => p.name === 'webhookSecret').typeOptions.password, true);
});

test('a trigger with no explicit typeVersion still checks the saved manual secret', async () => {
	const state = { subscriptionUrl: 'https://host/webhook/stable-id/webhook' };
	const params: any = { webhookSecret: 'fixture-manual', updateTypes: ['message_created'] };
	let status = 200;
	const ctx = {
		getNode: () => ({ name: 'MAX' }),
		getNodeParameter: (name: string, fallback: any) => params[name] ?? fallback,
		getWorkflowStaticData: () => state,
		getHeaderData: () => ({}),
		getBodyData: () => ({ update_type: 'message_created' }),
		getResponseObject: () => ({ status: (code: number) => { status = code; }, json: () => {} }),
	};
	const result = await trigger.webhook.call(ctx);
	assert.equal(status, 401);
	assert.equal(result.noWebhookResponse, true);
});

test('subtitle resolves selected events for each version', () => {
	for (const version of [1, 2]) {
		const parameters = version === 1 ? { updateTypes: ['message_created'] } : { events: ['message_created'] };
		for (const [params, expected] of [[parameters, 'message_created'], [{}, 'All updates']] as any[]) {
			const n = node(version, params);
			const wf = new Workflow({ id: 'wf', nodes: [n], connections: {}, active: false,
				nodeTypes: { getByNameAndVersion: () => trigger } });
			assert.equal(wf.expression.getSimpleParameterValue(n, description.subtitle, 'trigger', {}), expected);
		}
	}
});

test('version 2 registers, checks and filters using nested fields in both modes', async () => {
	for (const mode of ['trigger', 'manual']) {
		for (const custom of [false, true]) {
			const parameters: any = custom
				? { events: ['message_created'], additionalFields: { webhookPath: 'max/orders-1', webhookSecret: 'chosen-secret' } }
				: {};
			const state: any = {};
			const requests: any[] = [];
			let remote: any;
			let headers: any = {};
			let update = 'message_created';
			const ctx: any = {
				getNode: () => node(2, parameters),
				getNodeParameter: (key: string, fallback: any) => parameters[key] ?? fallback,
				getMode: () => mode,
				getNodeWebhookUrl: () => url(2, parameters, mode === 'manual'),
				getCredentials: async () => ({}),
				getWorkflowStaticData: () => state,
				getHeaderData: () => headers,
				getBodyData: () => ({ update_type: update }),
				getResponseObject: () => ({ status: () => {}, json: () => {} }),
				helpers: { httpRequestWithAuthentication: async (_: string, request: any) => {
					requests.push(request);
					if (request.method === 'GET') return { subscriptions: remote ? [remote] : [] };
					if (request.method === 'POST') remote = { url: request.body.url, time: 1700000000000, update_types: request.body.update_types };
					return { success: true };
				} },
			};
			const hook = trigger.webhookMethods.default;
			assert.equal(await hook.create.call(ctx), true);
			assert.equal(mode === 'manual' ? state.testSubscription.subscriptionUrl : state.subscriptionUrl, ctx.getNodeWebhookUrl());
			const post = requests.find((request: any) => request.method === 'POST');
			assert.equal(post.body.url, ctx.getNodeWebhookUrl());
			assert.deepEqual(post.body.update_types, custom ? ['message_created'] : undefined);
			if (custom) assert.equal(post.body.secret, 'chosen-secret');
			assert.equal(await hook.checkExists.call(ctx), true);
			headers = { 'x-max-bot-api-secret': post.body.secret };
			assert.ok((await trigger.webhook.call(ctx)).workflowData);
			update = 'bot_started';
			const result = await trigger.webhook.call(ctx);
			if (custom) assert.equal(result.webhookResponse.skipped, true);
			else assert.ok(result.workflowData);
			headers = { 'x-max-bot-api-secret': 'wrong' };
			assert.equal((await trigger.webhook.call(ctx)).noWebhookResponse, true);
		}
	}
});

test('version 2 rejects an invalid selected path before registration', async () => {
	const ctx: any = { getNode: () => node(2, {}),
		getNodeParameter: (key: string, fallback: any) => key === 'additionalFields' ? { webhookPath: '../bad' } : fallback };
	await assert.rejects(trigger.webhookMethods.default.create.call(ctx), /path/i);
});

test('manual delivery uses the actual test URL and never accepts a production URL instead', async () => {
	const trigger = new MaxTrigger();
	const prod = 'https://host/webhook/id/webhook';
	const listener = 'https://host/webhook-test/id/webhook';
	for (const typeVersion of [1, 2]) {
		const state = { testSubscription: { subscriptionUrl: listener, generatedSecret: 'test-only' } };
		let activeUrl = listener;
		let header = 'test-only';
		const ctx = {
			getNode: () => ({ typeVersion }), getMode: () => 'manual',
			getWorkflowStaticData: () => state, getNodeParameter: (_: string, d: any) => d,
			getNodeWebhookUrl: () => prod, getWebhookResourceUrl: () => activeUrl,
			getBodyData: () => ({ update_type: 'message_created' }),
			getHeaderData: () => ({ 'x-max-bot-api-secret': header }),
			getResponseObject: () => ({ status: (s: number) => assert.equal(s, 401), json: () => {} }),
		};
		assert.ok((await trigger.webhook.call(ctx)).workflowData);
		header = 'wrong';
		assert.equal((await trigger.webhook.call(ctx)).noWebhookResponse, true);
		header = 'test-only';
		activeUrl = prod;
		assert.equal((await trigger.webhook.call(ctx)).noWebhookResponse, true);
	}
});

test('webhook URL expressions resolve for both versions', () => {
	for (const version of [1, 2]) {
		const params = version === 1 ? { webhookPath: 'max/orders-1' } : { additionalFields: { webhookPath: 'max/orders-1' } };
		assert.equal(url(version, params), 'https://host/webhook/max/orders-1');
		assert.equal(url(version, params, true), 'https://host/webhook-test/max/orders-1');
		assert.equal(url(version, {}), 'https://host/webhook/stable-id/webhook');
	}
});
