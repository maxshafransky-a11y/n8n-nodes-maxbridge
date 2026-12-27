const { test } = require('node:test');
const assert = require('node:assert/strict');
const { MaxTrigger } = require('../../dist/nodes/MaxTrigger/MaxTrigger.node');
const hooks = new MaxTrigger().webhookMethods.default;
const a = 'https://fixture.invalid/webhook/a';
const b = 'https://fixture.invalid/webhook/b';
const c = 'https://fixture.invalid/webhook/c';

function scenario(version: number) {
	const remote = new Map<string, any>();
	const writes: string[] = [];
	let time = 1700000000000;
	let state: any = {};
	const f = {
		path: a, remote, writes,
		read: () => Array.from(remote.values()),
		reply: (_method: string, _url: string): any => ({ success: true }),
		restore: () => { state = JSON.parse(JSON.stringify(state)); },
		state: () => state,
		async activate() { return await hooks.checkExists.call(ctx) || await hooks.create.call(ctx); },
		remove: () => hooks.delete.call(ctx),
		cleanup: () => hooks.delete.call({ ...ctx, getMode: () => 'internal' }),
	};
	const ctx = {
		getNode: () => ({ name: 'MAX', typeVersion: version }),
		getMode: () => 'trigger', getActivationMode: () => 'init',
		getWorkflowStaticData: () => state, getNodeWebhookUrl: () => f.path,
		getCredentials: async () => ({}),
		getNodeParameter: (k: string, d: unknown) => ['events', 'updateTypes'].includes(k) ? ['message_created'] : d,
		helpers: { httpRequestWithAuthentication: async (_, r) => {
			if (r.method === 'GET') return { subscriptions: f.read() };
			const url = r.body?.url ?? r.qs.url;
			writes.push(r.method + ' ' + url);
			if (r.method === 'POST') remote.set(url, { url, time: ++time, update_types: r.body.update_types });
			else remote.delete(url);
			return f.reply(r.method, url);
		} },
	};
	return f;
}
const lost = () => { throw Object.assign(new Error('lost reply'), { code: 'ETIMEDOUT' }); };

