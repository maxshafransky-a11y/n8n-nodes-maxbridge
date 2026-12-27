const assert = require('node:assert/strict');
const { test } = require('node:test');
const { MaxTrigger } = require('../../dist/nodes/MaxTrigger/MaxTrigger.node.js');
const trigger = new MaxTrigger();
const url = 'https://test.invalid/webhook/fixture';

for (const nextUrl of ['https://test.invalid/webhook/changed', 'https://other.invalid/webhook/fixture']) {
	for (const version of [1, 2]) {
		test(`legacy allowance is bound to the original URL during and after an uncertain replacement, v${version}, ${nextUrl}`, async () => {
			const state: any = { subscriptionUrl: url };
			let status = 200;
			let currentUrl = url;
			let during: any;
			const ctx: any = {
				getNode: () => ({ name: 'MAX', typeVersion: version }),
				getNodeWebhookUrl: () => currentUrl,
				getCredentials: async () => ({}),
				getWorkflowStaticData: () => state,
				getNodeParameter: (_key: string, def: unknown) => def,
				getHeaderData: () => ({}),
				getBodyData: () => ({ update_type: 'message_created' }),
				getResponseObject: () => ({ status: (s: number) => { status = s; }, json: () => {} }),
				helpers: { httpRequestWithAuthentication: async (_type: string, options: any) => {
					if (options.method === 'GET') return { subscriptions: [] };
					during = await trigger.webhook.call(ctx);
					throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' });
				} },
			};
			assert.ok((await trigger.webhook.call(ctx)).workflowData);
			currentUrl = nextUrl;
			await assert.rejects(trigger.webhookMethods.default.create.call(ctx));
			assert.equal(during.workflowData, undefined);
			assert.equal(status, 401);
			status = 200;
			assert.equal((await trigger.webhook.call(ctx)).workflowData, undefined);
			assert.equal(status, 401);
			ctx.getHeaderData = () => ({ host: 'test.invalid', 'x-forwarded-host': 'test.invalid' });
			status = 200;
			assert.equal((await trigger.webhook.call(ctx)).workflowData, undefined);
			assert.equal(status, 401);
			currentUrl = undefined;
			status = 200;
			assert.equal((await trigger.webhook.call(ctx)).workflowData, undefined);
			assert.equal(status, 401);
			currentUrl = url;
			status = 200;
			assert.ok((await trigger.webhook.call(ctx)).workflowData);
			assert.equal(status, 200);
		});
	}
}

test('legacy URL still authenticates when n8n saves before the registration reply', async () => {
	const state: any = { subscriptionUrl: url };
	let snapshot: any;
	let sent = '';
	let status = 200;
	let headers: Record<string, string> = {};
	const ctx = {
		getNodeWebhookUrl: () => url,
		getCredentials: async () => ({}),
		getWorkflowStaticData: () => state,
		getNodeParameter: (_key: string, def: unknown) => def,
		getHeaderData: () => headers,
		getBodyData: () => ({ update_type: 'message_created' }),
		getResponseObject: () => ({ status: (s: number) => { status = s; }, json: () => {} }),
		helpers: { httpRequestWithAuthentication: async (_type: string, o: any) => {
			if (o.method === 'GET') return { subscriptions: [{ url, time: 1700000000000, update_types: [] }] };
			assert.equal(o.method, 'POST');
			sent = o.body.secret;
			snapshot = JSON.parse(JSON.stringify(state));
			return { success: true };
		} },
	};
	const hook = trigger.webhookMethods.default;
	assert.ok((await trigger.webhook.call(ctx)).workflowData);
	assert.equal(await hook.checkExists.call(ctx), false);
	await hook.create.call(ctx);
	assert.ok(sent.length > 0);
	const saved = { ...ctx, getWorkflowStaticData: () => snapshot };
	for (const value of ['', 'invalid', sent]) {
		headers = value ? { 'x-max-bot-api-secret': value } : {};
		status = 200;
		const reply = await trigger.webhook.call(saved);
		assert.equal(status, value === sent ? 200 : 401);
		assert.equal(!!reply.workflowData, value === sent);
	}
	assert.equal(snapshot.subscriptionUrl, url);
	assert.equal(await hook.checkExists.call(saved), false);
	const previous = sent;
	await assert.rejects(hook.create.call(saved), /ownership/i);
	assert.equal(snapshot.unconfirmedUrl, url);
	assert.ok(previous === sent);
	assert.equal(await hook.checkExists.call(saved), false);
});

for (const failure of ['timeout', 'empty', 'rejected']) {
	test(`legacy registration distinguishes an uncertain result from a refusal: ${failure}`, async () => {
		const state: any = { subscriptionUrl: url, unrelated: 'before' };
		let intermediate: any;
		const ctx: any = {
			getNode: () => ({ name: 'MAX' }),
			getNodeWebhookUrl: () => url,
			getCredentials: async () => ({}),
			getWorkflowStaticData: () => state,
			getNodeParameter: (_key: string, def: unknown) => def,
			helpers: { httpRequestWithAuthentication: async (_type: string, options: any) => {
				if (options.method === 'GET') return { subscriptions: [] };
				intermediate = JSON.parse(JSON.stringify(state));
				state.unrelated = 'changed while waiting';
				if (failure === 'timeout') throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' });
				if (failure === 'empty') return {};
				return { success: false };
			} },
		};
		await assert.rejects(trigger.webhookMethods.default.create.call(ctx));
		assert.ok(intermediate.generatedSecret);
		assert.equal(intermediate.manualSecret, undefined);
		assert.equal(state.unrelated, 'changed while waiting');
		assert.equal(state.subscriptionUrl, url);
		assert.equal(state.manualSecret, undefined);
		if (failure === 'rejected') {
			assert.ok(state.generatedSecret === undefined);
			return;
		}
		assert.ok(state.generatedSecret === intermediate.generatedSecret);
		let status = 200;
		ctx.getHeaderData = () => ({});
		ctx.getResponseObject = () => ({ status: (s: number) => { status = s; }, json: () => {} });
		assert.equal((await trigger.webhook.call(ctx)).workflowData, undefined);
		assert.equal(status, 401);
		ctx.helpers.httpRequestWithAuthentication = async (_type: string, o: any) => {
			if (o.method === 'GET') return { subscriptions: [{ url, time: 1700000000000, update_types: [] }] };
			assert.ok(o.body.secret === intermediate.generatedSecret);
			return { success: true };
		};
		const hook = trigger.webhookMethods.default;
		assert.equal(await hook.checkExists.call(ctx), false);
		await assert.rejects(hook.create.call(ctx), /ownership/i);
		assert.equal(state.unconfirmedUrl, url);
	});
}
