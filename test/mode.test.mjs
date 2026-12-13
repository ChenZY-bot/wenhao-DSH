import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm,readdir,readFile,writeFile} from 'node:fs/promises'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {apply} from '../dist/index.js'
import {hostFiles} from './host.mjs'

async function setup(t){
  const cwd=await mkdtemp(path.join(process.cwd(),'wenhao-test-'))
  t.after(()=>rm(cwd,{recursive:true,force:true}))
  const table=new Map(),dispose=[]
  const registry={register(d){assert.ok(!table.has(d.name));table.set(d.name,d);return ()=>table.delete(d.name)}}
  const ctx={preset:'wenhao',agentPresets:{presetForSession:()=>ctx.preset},mode:'workspace-write',fs:hostFiles(cwd),commands:registry,tools:registry,
    sandboxPolicy:{resolve:({session})=>({mode:ctx.mode,sessionId:session.id,workspaceRoot:cwd})},
    effect:fn=>dispose.push(fn()),userQuestions:{ask:async()=>({answers:[{id:'q1',selected:['旅行'],custom:'出于好奇'}]})}}
  apply(ctx)
  const inv=(id='one')=>({callId:randomUUID(),agent:{session:{id,header:{id,cwd}}},signal:new AbortController().signal})
  const command=async(rawInput,id)=>table.get('wenhao').handler({...inv(id),rawInput})
  const init=async id=>{const r=await command('init 雾城',id);assert.equal(r.kind,'success',r.text)}
  const ask=(id,args={prompt:'旅行还是复仇？',choices:['旅行','复仇']})=>table.get('wenhao_interview').execute(args,inv(id))
  const context=async id=>(await table.get('wenhao_context').execute({},inv(id))).text
  const reopen=()=>{dispose.splice(0).forEach(f=>f());assert.equal(table.size,0);apply(ctx)}
  return {ctx,init,ask,context,command,reopen,cwd,table,inv}
}
test('single title binding survives reactivation; another session sees no answer',async t=>{
  const {init,command,ask,context,reopen}=await setup(t)
  await init();await init();await ask();reopen()
  assert.doesNotMatch(await context(),/出于好奇/)
  assert.match((await command('interview')).text,/出于好奇/)
  assert.equal((await command('init 新书')).kind,'error')
  assert.match(await context('two'),/尚未建档/)
  await init('two');assert.doesNotMatch(await context('two'),/好奇/)
})
test('read-only blocks both init and questions',async t=>{
  const {init,ctx,ask,command}=await setup(t)
  await init();ctx.mode='read-only'
  assert.equal((await command('init 无权','two')).kind,'error')
  await assert.rejects(ask(),/只读/)
})
test('question durable before UI; dropped request resumes; no duplicate',async t=>{
  const {init,ctx,ask,context,reopen}=await setup(t)
  await init()
  const original=ctx.userQuestions.ask
  ctx.userQuestions.ask=async()=>{assert.match(await context(),/待答/);throw Error('cancel')}
  await assert.rejects(ask(),/cancel/);reopen()
  await assert.rejects(ask('one',{prompt:'另一个问题'}),/恢复/)
  ctx.userQuestions.ask=original
  await ask();ctx.userQuestions.ask=async()=>assert.fail('duplicate')
  await ask();assert.match(await context(),/1 条访谈/)
})
test('unknown selected label cannot enter log; explicit skip preserved',async t=>{
  const {init,ctx,ask,context}=await setup(t);await init()
  ctx.userQuestions.ask=async()=>({answers:[{id:'q1',selected:['错误']}]})
  await assert.rejects(ask(),/不匹配/)
  ctx.userQuestions.ask=async()=>({answers:[{id:'q1',selected:[]}]})
  await ask();assert.match(await context(),/已跳过/)
})
test('identity mismatch and corrupt record fail closed',async t=>{
  const {init,context,cwd}=await setup(t);await init()
  const dir=path.join(cwd,'wenhao','bindings'),file=path.join(dir,(await readdir(dir))[0])
  const b=JSON.parse(await readFile(file,'utf8'));b.owner='different'
  await writeFile(file,JSON.stringify(b));await assert.rejects(context(),/绑定损坏/)
  await writeFile(file,'{');await assert.rejects(context())
})
test('race: only one book wins createIfAbsent',async t=>{
  const {command,context}=await setup(t)
  const results=await Promise.all(['甲','乙'].map(x=>command('init '+x)))
  assert.equal(results.filter(r=>r.kind==='success').length,1)
  assert.match(await context(),/^[甲乙]/)
})
test('sandbox changed while waiting cannot overwrite question',async t=>{
  const {init,ask,ctx,context}=await setup(t);await init()
  ctx.userQuestions.ask=async()=>{ctx.mode='read-only';return {answers:[{id:'q1',selected:['复仇']}]}}
  await assert.rejects(ask(),/只读/);assert.match(await context(),/待答/)
})
const approve=async ({questions:[q]})=>({answers:[{id:q.id,selected:['确认本条创作决定']}]})
test('guide, correction, old approval refused, current context excludes superseded answer',async t=>{
  const {init,command,ctx,context,reopen}=await setup(t);await init()
  ctx.userQuestions.ask=async({questions:[q]})=>({answers:[{id:q.id,selected:['探索未知','寻找亲友'],custom:'不为复仇'}]})
  assert.equal((await command('guide')).kind,'success')
  ctx.userQuestions.ask=approve
  assert.match((await command('confirm q1')).text,/已确认/)
  assert.match((await command('confirm q1')).text,/无重复/)
  ctx.userQuestions.ask=async({questions:[q]})=>({answers:[{id:q.id,selected:['履行承诺']}]})
  await command('correct q1')
  assert.match(await context(),/已确认 d1/)
  ctx.userQuestions.ask=approve
  assert.equal((await command('confirm q1')).kind,'error')
  assert.equal((await command('confirm q2')).kind,'success')
  reopen()
  assert.match(await context(),/已确认 d2 q2/)
  assert.doesNotMatch(await context(),/不为复仇/)
  assert.match((await command('interview')).text,/不为复仇/)
})
test('typed approval, forged request, rejected label and skip all fail closed',async t=>{
  const {init,ask,ctx,command,context}=await setup(t);await init();await ask()
  for(const bad of [{id:'old',selected:['确认本条创作决定']},{selected:['暂不确认']},{selected:[]},{selected:[],custom:'确认本条创作决定'}]){
    ctx.userQuestions.ask=async({questions:[q]})=>({answers:[{id:q.id,...bad}]})
    await command('confirm q1')
    assert.match(await context(),/0 条有效决定/)
  }
})
test('after save error resume uses retained answer without re-asking',async t=>{
  const {init,ask,ctx,command}=await setup(t);await init()
  ctx.userQuestions.ask=async()=>{ctx.mode='read-only';return {answers:[{id:'q1',selected:['旅行']}]}}
  await assert.rejects(ask(),/未保存/)
  ctx.mode='workspace-write';ctx.userQuestions.ask=async()=>assert.fail('asked again')
  assert.match((await command('resume')).text,/已记录/)
  assert.match((await command('interview')).text,/旅行/)
})
test('deleted binding still has a receipt',async t=>{
  const {init,command,cwd}=await setup(t);await init()
  const dir=path.join(cwd,'wenhao','bindings')
  await rm(path.join(dir,(await readdir(dir))[0]))
  assert.match((await command('init 另一本')).text,/缺失/)
})
test('one sentence tool round trip and no model approval capability',async t=>{
  const {init,ask,ctx,command,table,inv,context}=await setup(t);await init();await ask()
  const sample=()=>table.get('wenhao_sample').execute({text:'山那边有海。'},inv())
  assert.equal(table.has('wenhao_confirm'),false)
  await assert.rejects(sample(),/确认/)
  ctx.userQuestions.ask=approve;await command('confirm q1')
  ctx.userQuestions.ask=async({questions:[q]})=>({answers:[{id:q.id,selected:[q.options[1].label]}]})
  assert.match((await sample()).text,/山那边有海/)
  assert.match(await context(),/山那边有海/)
})
test('concurrent questions rejected, stale approval cannot commit',async t=>{
  const {init,ask,ctx,command,cwd}=await setup(t);await init();await ask()
  ctx.userQuestions.ask=async req=>{
    assert.match((await command('correct q1')).text,/等待答复/)
    const dir=path.join(cwd,'wenhao','bindings'),file=path.join(dir,(await readdir(dir))[0])
    const book=JSON.parse(await readFile(file,'utf8'));book.title='变更'
    await writeFile(file,JSON.stringify(book))
    return approve(req)
  }
  assert.match((await command('confirm q1')).text,/作品已变更/)
})
test('inconsistent id and changed workspace cannot claim original book',async t=>{
  const {init,ctx,table,inv}=await setup(t);await init()
  const i=inv();i.agent.session.id='fork'
  await assert.rejects(table.get('wenhao_context').execute({},i),/原会话/)
  ctx.sandboxPolicy.resolve=()=>({sessionId:'one',workspaceRoot:path.resolve('different')})
  await assert.rejects(table.get('wenhao_context').execute({},inv()),/工作区/)
})
test('redirected binding and receipt paths cannot be written',async t=>{
  const {ctx,command,cwd}=await setup(t)
  const resolve=ctx.fs.resolve.bind(ctx.fs)
  for(const dir of ['bindings','receipts']){
    ctx.fs.resolve=async p=>p.includes(path.sep+dir+path.sep)?{targetKey:path.join(cwd,'redirect')}:resolve(p)
    assert.match((await command('init 内测')).text,/重定向/)
  }
  assert.deepEqual(await readdir(cwd),[])
})
test('show is read-only and marks history without exposing request metadata',async t=>{
  const {init,ask,ctx,command}=await setup(t)
  await init();await ask()
  ctx.userQuestions.ask=approve;await command('confirm q1')
  const before=await command('interview')
  let shown=''
  ctx.userQuestions.ask=async req=>{shown=req.questions[0].question;return {answers:[]}}
  assert.equal((await command('show')).kind,'success')
  assert.match(shown,/生效中/);assert.doesNotMatch(shown,/request|call|previous/)
  assert.deepEqual(await command('interview'),before)
})
test('init and status feedback, show cancellation and read-only history',async t=>{
  const {ctx,command,init,ask}=await setup(t)
  let card=''
  ctx.userQuestions.ask=async({questions:[q]})=>{card=q.question;throw Error('the user cancelled ask_user_question')}
  await init();assert.match(card,/建档成功/)
  assert.equal((await command('show')).kind,'success')
  await command('status');assert.match(card,/雾城/)
  ctx.userQuestions.ask=async()=>({answers:[{id:'q1',selected:['旅行']}]})
  await ask();ctx.userQuestions.ask=approve;await command('confirm q1')
  assert.doesNotMatch((await command('interview')).text,/request|call|previous/)
})
test('fork with coherent child identity has no parent binding even with copied header',async t=>{
  const {init,table,inv,context}=await setup(t);await init()
  const parent=inv(),child=inv('child')
  child.agent.session.header={...parent.agent.session.header,id:'child',origin:'fork'}
  assert.match((await table.get('wenhao_context').execute({},child)).text,/尚未建档/)
  await init('child');assert.match(await context(),/雾城/)
})
test('stale command and model references cannot run in standard mode',async t=>{
  const {ctx,init,command,context,ask}=await setup(t);await init()
  ctx.preset='standard'
  await assert.rejects(context(),/选回/)
  await assert.rejects(ask(),/选回/)
  assert.equal((await command('show')).kind,'error')
  ctx.preset='wenhao';assert.match(await context(),/雾城/)
})
test('no raw or unconfirmed material in model output, including replays',async t=>{
  const {ctx,init,context,ask,command}=await setup(t);await init()
  const intro=await ask()
  assert.doesNotMatch(intro.text,/好奇|旅行|call/)
  assert.doesNotMatch((await ask()).text,/好奇|旅行|call/)
  assert.doesNotMatch(await context(),/好奇|旅行|复仇/)
  ctx.userQuestions.ask=approve;await command('confirm q1')
  ctx.userQuestions.ask=async()=>({answers:[{id:'q2',selected:[],custom:'潜伏计划'}]})
  await command('correct q1')
  assert.doesNotMatch(await context(),/潜伏计划/)
  assert.match(await context(),/好奇/)
})
test('sample requires exact human response, replacement and stale context guarded',async t=>{
  const {init,ctx,table,inv,ask,command,context}=await setup(t);await init();await ask()
  ctx.userQuestions.ask=approve;await command('confirm q1')
  const sample=text=>table.get('wenhao_sample').execute({text,confirm:true},inv())
  assert.match((await sample('不应出现')).text,/未保存/)
  ctx.userQuestions.ask=async({questions:[q]})=>({answers:[{id:q.id,selected:['保存试写片段']}]})
  await sample('旧篇')
  assert.match((await sample('新版')).text,/未保存/)
  assert.match(await context(),/旧篇/)
  ctx.userQuestions.ask=async()=>({answers:[{id:'q2',selected:['复仇']}]})
  await command('correct q1');ctx.userQuestions.ask=approve;await command('confirm q2')
  assert.doesNotMatch(await context(),/旧篇/)
})
for(const crash of [2,3])test('recover interrupted init at write '+crash,async t=>{
  const {ctx,command,init,cwd,reopen}=await setup(t)
  const write=ctx.fs.writeText.bind(ctx.fs)
  let count=0
  ctx.fs.writeText=async(...args)=>{if(++count===crash)throw Error('disk fault');return write(...args)}
  assert.equal((await command('init 雾城')).kind,'error')
  const dir=path.join(cwd,'wenhao','receipts'),file=path.join(dir,(await readdir(dir))[0])
  const id=JSON.parse(await readFile(file,'utf8')).bookId
  reopen();assert.equal((await command('init 第二本')).kind,'error')
  await init();assert.equal(await readFile(file,'utf8'),id)
})