for (const version of [1, 2]) {
	for (const failure of [500, 503, 504, 'empty', 'malformed', 'timeout']) {
		test('unacknowledged POST blocks automatic registration v' + version + ' ' + failure, async () => {
			const f = scenario(version);
			f.read = () => [];
			f.reply = () => {
				if (typeof failure === 'number') throw { response: { status: failure } };
				if (failure === 'timeout') lost();
				return failure === 'empty' ? '' : {};
			};
			await assert.rejects(f.activate());
			await f.cleanup();
			f.restore();
			await assert.rejects(f.activate());
			assert.deepEqual(f.writes, ['POST ' + a]);
			assert.equal(f.state().unconfirmedUrl, a);
		});
	}

	for (const next of [b, c]) {
		test('failed reconciliation preserves both identities before ' + next + ' v' + version, async () => {
			const f = scenario(version);
			await f.activate();
			const original = f.state().generatedSecret;
			f.path = b;
			const current = f.read;
			f.reply = (method) => {
				if (method === 'DELETE') {
					f.read = () => { throw { response: { status: 503 } }; };
					lost();
				}
				return { success: true };
			};
			await assert.rejects(f.activate());
			f.restore();
			await f.cleanup();
			f.path = next;
			f.read = next === b ? () => [] : current;
			await assert.rejects(f.activate());
			assert.deepEqual(f.writes, ['POST ' + a, 'POST ' + b, 'DELETE ' + a]);
			assert.equal(f.state().subscriptionUrl, a);
			assert.equal(f.state().generatedSecret, original);
			assert.equal(f.state().unconfirmedUrl, b);
			assert.deepEqual([...f.remote.keys()], [b]);
		});
	}

	test('a stale list after DELETE cannot retire the only live URL v' + version, async () => {
		const f = scenario(version);
		await f.activate();
		const old = f.remote.get(a);
		f.path = b;
		f.reply = (method) => {
			if (method === 'DELETE') {
				const current = f.read;
				f.read = () => { f.read = current; return [old, ...current()]; };
				lost();
			}
			return { success: true };
		};
		await f.activate().catch(() => {});
		assert.deepEqual([...f.remote.keys()], [b]);
		assert.ok(f.state().unconfirmedUrl === b || f.state().subscriptionUrl === b);
	});

	for (const change of ['none', 'timestamp', 'events', 'stale-second-read']) {
		test('resume a confirmed move without writing v' + version + ' ' + change, async () => {
			const f = scenario(version);
			await f.activate();
			const read = f.read;
			const old = f.remote.get(a);
			f.path = b;
			f.reply = method => {
				if (method === 'DELETE') {
					f.read = () => { throw { response: { status: 503 } }; };
					lost();
				}
				return { success: true };
			};
			await assert.rejects(f.activate());
			f.restore();
			f.read = read;
			const prepared = f.state().pendingMove.generatedSecret;
			if (change === 'timestamp') f.remote.get(b).time++;
			if (change === 'events') f.remote.get(b).update_types = ['bot_started'];
			if (change === 'stale-second-read') {
				let reads = 0;
				f.read = () => ++reads > 1 ? [old, ...read()] : read();
			}
			if (change === 'none') {
				assert.equal(await f.activate(), true);
				assert.equal(f.state().subscriptionUrl, b);
				assert.ok(f.state().generatedSecret === prepared);
				assert.equal(f.state().unconfirmedUrl, undefined);
			} else {
				await assert.rejects(f.activate());
				assert.equal(f.state().subscriptionUrl, a);
				assert.equal(f.state().unconfirmedUrl, b);
			}
			assert.deepEqual(f.writes, ['POST ' + a, 'POST ' + b, 'DELETE ' + a]);
		});
	}

	test('a replacement at the old address before DELETE remains untouched v' + version, async () => {
		const f = scenario(version);
		await f.activate();
		const read = f.read;
		let checks = 0;
		f.path = b;
		f.read = () => {
			if (f.remote.has(b) && ++checks === 2) f.remote.get(a).time += 10;
			return read();
		};
		await assert.rejects(f.activate());
		assert.deepEqual(f.writes, ['POST ' + a, 'POST ' + b, 'DELETE ' + b]);
		assert.deepEqual([...f.remote.keys()], [a]);
		assert.equal(f.state().subscriptionUrl, a);
		await assert.rejects(f.remove());
	});

	test('a previously absent address returns on the final preflight v' + version, async () => {
		const f = scenario(version);
		await f.activate();
		const read = f.read;
		f.read = () => [];
		await f.remove();
		f.restore();
		f.path = b;
		let checks = 0;
		f.read = () => ++checks < 3 ? [] : read();
		await assert.rejects(f.activate());
		assert.deepEqual(f.writes, ['POST ' + a]);
		assert.equal(f.state().unconfirmedUrl, a);
	});

	for (const when of ['before-post', 'before-delete', 'explicit', 'unconfirmed']) {
		test('one stale list does not lose a known address v' + version + ' ' + when, async () => {
			const f = scenario(version);
			if (when === 'unconfirmed') {
				f.reply = lost;
				await assert.rejects(f.activate());
				f.reply = () => ({ success: true });
			} else await f.activate();
			const current = f.read;
			let read = 0;
			f.read = () => {
				read++;
				if (read === (when === 'explicit' ? 1 : when === 'before-delete' ? 5 : 2))
					return current().filter(entry => entry.url !== a);
				return current();
			};
			if (when === 'explicit') await f.remove().catch(() => {});
			f.restore();
			f.path = b;
			const ok = await f.activate().catch(() => false);
			if (ok) assert.deepEqual([...f.remote.keys()], [b]);
			else assert.ok(f.state().subscriptionUrl === a || f.state().unconfirmedUrl === a);
			if (when === 'unconfirmed') assert.deepEqual(f.writes, ['POST ' + a]);
		});
	}
}

for (const time of [1700000000001, undefined]) {
	test('URL-only 0.1.5 restore or removal cannot replace a different event set time=' + time, async () => {
		const f = scenario(1);
		f.state().subscriptionUrl = a;
		f.remote.set(a, { url: a, time, update_types: ['bot_started'] });
		await assert.rejects(f.activate());
		f.restore();
		await assert.rejects(f.remove());
		assert.deepEqual(f.writes, []);
		assert.equal(f.state().subscriptionTime, undefined);
	});
}
