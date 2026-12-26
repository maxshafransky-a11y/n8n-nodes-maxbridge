const {test} = require('node:test');
const assert = require('node:assert/strict');
const {MaxTrigger} = require('../../dist/nodes/MaxTrigger/MaxTrigger.node.js');

function setup(ver:number) {
	const trigger = new MaxTrigger();
	const hooks = trigger.webhookMethods.default;
	let url = 'https://fixture.invalid/webhook/tasks';
	const node = {name:'A',id:'stable',typeVersion:ver,credentials:{maxApi:{id:'fixture'}}};
	let state:any = {};
	const calls:string[] = [];
	let key = '', incoming='', refuse = false, events=['message_created'], mode='trigger';
	const remote = new Map<string,string[]>();
	const ctx = {
		getWorkflow:()=>({id:'wf'}), getNode:()=>node, getMode:()=>mode,
		getWorkflowStaticData:(s:string)=>state[s==='global'?'global':node.name]??={},
		getNodeWebhookUrl:()=>url,getCredentials:async()=>({}),
		getNodeParameter:(k:string,d:any)=>k===(ver===2?'events':'updateTypes')?events:d,
		getHeaderData:()=>({'x-max-bot-api-secret':incoming}),getBodyData:()=>({update_type:'message_created'}),
		getResponseObject:()=>({status:(code:number)=>assert.equal(code,401),json:()=>{}}),
		helpers:{httpRequestWithAuthentication:async (_:string,o:any)=>{
			calls.push(o.method);
			if(o.method==='GET')return {subscriptions:[...remote].map(([url,update_types])=>({url,time:1700000000000,update_types}))};
			if(o.method==='POST'){remote.set(o.body.url,o.body.update_types);key=o.body.secret;}
			if(o.method==='DELETE'){if(refuse)throw Object.assign(new Error('timeout'),{code:'ETIMEDOUT'});remote.delete(o.qs.url);}
			return {success:true};
		}},
	};
	return {node,calls,remote,ctx,create:()=>hooks.create.call(ctx),exists:()=>hooks.checkExists.call(ctx),
		remove:()=>hooks.delete.call(ctx),key:()=>key,rename:()=>{state=JSON.parse(JSON.stringify(state));node.name='B'},
		newUrl:()=>{url+='/next'},refuse:(v:boolean)=>{refuse=v},change:()=>{events=['message_callback']},
		deliver:async (value:string)=>{ incoming=value;return !!(await trigger.webhook.call(ctx)).workflowData },
		internal:()=>{mode='internal'},manual:()=>{mode='manual';url='https://fixture.invalid/webhook-test/tasks'},
		legacy:()=>{state.A={subscriptionUrl:url};remote.set(url,events)},
	};
}
for(const ver of [1,2]){
	test('rename retains a signed subscription and never transfers to another node or credential v'+ver, async()=>{
		const f=setup(ver);await f.create();const key=f.key();f.rename();
		assert.equal(await f.exists(),true);
		assert.ok(await f.deliver(key));assert.ok(!await f.deliver('wrong'));
		f.node.id='other';await assert.rejects(f.exists(),/already registered/);
		f.node.id='stable';f.node.credentials.maxApi.id='other';await assert.rejects(f.exists(),/already registered/);
		f.node.credentials.maxApi.id='fixture';await f.remove();assert.equal(f.remote.size,0);
	});
	test('rename plus path change cleans up old registration and rotates signed key v'+ver,async()=>{
		const f=setup(ver);await f.create();const key=f.key();f.rename();f.newUrl();
		await f.create();assert.equal(f.remote.size,1);assert.notEqual(f.key(),key);
		assert.ok(!await f.deliver(key));assert.ok(await f.deliver(f.key()));
	});
	test('unconfirmed delete does not allow overwriting a replacement subscription v'+ver,async()=>{
		const f=setup(ver);await f.create();const key=f.key();f.refuse(true);
		await assert.rejects(f.remove());f.refuse(false);f.calls.length=0;
		assert.equal(await f.exists(),false);await f.create();
		assert.ok(!await f.deliver('different'));f.change();await assert.rejects(f.create());
		await assert.rejects(f.remove());assert.ok(f.calls.every(m=>m==='GET'));
		assert.ok(await f.deliver(key)===false); // delayed, authenticated event cannot prove current ownership
		await assert.rejects(f.remove());assert.equal(f.remote.size,1);
		f.remote.clear();await f.remove();assert.equal(f.remote.size,0);
	});
	test('internal test cleanup after rename leaves production intact v'+ver,async()=>{
		const f=setup(ver);await f.create();f.manual();await f.create();f.rename();f.internal();
		await f.remove();assert.deepEqual([...f.remote.keys()],['https://fixture.invalid/webhook/tasks']);
	});
	test('upgrade URL-only data and keep manual listener separate v'+ver,async()=>{
		const f=setup(ver);f.legacy();assert.ok(await f.deliver(''));await f.create();const key=f.key();
		assert.ok(!await f.deliver(''));f.rename();assert.ok(await f.deliver(key));
		f.manual();assert.ok(!await f.deliver(key));await f.create();assert.equal(f.remote.size,2);
	});
}

for(const ver of [1,2]){
	for(const mode of ['legacy','move']){
		test('unconfirmed '+mode+' DELETE cannot remove a replacement v'+ver,async()=>{
			const f=setup(ver);if(mode==='legacy')f.legacy();else await f.create();
			f.refuse(true);
			if(mode==='move'){f.newUrl();await assert.rejects(f.create())}
			else await assert.rejects(f.remove());
			f.refuse(false);f.rename();f.calls.length=0;
			f.remote.set('https://fixture.invalid/webhook/tasks',['message_created']);
			await assert.rejects(f.remove());
			await assert.rejects(f.create());
			assert.ok(f.calls.every(method=>method==='GET'));
			assert.ok(f.remote.has('https://fixture.invalid/webhook/tasks'));
		});
	}
}
