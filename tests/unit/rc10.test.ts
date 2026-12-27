const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Max } = require('../../dist/nodes/Max/Max.node.js');
const { MaxApi } = require('../../dist/credentials/MaxApi.credentials.js');
const { Workflow } = require('n8n-workflow');
const { buildMaxApiRequestOptions, normalizeMaxApiPath } = require('../../dist/nodes/Max/transport/maxApiRequest.js');
const { extractMaxErrorMessage } = require('../../dist/nodes/Max/errors/maxApiError.js');
const { buildKeyboard, keyboardFromJson } = require('../../dist/nodes/Max/actions/keyboard.js');

test('only official absolute paths remain compatible', () => {
	assert.equal(normalizeMaxApiPath('https://platform-api.max.ru/messages'), '/messages');
	assert.throws(() => normalizeMaxApiPath('https://example.invalid/me'));
});

test('base URL validation and CA match the connection test', () => {
	const config = new MaxApi().test.request;
	const n = { name: 'fixture', type: 'max', typeVersion: 1, parameters: {} };
	const wf = new Workflow({nodes:[n], connections:{}, active:false, nodeTypes:{getByNameAndVersion:()=>new Max()}});
	const creds = {useCustomBaseUrl:true, baseUrl:'https://platform-api2.max.ru//'};
	const evalField = (field:string) => wf.expression.getSimpleParameterValue(n, config[field], 'internal', {$credentials:creds});
	const req = buildMaxApiRequestOptions(creds,'GET','/me');
	assert.equal(evalField('baseURL'), req.baseURL);
	assert.ok(evalField('agentOptions').ca === req.agentOptions.ca);
	for (const baseUrl of ['https://example.invalid/a b','https://example.invalid/a\\b'])
		assert.throws(()=>buildMaxApiRequestOptions({...creds,baseUrl},'GET','/me'));
});

test('HTTP errors include safe MAX field hints without echoing arbitrary response text', () => {
	const detail = (message:string) => extractMaxErrorMessage(Object.assign(new Error('Request failed with status code 400'), {response:{data:{message}}}));
	assert.match(detail('Bad chat_id'), /chat_id/);
	assert.doesNotMatch(detail('Bad chat_id with private-data'), /private-data/);
});

test('open_app payload must be a string, not constrained by clipboard sizing', () => {
	const fail = (m:string) => {throw Error(m)};
	const btn = {type:'open_app',row:1,text:'Go',webApp:'app',payload:42};
	assert.throws(()=>buildKeyboard([btn],fail));
	assert.throws(()=>keyboardFromJson([[{...btn,web_app:'app'}]],fail));
	assert.ok(buildKeyboard([{...btn,payload:'x'.repeat(1025)}],fail));
});

function sender(fields:any, text = 'hi') {
	const calls:any[] = [];
	const params:any = {resource:'message',operation:'send',recipientType:'chat',chatId:'1',text,additionalFields:fields};
	const run = () => new Max().execute.call({getInputData:()=>[{json:{}}],getCredentials:async()=>({}),
		getNode:()=>({name:'MAX',parameters:params}),continueOnFail:()=>false,
		getNodeParameter:(k:string,_i:number,d:any)=>params[k]??d,
		helpers:{httpRequestWithAuthentication:async (_:string,o:any)=>{calls.push(o.body);return {message:{body:{mid:'saved'}}}}}});
	return {run,calls};
}

test('Require File rejects invalid file URLs before sending', async () => {
	for(const type of ['file','audio','video','image']){
		const f=sender({requireFile:true,attachmentsJson:JSON.stringify([{type,payload:{url:'x'}}])});
		await assert.rejects(f.run(), /file/i);
		assert.equal(f.calls.length,0);
	}
});

test('raw keyboards enforce label size and app payload without losing custom fields', async () => {
	const send=(text:string,payload:any='launch')=>sender({attachmentsJson:JSON.stringify([{type:'inline_keyboard',payload:{buttons:[[{type:'open_app',text,payload,custom:true}]]}}])});
	await assert.rejects(send('x'.repeat(129)).run());
	await assert.rejects(send('a',42).run());
	const valid=send('x'.repeat(128));await valid.run();
	assert.ok(valid.calls[0].attachments[0].payload.buttons[0][0].custom);
});

test('empty Link JSON cannot create content or conflict with a reply or forward', async () => {
	for(const linkJson of ['{}',' { } ',{}]){
		await assert.rejects(sender({linkJson},'').run());
		for(const key of ['replyToMessageId','forwardMessageId']){
			const f=sender({linkJson,[key]:'mid'},key==='replyToMessageId'?'hi':'');
			await f.run();
			assert.equal(f.calls[0].link.mid,'mid');
		}
	}
});
