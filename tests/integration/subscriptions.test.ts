const assert = require('node:assert/strict');
const { MaxTrigger } = require('../../dist/nodes/MaxTrigger/MaxTrigger.node.js');

async function main() {
	const trigger = new MaxTrigger();
	const filters = trigger.description.properties.find((p: any) => p.name === 'updateTypes').options;
	assert.equal(new Set(filters.map((f: any) => f.value)).size, 23);
	for (const suffix of ['created', 'edited', 'removed', 'failed']) {
		assert.ok(filters.some((f: any) => f.value === 'scheduled_message_' + suffix));
	}
	assert.equal(trigger.description.displayName, 'MAX Bridge Trigger');
	const url = 'https://example.test/hook';
	const hook = trigger.webhookMethods.default;
	let state: Record<string, unknown> = { subscriptionUrl: url, subscriptionTime: 1700000000000 };
	let params: Record<string, unknown> = { updateTypes: ['comment_created'] };
	let stored = { url, time: 1700000000000, update_types: ['message_created'] };
	let sent: any;
	let success = true;
	let registered = true;
	let status = 200;
	let headers: Record<string, string> = {};
	const ctx = {
		getCredentials: async () => ({}),
		getNodeWebhookUrl: () => url,
		getWorkflowStaticData: () => state,
		getNodeParameter: (k: string, d: unknown) => params[k] ?? d,
		getBodyData: () => ({ update_type: 'comment_created' }),
		getHeaderData: () => headers,
		getResponseObject: () => ({
			json: (data: any) => assert.match(data.message, /invalid/i),
			status: (s: number) => {
				status = s;
			},
		}),
		helpers: {
			httpRequestWithAuthentication: async (_: string, req: any) => {
				if (req.method !== 'GET') {
					sent = req;
					if (success) registered = req.method === 'POST';
					if (success && registered) stored = { url: req.body.url, time: 1700000000000, update_types: req.body.update_types ?? [] };
					return { success };
				}
				if (!registered) return { subscriptions: [] };
				return { subscriptions: [{ url: 'https://other.test' }, stored] };
			},
		},
	};
	assert.equal(await hook.checkExists.call(ctx), false);
	await hook.create.call(ctx);
	const secret = sent.body.secret;
	assert.ok(typeof secret === 'string' && /^[a-zA-Z0-9_-]{16,256}$/.test(secret));
	state = JSON.parse(JSON.stringify(state));
	stored = { url, time: 1700000000000, update_types: ['comment_created'] };
	assert.equal(await hook.checkExists.call(ctx), true);
	const denied = await trigger.webhook.call(ctx);
	assert.ok(!denied.workflowData);
	assert.equal(denied.noWebhookResponse, true);
	assert.equal(status, 401);
	headers = { 'x-max-bot-api-secret': secret };
	assert.ok((await trigger.webhook.call(ctx)).workflowData);
	params.updateTypes = ['bot_started'];
	assert.equal(await hook.checkExists.call(ctx), false);
	await hook.create.call(ctx);
	assert.ok(sent.body.secret === secret);
	await hook.delete.call(ctx);
	assert.equal(sent.method, 'DELETE');
	assert.deepEqual(sent.qs, { url });
	await hook.create.call(ctx);
	assert.ok(sent.body.secret === secret);
	params = { webhookSecret: 'user-chosen' };
	stored.update_types = [];
	await hook.create.call(ctx);
	assert.ok(sent.body.secret === params.webhookSecret);
	assert.ok(!JSON.stringify(state).includes('user-chosen'));
	assert.equal(await hook.checkExists.call(ctx), true);
	params.webhookSecret = 'new-secret';
	assert.equal(await hook.checkExists.call(ctx), false);
	success = false;
	const previous = JSON.stringify(state);
	await assert.rejects(hook.create.call(ctx), /subscription/i);
	await assert.rejects(hook.delete.call(ctx), /subscription/i);
	assert.deepEqual(state, { ...JSON.parse(previous), removalPending: true });
	stored.update_types = ['comment_created'];
	// An older server may omit time until the first successful registration.
	delete stored.time;
	state = { subscriptionUrl: url };
	params = { updateTypes: ['comment_created'] };
	headers = {};
	// The pre-upgrade registration still works until n8n runs activation.
	assert.ok((await trigger.webhook.call(ctx)).workflowData);
	assert.equal(await hook.checkExists.call(ctx), false);
	state = { subscriptionUrl: url };
	params.webhookSecret = 'existing';
	assert.equal(await hook.checkExists.call(ctx), false);
	assert.deepEqual(state, { subscriptionUrl: url });
	success = true;
	await hook.create.call(ctx);
	assert.equal(await hook.checkExists.call(ctx), true);
	params.webhookSecret = 'rotated';
	assert.equal(await hook.checkExists.call(ctx), false);
	console.log('subscription lifecycle checks passed');
}
main().catch((err) => {
	console.error(err);
	process.exitCode = 1;
});
