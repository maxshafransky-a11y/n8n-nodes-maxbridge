// Runs inside an offline n8n image against two extracted package archives.
const assert = require('node:assert/strict');
const { NodeHelpers } = require('n8n-workflow');
const legacyDir = '/tmp/legacy/package';
const candidateDir = '/tmp/candidate/package';
const oldTrigger = new (require(legacyDir + '/dist/nodes/MaxTrigger/MaxTrigger.node').MaxTrigger)();
const newTrigger = new (require(candidateDir + '/dist/nodes/MaxTrigger/MaxTrigger.node').MaxTrigger)();
const url = 'https://fixture.invalid/webhook/old/webhook';
let stage = 'setup';

function fixture(initialSecret: string) {
	const state: any = {};
	let secret = initialSecret;
	let subscription: any = {};
	const requests: string[] = [];
	const ctx: any = {
		getWorkflowStaticData: () => state,
		getMode: () => 'trigger',
		getNode: () => ({ name: 'MAX', typeVersion: 1 }),
		getNodeWebhookUrl: () => url,
		getCredentials: async () => ({}),
		getNodeParameter: (name: string, fallback: any) =>
			name === 'webhookSecret' ? secret : name === 'updateTypes' ? ['message_created'] : fallback,
		helpers: { httpRequestWithAuthentication: async (_: string, request: any) => {
			requests.push(request.method);
			if (request.method === 'POST') {
				subscription = JSON.parse(JSON.stringify(request.body));
				return { success: true };
			}
			if (request.method === 'GET') {
				return { subscriptions: [{ url: subscription.url, update_types: subscription.update_types, time: 1700000000000 }] };
			}
			throw new Error('Unexpected method');
		} },
	};
	const deliver = (trigger: any) => trigger.webhook.call({
		...ctx,
		getHeaderData: () => subscription.secret ? { 'x-max-bot-api-secret': subscription.secret } : {},
		getBodyData: () => ({ update_type: 'message_created' }),
		getResponseObject: () => ({ json: () => {}, status: () => {} }),
	});
	return { ctx, state, requests, deliver, setSecret: (value: string) => { secret = value; } };
}

async function migration(initial: string, after: string, title: string) {
	stage = title;
	const f = fixture(initial);
	await oldTrigger.webhookMethods.default.create.call(f.ctx);
	assert.deepEqual(Object.keys(f.state), ['subscriptionUrl']);
	assert.ok((await f.deliver(oldTrigger)).workflowData, 'old trigger delivery');
	f.requests.length = 0;
	f.setSecret(after);
	const exists = await newTrigger.webhookMethods.default.checkExists.call(f.ctx);
	if (!exists) await newTrigger.webhookMethods.default.create.call(f.ctx);
	assert.equal(exists, false);
	assert.deepEqual(f.requests, ['GET', 'GET', 'POST', 'GET']);
	assert.ok((await f.deliver(newTrigger)).workflowData, 'candidate trigger delivery');
	console.log(title + ': old and candidate delivery passed');
}

async function restore(secret: string, title: string) {
	stage = title;
	const f = fixture(secret);
	await oldTrigger.webhookMethods.default.create.call(f.ctx);
	f.requests.length = 0;
	f.ctx.getActivationMode = () => 'init';
	assert.equal(await newTrigger.webhookMethods.default.checkExists.call(f.ctx), true);
	assert.deepEqual(f.requests, ['GET']);
	assert.equal(f.state.subscriptionTime, 1700000000000);
	assert.ok((await f.deliver(newTrigger)).workflowData, 'restored trigger delivery');
	console.log(title + ': restored without a write');
}

async function send(dir: string) {
	const version = require(dir + '/package.json').version;
	stage = 'legacy send ' + version;
	const node = new (require(dir + '/dist/nodes/Max/Max.node').Max)();
	const params: any = { resource: 'message', operation: 'send', recipientType: 'chat', chatId: '-42', text: 'test',
		additionalFields: { linkJson: JSON.stringify({ type: 'forward', mid: 'm.42' }) } };
	let sent = false;
	const ctx = {
		getInputData: () => [{ json: {} }], getNode: () => ({ name: 'Max' }),
		getCredentials: async () => ({}), continueOnFail: () => false,
		getNodeParameter: (key: string, _: number, fallback: any) => params[key] ?? fallback,
		helpers: { httpRequestWithAuthentication: async (_: string, request: any) => {
			sent = !!request.body.text && request.body.link?.type === 'forward';
			return { message: { body: { mid: 'm.1' } } };
		} },
	};
	await node.execute.call(ctx);
	assert.ok(sent, 'legacy send reached the stub');
	console.log('legacy Send passed: ' + version);
}

async function main() {
	assert.equal(require(legacyDir + '/package.json').version, '0.1.5');
	const saved = { updateTypes: ['message_created'], webhookSecret: 'fixture-secret' };
	const node = { name: 'MAX', type: 'maxTrigger', typeVersion: 1, parameters: saved };
	for (const trigger of [oldTrigger, newTrigger]) {
		const resolved = NodeHelpers.getNodeParameters(trigger.description.properties, saved, true, false, node, trigger.description);
		assert.deepEqual(resolved.updateTypes, saved.updateTypes);
		assert.equal(resolved.webhookSecret, saved.webhookSecret);
	}
	await migration('', '', 'no manual secret');
	await migration('original', 'original', 'unchanged manual secret');
	await migration('', 'new-one', 'added manual secret');
	await migration('original', 'new-one', 'changed manual secret');
	await migration('original', '', 'removed manual secret');
	await restore('', 'init without manual secret');
	await restore('original', 'init with manual secret');
	await send(legacyDir);
	await send(candidateDir);
}

main().catch((error: any) => {
	const location = (error.stack || '').split('\n').find((line: string) => line.includes('legacy-compat.ts:'))?.trim();
	console.error('Compatibility failure:', stage, error.name, location);
	process.exitCode = 1;
});
