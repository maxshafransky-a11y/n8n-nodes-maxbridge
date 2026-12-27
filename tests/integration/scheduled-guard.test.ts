const assert = require('node:assert/strict');
const { test } = require('node:test');
const { maxApiRequest } = require('../../dist/nodes/Max/transport/maxApiRequest.js');

test('scheduled POST cannot be replayed by the transport on HTTP 429', async () => {
	for (const path of ['/scheduled-messages', 'scheduled-messages', ' /scheduled-messages?chat_id=-42 ', '/scheduled-messages/']) {
		let attempts = 0;
		const ctx = { helpers: { httpRequestWithAuthentication: async () => {
			if (++attempts === 1) throw { response: { status: 429 }, message: 'Rate limited' };
			return { success: true };
		} } };
		await assert.rejects(maxApiRequest(ctx, {}, 'POST', path));
		assert.equal(attempts, 1);
	}
});

test('GET queue and unrelated POST retain their existing HTTP 429 behavior', async () => {
	for (const [method, path] of [['GET', '/scheduled-messages'], ['POST', '/messages']]) {
		let attempts = 0;
		const ctx = { helpers: { httpRequestWithAuthentication: async () => {
			if (++attempts === 1) throw { httpCode: '429' };
			return { success: true };
		} } };
		await maxApiRequest(ctx, {}, method, path);
		assert.equal(attempts, 2);
	}
});

const { Max } = require('../../dist/nodes/Max/Max.node.js');
const { NodeHelpers } = require('n8n-workflow');
const uuid = '04c50f14-f669-40e0-94af-64d9907f4346';
const at = Date.now() + 86400000;
function guard(queue: unknown, config: any = {}) {
	const max = new Max();
	const calls: any[] = [];
	const rows = (config.rows ?? [{}]).map((row: any) => ({
		resource: 'rawApi', operation: 'call', httpMethod: 'POST', path: '/scheduled-messages',
		query: '{"chat_id":"-42"}', body: JSON.stringify({ text: 'test', scheduled_at: at }),
		checkScheduledQueue: true, idempotencyKey: uuid, ...row,
	}));
	const node = { name: 'MAX', type: 'max', typeVersion: 1, parameters: rows[0], retryOnFail: config.retry };
	const fields = rows.map((p: any) => NodeHelpers.getNodeParameters(max.description.properties, p, true, false,
		{ ...node, parameters: p }, max.description));
	const run = () => max.execute.call({
		getNode: () => node, getCredentials: async () => ({}), getInputData: () => rows.map(() => ({ json: {} })),
		getNodeParameter: (k: string, i: number, fallback: unknown) => fields[i][k] ?? fallback,
		continueOnFail: () => !!config.continue,
		helpers: { httpRequestWithAuthentication: async (_t: string, o: any) => {
			calls.push(o);
			if (o.method === 'GET') return queue;
			if (config.timeout) throw new Error('timeout');
			return { message: { body: { mid: 'saved' } } };
		} },
	});
	return { run, calls, fields };
}

