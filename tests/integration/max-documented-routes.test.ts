const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Max } = require('../../dist/nodes/Max/Max.node');
const { MaxTrigger } = require('../../dist/nodes/MaxTrigger/MaxTrigger.node');

// Transport fixtures from https://dev.max.ru/docs-api. No requests leave the test process.
const routes: [string, object?, object?][] = [
	['GET /me'],
	['PATCH /me/commands', {}, { commands: [{ name: 'help', description: 'Help' }] }],
	['GET /chats/-42'],
	['PATCH /chats/-42', {}, { title: 'Fixture' }],
	['POST /chats/-42/actions', {}, { action: 'typing_on' }],
	['GET /chats/-42/pin'],
	['PUT /chats/-42/pin', {}, { message_id: 'mid.demo' }],
	['DELETE /chats/-42/pin'],
	['GET /chats/-42/members/me'],
	['DELETE /chats/-42/members/me'],
	['GET /chats/-42/members/admins'],
	['POST /chats/-42/members/admins', {}, { admins: [{ user_id: 7, permissions: ['read_all_messages', 'write'] }] }],
	['DELETE /chats/-42/members/admins/7'],
	['GET /chats/-42/members'],
	['POST /chats/-42/members', {}, { user_ids: [7] }],
	['DELETE /chats/-42/members', { user_id: 7 }],
	['GET /subscriptions'],
	['POST /subscriptions', {}, { url: 'https://example.invalid/demo', update_types: ['message_created'] }],
	['DELETE /subscriptions', { url: 'https://example.invalid/demo' }],
	['GET /updates', { timeout: 1 }],
	['POST /uploads', { type: 'file' }],
	['GET /messages', { chat_id: -42 }],
	['POST /messages', { chat_id: -42 }, { text: 'Demo' }],
	['PUT /messages', { message_id: 'mid.demo' }, { text: 'Edit' }],
	['DELETE /messages', { message_id: 'mid.demo' }],
	['GET /messages/mid.demo'],
	['GET /videos/video-demo'],
	['POST /answers', { callback_id: 'button' }, { notification: 'OK' }],
	['GET /messages/mid.demo/comments', { count: 5 }],
	['POST /messages/mid.demo/comments', {}, { text: 'Demo' }],
	['PUT /messages/mid.demo/comments', { comment_id: 'mid.comment' }, { text: 'Edit' }],
	['DELETE /messages/mid.demo/comments', { comment_id: 'mid.comment' }],
	['GET /messages/mid.demo/comments/mid.comment'],
	['GET /scheduled-messages', { chat_id: -42 }],
	['POST /scheduled-messages', { chat_id: -42 }, { text: 'Demo', scheduled_at: 2000000000000 }],
	['PUT /scheduled-messages', { message_id: 'mid.demo' }, { text: 'Edit', scheduled_at: 2000000000000 }],
	['DELETE /scheduled-messages', { message_id: 'mid.demo' }],
	['GET /scheduled-messages/mid.demo'],
];

for (const [apiDomain, host] of [['api2', 'platform-api2.max.ru'], ['legacy', 'platform-api.max.ru']]) {
	test('Raw API routes, inputs and refusal handling on ' + host, async () => {
		const action = new Max();
		assert.equal(new Set(routes.map(([route]) => route)).size, 38);
		for (const [route, query = {}, body = {}] of routes) {
			const [httpMethod, path] = route.split(' ');
			const values = { resource: 'rawApi', httpMethod, path, query: JSON.stringify(query), body: JSON.stringify(body) };
			const input = Object.freeze({ json: Object.freeze({ route }) });
			const calls: any[] = [];
			const ctx = {
				getNode: () => ({ name: 'MAX', typeVersion: 1 }), getCredentials: async () => ({ apiDomain }),
				getInputData: () => [input], continueOnFail: () => false,
				getNodeParameter: (name, _index, fallback) => values[name] ?? fallback,
				helpers: { httpRequestWithAuthentication: async (auth, request) => {
					calls.push({ auth, request });
					if (calls.length === 2) throw { response: { status: 403 } };
					return { route };
				} },
			};
			const [[result]] = await action.execute.call(ctx);
			assert.equal(result.json.route, route);
			assert.deepEqual(result.pairedItem, { item: 0 });
			await assert.rejects(action.execute.call(ctx), error => error.name === 'NodeApiError');
			assert.equal(calls.length, 2, route);
			for (const { auth, request } of calls) {
				assert.equal(auth, 'maxApi');
				assert.equal(request.baseURL, 'https://' + host);
				assert.equal(request.method, httpMethod);
				assert.equal(request.url, path);
				assert.deepEqual(request.qs ?? {}, query, route);
				assert.deepEqual(request.body ?? {}, body, route);
				assert.equal(!!request.agentOptions?.ca, apiDomain === 'api2');
			}
		}
	});
}

const events = [
	'bot_added',
	'bot_started',
	'bot_stopped',
	'bot_removed',
	'chat_title_changed',
	'dialog_cleared',
	'dialog_muted',
	'dialog_unmuted',
	'dialog_removed',
	'message_callback',
	'message_created',
	'message_edited',
	'message_removed',
	'comment_created',
	'comment_edited',
	'comment_removed',
	'user_added',
	'user_removed',
	'scheduled_message_created',
	'scheduled_message_edited',
	'scheduled_message_removed',
	'scheduled_message_failed',
	'bot_admin_permissions_changed',
];
for (const version of [1, 2]) {
	test('each documented MAX event is selectable and preserved v' + version, async () => {
		const trigger = new MaxTrigger();
		const field = version === 1 ? 'updateTypes' : 'events';
		const options = trigger.description.properties.find(p => p.name === field).options;
		assert.deepEqual(options.map(o => o.value).sort(), events.slice().sort());
		for (const type of events) {
			const payload = Object.freeze({ update_type: type, timestamp: 1700000000000, extra: { data: 'preserve' } });
			const ctx = {
				getNode: () => ({ name: 'MAX', typeVersion: version }),
				getNodeParameter: (name, fallback) => ({ [field]: [type], webhookSecret: 'fixture',
					additionalFields: { webhookSecret: 'fixture' } })[name] ?? fallback,
				getBodyData: () => payload, getHeaderData: () => ({ 'x-max-bot-api-secret': 'fixture' }),
			};
			const result = await trigger.webhook.call(ctx);
			assert.deepEqual(result.workflowData, [[{ json: { ...payload, updateType: type } }]]);
			const other = await trigger.webhook.call({ ...ctx, getBodyData: () => ({ update_type: 'different' }) });
			assert.equal(other.webhookResponse.skipped, true);
			assert.equal(other.workflowData, undefined);
		}
	});
}
