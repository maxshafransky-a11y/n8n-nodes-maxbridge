const assert = require('node:assert/strict');
const { executeAdditionalResource } = require('../../dist/nodes/Max/actions/resources.js');
const ctx = (params, handler) => ({
	getInputData: () => [{ json: { unchanged: true } }],
	getNode: () => ({ name: 'Max', type: 'max', typeVersion: 1 }),
	getNodeParameter: (k, i, d) => (Object.hasOwn(params, k) ? params[k] : d),
	continueOnFail: () => false,
	helpers: { httpRequestWithAuthentication: async (_c, req) => handler(req) },
});
(async () => {
	const node = new (require('../../dist/nodes/Max/Max.node.js').Max)();
	const resourceField = node.description.properties.find((p) => p.name === 'resource');
	for (const value of ['chat', 'bot', 'video']) assert(resourceField.options.some((o) => o.value === value));
	const messageOp = node.description.properties.find(
		(p) => p.name === 'operation' && p.displayOptions?.show?.resource?.includes('message'),
	);
	assert(messageOp.options.some((o) => o.value === 'getAll'));
	const writes = [];
	const menu = (rows, confirmClearCommands) =>
		executeAdditionalResource(
			ctx({ operation: 'setCommands', 'commands.command': rows, confirmClearCommands }, req => {
				writes.push(req);
				return { success: true };
			}), {}, 'bot',
		);
	for (const confirm of [undefined, false, 'true', 1]) {
		await assert.rejects(menu([], confirm), /Confirm Clearing All Commands/);
	}
	await assert.rejects(menu('invalid', true), /commands/i);
	await assert.rejects(menu([{ name: 'keep' }], true), /commands/i);
	assert.equal(writes.length, 0);
	await menu([], true);
	assert.equal(writes.length, 1);
	assert.equal(writes[0].method, 'PATCH');
	assert.equal(writes[0].url, '/me/commands');
	assert.deepEqual(writes[0].body, { commands: [] });
	const confirmation = node.description.properties.find((p) => p.name === 'confirmClearCommands');
	assert.equal(confirmation.default, false);
	assert.equal(confirmation.noDataExpression, true);
	assert.deepEqual(confirmation.displayOptions.show.operation, ['setCommands']);
	const requests = [];
	const cases = [
		['chat', 'get', 'GET', '/chats/-123'],
		['chat', 'update', 'PATCH', '/chats/-123'],
		['chat', 'sendAction', 'POST', '/chats/-123/actions'],
		['chat', 'pin', 'PUT', '/chats/-123/pin'],
		['chat', 'unpin', 'DELETE', '/chats/-123/pin'],
		['chat', 'getPinned', 'GET', '/chats/-123/pin'],
		['chat', 'getMembers', 'GET', '/chats/-123/members'],
		['chat', 'getAdmins', 'GET', '/chats/-123/members/admins'],
		['chat', 'getMembership', 'GET', '/chats/-123/members/me'],
		['chat', 'removeMember', 'DELETE', '/chats/-123/members'],
		['chat', 'leave', 'DELETE', '/chats/-123/members/me'],
		['bot', 'getInfo', 'GET', '/me'],
		['bot', 'setCommands', 'PATCH', '/me/commands'],
		['video', 'get', 'GET', '/videos/a%2Fb'],
		['message', 'getAll', 'GET', '/messages'],
	];
	for (const [resource, operation, method, url] of cases) {
		const p = {
			resource,
			operation,
			chatId: '-123',
			userId: '456',
			messageId: 'mid',
			videoId: 'a/b',
			action: 'typing_on',
			updateFields: { title: 'test' },
			'commands.command': [{ name: 'start' }],
			returnAll: false,
			limit: 2,
		};
		const result = await executeAdditionalResource(
			ctx(p, (req) => {
				requests.push(req);
				return { members: [{ user_id: 1 }], messages: [{ body: { mid: 'a' }, timestamp: 1 }], ok: true };
			}),
			{},
			resource,
		);
		if (['getPinned', 'pin', 'unpin', 'leave', 'removeMember', 'sendAction'].includes(operation))
			assert.equal(result[0].json.chatId, '-123');
		if (operation === 'pin') assert.equal(result[0].json.messageId, 'mid');
		if (operation === 'getPinned') assert.equal(result[0].json.message, null);
		if (operation === 'sendAction') assert.equal(result[0].json.action, 'typing_on');
		if (operation === 'removeMember') assert.equal(result[0].json.userId, '456');
		if (operation === 'pin' || operation === 'sendAction') {
			assert.deepEqual(requests.at(-1).body, operation === 'pin'
				? { message_id: 'mid', notify: true } : { action: 'typing_on' });
			assert.deepEqual(Object.keys(requests.at(-1).qs ?? {}), []);
		}
		assert.equal(requests.at(-1).method, method);
		assert.equal(requests.at(-1).url, url);
		assert.deepEqual(result[0].pairedItem, { item: 0 });
	}
	await assert.rejects(
		() =>
			executeAdditionalResource(
				ctx({ operation: 'pin', chatId: '', messageId: 'm' }, () => ({})),
				{},
				'chat',
			),
		/Chat ID/,
	);
	await assert.rejects(
		() =>
			executeAdditionalResource(
				ctx({ operation: 'get', chatId: '1' }, () => {
					throw { message: 'Forbidden', statusCode: 403 };
				}),
				{},
				'chat',
			),
		/Forbidden/,
	);
	const pages = [];
	const out = await executeAdditionalResource(
		ctx({ operation: 'getMembers', chatId: '1', returnAll: false, limit: 2 }, (r) => {
			pages.push(r.qs);
			return pages.length === 1 ? { members: [{ user_id: 1 }], marker: 23 } : { members: [{ user_id: 2 }] };
		}),
		{},
		'chat',
	);
	assert.equal(out.length, 2);
	assert.equal(pages[1].marker, 23);
	await assert.rejects(
		() =>
			executeAdditionalResource(
				ctx({ operation: 'get', chatId: 'abc' }, () => ({})),
				{},
				'chat',
			),
		/Chat ID/,
	);
	const simplified = await executeAdditionalResource(
		ctx({ operation: 'get', chatId: '1', simplify: true }, () => ({
			chat_id: 1,
			title: 'room',
			hidden: 'x',
		})),
		{},
		'chat',
	);
	assert.deepEqual(simplified[0].json, { chat_id: 1, title: 'room' });
	const failCtx = ctx({ operation: 'get', chatId: '1' }, () => {
		throw { message: 'Forbidden', statusCode: 403 };
	});
	failCtx.continueOnFail = () => true;
	assert.deepEqual(await executeAdditionalResource(failCtx, {}, 'chat'), [
		{ json: { error: 'Forbidden' }, pairedItem: { item: 0 } },
	]);
	const repeated = Array.from({ length: 100 }, (_, i) => ({ timestamp: 10, body: { mid: String(i) } }));
	await assert.rejects(
		() =>
			executeAdditionalResource(
				ctx({ operation: 'getAll', chatId: '-1', returnAll: true }, () => ({ messages: repeated })),
				{},
				'message',
			),
		/timestamp/,
	);

	const forward = (timestamp, label) => ({ timestamp, body: null, link: { type: 'forward', message: { body: { mid: 'original' } } }, label });
	const history = Array.from({ length: 205 }, (_, n) => n === 99 || n === 100 ? forward(106, 'same') : n === 101 ? forward(104, 'different') : { timestamp: 205 - n, body: { mid: String(n) } });
	const historyRequests = [];
	const historyOut = await executeAdditionalResource(
		ctx({ operation: 'getAll', chatId: '1', returnAll: true }, (r) => {
			historyRequests.push(r.qs);
			return { messages: history.filter((m) => r.qs.from === undefined || m.timestamp <= r.qs.from).slice(0, r.qs.count) };
		}), {}, 'message',
	);
	assert.deepEqual(historyOut.map((item) => item.json), history);
	assert(historyRequests.length > 1);

	for (const size of [100, 101, 201]) {
		for (const inclusive of [true, false]) {
			for (const returnAll of [true, false]) {
				const rows = Array.from({ length: size }, (_, n) => forward(size - n, String(n)));
				const limit = returnAll ? undefined : size;
				const result = await executeAdditionalResource(
					ctx({ operation: 'getAll', chatId: '1', returnAll, limit }, (r) => ({
						messages: rows.filter((m) => r.qs.from === undefined || (inclusive ? m.timestamp <= r.qs.from : m.timestamp < r.qs.from)).slice(0, r.qs.count),
					})), {}, 'message',
				);
				assert.deepEqual(result.map((item) => item.json), rows, 'size=' + size + ', inclusive=' + inclusive + ', returnAll=' + returnAll);
			}
		}
	}

	for (const limit of [101, 150, 205]) {
		const result = await executeAdditionalResource(
			ctx({ operation: 'getAll', chatId: '1', returnAll: false, limit }, (r) => ({
				messages: history.filter((m) => r.qs.from === undefined || m.timestamp < r.qs.from).slice(0, r.qs.count),
			})), {}, 'message',
		);
		assert.deepEqual(result.map((item) => item.json), history.slice(0, limit));
	}
	const partial = ctx({ operation: 'getMembers', chatId: '1', returnAll: true },
		() => ({ members: [{ user_id: 42 }], marker: 'same' }));
	partial.continueOnFail = () => true;
	const failedPage = await executeAdditionalResource(partial, {}, 'chat');
	assert.equal(failedPage.length, 1, 'an incomplete page must not reach downstream actions as successful rows');
	assert.match(failedPage[0].json.error, /marker/i);
	for (const operation of ['getMembers', 'getAdmins', 'getAll']) {
		for (const malformed of [{}, { members: null, messages: null }, { members: {}, messages: {} }]) {
			await assert.rejects(executeAdditionalResource(
				ctx({ operation, chatId: '1', returnAll: true }, () => malformed),
				{}, operation === 'getAll' ? 'message' : 'chat',
			), /messages|members/i);
		}
	}
	for (const missingAt of [2, 3]) {
		let page = 0;
		const first = Array.from({ length: 100 }, (_, n) => forward(150 - n, String(n)));
		await assert.rejects(executeAdditionalResource(
			ctx({ operation: 'getAll', chatId: '1', returnAll: true }, () => {
				if (++page === missingAt) return {};
				return { messages: page === 1 ? first : page === 2 ? [] : [first.at(-1)] };
			}), {}, 'message',
		), /messages/i);
		assert.equal(page, missingAt);
	}
	const liveRows = Array.from({ length: 101 }, (_, n) => ({ timestamp: 101 - n, body: { mid: 'm-' + n } }));
	let readCount = 0;
	const live = await executeAdditionalResource(
		ctx({ operation: 'getAll', chatId: '1', returnAll: true }, (r) => {
			readCount++;
			return { messages: liveRows.filter(m => !r.qs.from || m.timestamp < r.qs.from)
				.slice(0, r.qs.count).map(m => ({ ...m, stat: { views: readCount } })) };
		}), {}, 'message',
	);
	assert.deepEqual(live.map(row => row.json.body.mid), liveRows.map(row => row.body.mid));
	const saturated = [...Array.from({ length: 101 }, (_, n) => forward(5, String(n))), forward(4, 'older')];
	await assert.rejects(() => executeAdditionalResource(
		ctx({ operation: 'getAll', chatId: '1', returnAll: true }, (r) => ({
			messages: saturated.filter((m) => r.qs.from === undefined || m.timestamp < r.qs.from).slice(0, r.qs.count),
		})), {}, 'message',
	), /timestamp/i);
	const equalBoundary = Array.from({ length: 101 }, (_, n) => forward(1, String(n)));
	await assert.rejects(() => executeAdditionalResource(
		ctx({ operation: 'getAll', chatId: '1', returnAll: true }, () => ({ messages: equalBoundary.slice(0, 100) })), {}, 'message',
	), /timestamp/i);
	for (const markers of [[10, 10], [10, 20, 10]]) {
		let calls = 0;
		await assert.rejects(() => executeAdditionalResource(
			ctx({ operation: 'getMembers', chatId: '1', returnAll: true }, () => ({ members: [{ user_id: ++calls }], marker: markers[calls - 1] })), {}, 'chat',
		), /marker/i);
		assert.equal(calls, markers.length);
	}
	for (const last of [41, '41']) {
		let calls = 0;
		await assert.rejects(() => executeAdditionalResource(
			ctx({ operation: 'getMembers', chatId: '1', returnAll: false, limit: 2 },
				() => ({ members: [{ user_id: 7 }], marker: ++calls === 1 ? 41 : last })), {}, 'chat',
		), /marker/i);
		assert.equal(calls, 2);
	}
	let emptyCalls = 0;
	await assert.rejects(() => executeAdditionalResource(
		ctx({ operation: 'getMembers', chatId: '1', returnAll: true }, () => ({ members: [], marker: ++emptyCalls })), {}, 'chat',
	), /marker|incomplete/i);
	console.log('resource checks passed');
})().catch((e) => {
	console.error(e);
	process.exitCode = 1;
});