test('guard checks the queue before POST, detects the same time regardless of text and preserves UUID', async () => {
	const f = guard({ messages: [{ scheduled_at: at + 1000 }] });
	const [[item]] = await f.run();
	assert.deepEqual(f.calls.map(c => c.method), ['GET', 'POST']);
	assert.deepEqual(f.calls[0].qs, { chat_id: '-42', count: 100 });
	assert.equal(f.calls[0].headers, undefined);
	assert.equal(f.calls[1].headers['Idempotency-Key'], uuid);
	assert.equal(item.json.message.body.mid, 'saved');
	const taken = guard({ messages: [{ scheduled_at: String(at), body: { text: 'another' } }] });
	await assert.rejects(taken.run(), /already scheduled/i);
	assert.equal(taken.calls.length, 1);
});
test('guard refuses malformed, truncated and unreadable queues before writing', async () => {
	for (const queue of [undefined, {}, { messages: [null] }, { messages: [{}] },
		{ messages: [{ scheduled_at: 'oops' }] }, { messages: [], marker: 'more' },
		{ messages: Array(100).fill({ scheduled_at: at + 1000 }) }]) {
		const f = guard(queue);
		await assert.rejects(f.run(), /queue/i);
		assert.deepEqual(f.calls.map(c => c.method), ['GET']);
	}
});
test('guard catches repeated keys and slots across input items, even after an ambiguous timeout', async () => {
	for (const row of [{ idempotencyKey: uuid.toUpperCase(), body: JSON.stringify({ text: 'other', scheduled_at: at + 1000 }) },
		{ idempotencyKey: '' }]) {
		const f = guard({ messages: [] }, { rows: [{}, row], continue: true, timeout: true });
		const [items] = await f.run();
		assert.ok(items[0].json.error);
		assert.match(items[1].json.error, /same|repeated/i);
		assert.equal(items[1].pairedItem.item, 1);
		assert.equal(f.calls.filter(c => c.method === 'POST').length, 1);
	}
});
test('guard rejects conflicting recipient, bad time and automatic retries and stays opt-in', async () => {
	for (const config of [{ retry: true }, { rows: [{ query: '{"user_id":2}' }] },
		{ rows: [{ query: '{"chat_id":-42,"user_id":2}' }] }, { rows: [{ body: '{}' }] },
		{ rows: [{ body: '{"scheduled_at":1}' }] }]) {
		const f = guard({}, config);
		await assert.rejects(f.run(), /Retry On Fail|scheduled_at|chat_id/);
		assert.equal(f.calls.length, 0);
	}
	const unguarded = guard({}, { rows: [{ checkScheduledQueue: false }], retry: true });
	await unguarded.run();
	assert.deepEqual(unguarded.calls.map(c => c.method), ['POST']);
	const other = guard({}, { rows: [{ path: '/messages' }] });
	await other.run();
	assert.deepEqual(other.calls.map(c => c.url), ['/messages']);
});

test('guard accepts numeric chat IDs and millisecond strings and blocks a repeat across fresh runs', async () => {
	const rows = [{ query: '{"chat_id":123}', body: JSON.stringify({ text: 'test', scheduled_at: String(at) }) }];
	const queue: { messages: any[] } = { messages: [] };
	const first = guard(queue, { rows });
	await first.run();
	assert.deepEqual(first.calls[0].qs, { chat_id: 123, count: 100 });
	queue.messages.push({ scheduled_at: at });
	const second = guard(queue, { rows });
	await assert.rejects(second.run(), /already scheduled/i);
	assert.deepEqual(second.calls.map(c => c.method), ['GET']);
});

test('guard checks earlier scheduled items even when their guard was off', async () => {
	for (const row of [{ body: JSON.stringify({ text: 'next', scheduled_at: at + 1000 }) }, { idempotencyKey: '' }]) {
		const f = guard({ messages: [] }, { rows: [{ checkScheduledQueue: false }, row], continue: true });
		const [items] = await f.run();
		assert.equal(items[0].json.message.body.mid, 'saved');
		assert.match(items[1].json.error, /same|repeated/i);
		assert.equal(f.calls.filter(c => c.method === 'POST').length, 1);
	}
});

test('a later protected slot accounts for normalized paths and an inline chat_id', async () => {
	for (const first of [{ path: ' /scheduled-messages/' }, { path: '/scheduled-messages?chat_id=-42', query: '{}' }]) {
		const f = guard({ messages: [] }, { rows: [{ ...first, checkScheduledQueue: false }, { idempotencyKey: '' }], continue: true });
		const [items] = await f.run();
		assert.match(items[1].json.error, /same|repeated/i);
		assert.equal(f.calls.filter(c => c.method === 'POST').length, 1);
	}
});

test('guard accepts an unambiguous inline chat_id and rejects conflicting recipients', async () => {
	for (const path of ['/scheduled-messages?chat_id=-42', 'scheduled-messages/?chat_id=-42', ' /scheduled-messages?chat_id=-42 ']) {
		const f = guard({ messages: [] }, { rows: [{ path, query: '{}' }] });
		await f.run();
		assert.deepEqual(f.calls.map(c => c.method), ['GET', 'POST']);
		assert.deepEqual(f.calls[0].qs, { chat_id: '-42', count: 100 });
		assert.equal(f.calls[1].headers['Idempotency-Key'], uuid);
	}
	for (const row of [
		{ path: '/scheduled-messages?chat_id=-42' },
		{ path: '/scheduled-messages?chat_id=-42&chat_id=-43', query: '{}' },
		{ path: '/scheduled-messages?chat_id=-42&user_id=1', query: '{}' },
		{ path: '/scheduled-messages?chat_id=-42?other', query: '{}' },
	]) {
		const f = guard({ messages: [] }, { rows: [row] });
		await assert.rejects(f.run(), /chat_id/);
		assert.equal(f.calls.length, 0);
	}
});

test('mixed retries fail before the first scheduled write', async () => {
	const f = guard({messages:[]}, { retry:true, rows:[{checkScheduledQueue:false,idempotencyKey:''},{}] });
	await assert.rejects(f.run(), /Retry On Fail/);
	assert.equal(f.calls.length,0);
});

for (const host of ['platform-api.max.ru', 'platform-api2.max.ru']) {
	test('old full scheduled POST URLs keep optional protections on ' + host, async () => {
		const path = 'https://' + host + '/scheduled-messages';
		const legacy = guard({}, { rows: [{ path, checkScheduledQueue: false, idempotencyKey: '' }] });
		await legacy.run();
		assert.deepEqual(legacy.calls.map(c => c.method), ['POST']);
		assert.equal(legacy.calls[0].url, '/scheduled-messages');
		assert.equal(legacy.calls[0].headers, undefined);
		const row = { path: path + '/?chat_id=-42', query: '{}' };
		const free = guard({ messages: [] }, { rows: [row] });
		await free.run();
		assert.deepEqual(free.calls.map(c => c.method), ['GET', 'POST']);
		assert.equal(free.calls[0].qs.chat_id, '-42');
		assert.equal(free.calls[1].headers['Idempotency-Key'], uuid);
		const busy = guard({ messages: [{ scheduled_at: at }] }, { rows: [row] });
		await assert.rejects(busy.run(), /already scheduled/);
		assert.deepEqual(busy.calls.map(c => c.method), ['GET']);
		const mixed = guard({}, { retry: true, rows: [{ path: '/messages' }, { path }] });
		await assert.rejects(mixed.run(), /Retry On Fail/);
		assert.equal(mixed.calls.length, 0);
	});
}

test('scheduled path aliases cannot silently lose a guard or key', async () => {
	for (const path of ['./scheduled-messages','/x/../scheduled-messages','/scheduled-messages#','https://platform-api.max.ru.untrusted.invalid/scheduled-messages','https://platform-api.max.ru/x/../scheduled-messages','\\scheduled-messages']) {
		const f = guard({messages:[{scheduled_at:at}]},{rows:[{path}]});
		await assert.rejects(f.run());
		assert.equal(f.calls.length,0);
	}
});

test('encoded or repeated scheduled delimiters cannot drop scheduling protection', async () => {
	for (const path of ['/scheduled-messages//','/scheduled-messages%2F','/%73cheduled-messages']) {
		const f = guard({messages:[]},{rows:[{path}]});
		await assert.rejects(f.run());
		assert.equal(f.calls.length,0);
	}
});

test('stored queue flag cannot block an unrelated Raw POST batch', async () => {
	const rows = [{ path: '/messages' }, { path: '/messages?chat_id=-42' }];
	const f = guard({}, { rows, retry: true });
	for (const fields of f.fields) fields.checkScheduledQueue = true;
	await f.run();
	assert.deepEqual(f.calls.map((call: any) => call.method), ['POST', 'POST']);
});

for (const path of ['./scheduled-messages', 'https://platform-api.max.ru/./scheduled-messages',
	'https://platform-api2.max.ru/%73cheduled-messages', '/x/../scheduled-messages', '/%73cheduled-messages',
	'/scheduled-messages%2F', '/scheduled-messages//']) {
	test('mixed retry batches reject scheduled alias before earlier writes: ' + path, async () => {
		for (const first of ['/scheduled-messages', '/messages']) for (const flag of [true, false]) {
			for (const keep of [false, true]) {
				const f = guard({ messages: [] }, { retry: true, continue: keep, rows: [
					{ path: first, checkScheduledQueue: false, idempotencyKey: '' }, { path },
				] });
				// Expressions can return different flags and paths for each row.
				f.fields[1].checkScheduledQueue = flag;
				if (keep) {
					const rows = (await f.run())[0];
					assert.equal(rows.length, 2);
					for (const row of rows) assert.ok(row.json.error);
				} else await assert.rejects(f.run(), /scheduled-messages|Retry On Fail/);
				assert.equal(f.calls.length, 0);
			}
		}
	});
}
