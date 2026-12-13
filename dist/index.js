import {createHash,randomUUID} from 'node:crypto'
import path from 'node:path'

export const name = 'wenhao'
export const inject = ['commands','tools','userQuestions','fs','sandboxPolicy','agentPresets']
                                                                                         
                                                                                     
                                                                                                                                                   
                                                                                                 
                                                                       
                                                                                                              
function check(ok        , message       )            {
  if(!ok) throw new Error(message)
}
const hash = (s       )=>createHash('sha256').update(s).digest('hex')
const now = ()=>new Date().toISOString()

// Resolve identity and write policy from the live host, never from model arguments.
async function open(ctx    , inv           ) {
  const session=inv.agent?.session
  check(session?.id && session.id===session.header?.id && session.header.origin!=='subagent','无法确认原会话')
  const cwd=session.header.cwd
  check(cwd && path.isAbsolute(cwd),'缺少工作区')
  const policy=()=>{
    inv.signal?.throwIfAborted()
    check(ctx.agentPresets.presetForSession(session)==='wenhao','请在原会话选回“大文豪 · 开发版”后重试')
    const p=ctx.sandboxPolicy.resolve({session})
    check(p.sessionId===session.id && path.resolve(p.workspaceRoot)===path.resolve(cwd),'工作区或会话已改变，请回到原工作目录，禁止自动迁移')
    return p
  }
  policy()
  const owner=hash(session.id)
  const fs=ctx.fs
  const root=(await fs.resolve(cwd)).targetKey
  const file=path.join(root,'wenhao','bindings',owner+'.json')
  const target=await fs.resolve(file)
  check(target.targetKey===file,'作品路径重定向，已停止')
  // Independent receipt detects a lost snapshot. Never silently re-bind a known session.
  const receiptPath=path.join(root,'wenhao','receipts',owner+'.json')
  const receipt=await fs.resolve(receiptPath)
  check(receipt.targetKey===receiptPath,'回执路径重定向')
  const marker=await fs.stat(receipt,inv.signal)
  const stat=await fs.stat(target,inv.signal)
  // Only a prepared receipt may recreate a missing snapshot, and only for the same title.
  const rawMarker=marker?await fs.readText(receipt,inv.signal):undefined
  const preparation=rawMarker?.startsWith('{')?JSON.parse(rawMarker):undefined
  if(preparation)check(preparation.owner===owner && preparation.phase==='creating' &&
    typeof preparation.bookId==='string' && typeof preparation.title==='string','建档回执异常')
  check(!marker || stat || preparation,'作品记录缺失，请恢复原文件，禁止重新绑定')
  let book               
  if(stat){
    check(stat.type==='file' && stat.version,'绑定记录不可读')
    book=JSON.parse(await fs.readText(target,inv.signal))
    check(book?.owner===owner && book.schema===1 && book.bookId && book.title && Array.isArray(book.questions),'绑定损坏或不属于本会话')
  }
    if(book) {
      check(book.questions.every((q,i)=>q.id==='q'+(i+1) && typeof q.prompt==='string' &&
        Array.isArray(q.choices) && (!q.answer || Array.isArray(q.answer.selected))) &&
        (book.decisions??[]).every(d=>book .questions.some(q=>q.id===d.question && q.answer)),'访谈记录损坏')
      if(marker)check((preparation?.bookId??rawMarker)===book.bookId,'作品标识与回执不一致')
      if(preparation)check(preparation.title===book.title,'建档记录不一致')
    }
  function writable(){
    const p=policy()
    check(['workspace-write','danger-full-access'].includes(p.mode),'当前会话只读')
    return p
  }
  async function save(next     ){
    check(next.owner===owner && (!book || book.bookId===next.bookId),'不能更换作品')
    check((await fs.resolve(file)).targetKey===file,'作品路径已改变')
    const expected=stat?{kind:'replaceIfVersion',version:stat.version}:{kind:'createIfAbsent'}
    async function receiptWrite(value       ,version        ){
      check((await fs.resolve(receiptPath)).targetKey===receiptPath,'回执路径改变')
      await fs.writeText(receipt,value,version?{kind:'replaceIfVersion',version}:{kind:'createIfAbsent'},inv.signal,writable())
    }
    let preparedVersion=preparation?marker?.version:undefined
    if(!marker && !stat){
      const entry=JSON.stringify({owner,bookId:next.bookId,phase:'creating',title:next.title})
      await receiptWrite(entry)
      preparedVersion=(await fs.stat(receipt,inv.signal))?.version
      check(preparedVersion && await fs.readText(receipt,inv.signal)===entry,'建档回执校验失败')
    }
    if(!marker && stat)await receiptWrite(next.bookId)
    if(!stat){
      check(!preparation || (preparation.title===next.title && preparation.bookId===next.bookId),'只能恢复原建档')
      await fs.writeText(target,JSON.stringify(next,null,2),expected,inv.signal,writable())
    }
    if(preparedVersion)await receiptWrite(next.bookId,preparedVersion)
    if(stat)await fs.writeText(target,JSON.stringify(next,null,2),expected,inv.signal,writable())
  }
  async function repair(){
    if(!book || (marker && !preparation))return
    check((await fs.resolve(receiptPath)).targetKey===receiptPath,'回执路径改变')
    await fs.writeText(receipt,book.bookId,marker?{kind:'replaceIfVersion',version:marker.version}:{kind:'createIfAbsent'},inv.signal,writable())
  }
  return {owner,book,save,writable,preparation,repair}
}

const label=(q         )=>q.answer
  ? [...q.answer.selected,q.answer.custom].filter(Boolean).join('；')||'已跳过'
  : '待答'
const answered=(q         )=>!!(q.answer?.selected.length || q.answer?.custom?.trim())
function current(b     ){
  const map=new Map                 ()
  for(const d of b.decisions??[])map.set(d.root,d)
  return map
}
function describe(b      ,history=false){
  if(!b)return '尚未建档，请使用 /wenhao init 书名'
  const active=current(b)
  const lines=[b.title+' · '+b.questions.length+' 条访谈 · '+active.size+' 条有效决定']
  for(const d of active.values()){
    const q=b.questions.find(q=>q.id===d.question) 
    lines.push('已确认 '+d.id+' '+q.id+' '+q.prompt+' → '+label(q))
  }
  if(history)return summary(b)+'\n'+(b.decisions??[]).map(d=>[d.id,d.question,d.at,d.previous?'替代 '+d.previous:''].join(' ')).join('\n')
  for(const q of b.questions){
    if(!q.answer)lines.push(q.id+' 待答，请用 /wenhao resume 恢复')
    else if(!answered(q))lines.push(q.id+' 已跳过')
  }
  if(b.sample && b.sample.revision===b.decisions?.length)lines.push('试写草稿：'+b.sample.text)
  return lines.join('\n')
}

function summary(b      ){
  if(!b)return describe()
  const active=current(b)
  const lines=['《'+b.title+'》 · '+b.questions.length+' 条访谈 · '+active.size+' 条有效决定']
  for(const d of active.values()){
    const q=b.questions.find(item=>item.id===d.question) 
    lines.push('当前决定 '+q.id+'　'+q.prompt+'\n'+label(q))
  }
  if(b.sample)lines.push('试写预览'+(b.sample.revision===b.decisions?.length?'':'（待复核）')+'\n'+b.sample.text)
  for(const q of b.questions.slice().reverse()){
    const state=!q.answer?'待答，请用 resume':!answered(q)?'已跳过':
      active.get(q.replaces??q.id)?.question===q.id?'生效中':
      b.decisions?.some(d=>d.question===q.id)?'已替代':'未确认'
    lines.push(q.id+' · '+state+(q.replaces?' · 修订 '+q.replaces:'')+'\n'+q.prompt+
      (q.choices.length?'\n备选：'+q.choices.join(' / '):'')+'\n回答：'+label(q))
  }
  if(!b.questions.length)lines.push('用 /wenhao guide 体验第一次访谈')
  return lines.join('\n\n')
}

const busy=new Set        ()
const retry=new Map                                                              ()
async function exclusive(inv           ,work                    ){
  const id=inv.agent?.session?.id
  check(id && !busy.has(id),'本会话已有操作在等待答复，请先完成')
  busy.add(id)
  try{return await work()}finally{busy.delete(id)}
}

function answerReceipt(q         ){
  return q.id+(answered(q)?' 回答已记录，不构成授权。请作者用 /wenhao show 核对。':' 已跳过')
}
async function ask(ctx    ,inv           ,args                                  ,revise        ){
  const db=await open(ctx,inv)
  const b=db.book
  const call=inv.commandId??inv.callId
  check(b && call,'需要已绑定的作品和有效调用')
  const prompt=args.prompt?.trim()
  const choices=args.choices??[]
  check(prompt && prompt.length<=600 && Array.isArray(choices) && choices.length<=6 &&
    choices.every(x=>typeof x==='string' && x.trim() && x.length<=120) &&
    new Set(choices).size===choices.length,'问题或选项无效')
  const same=(q         )=>q.prompt===prompt && JSON.stringify(q.choices)===JSON.stringify(choices)
  const previous=b.questions.find(q=>q.call===call || q.answer?.call===call)
  if(previous){
    check(same(previous),'调用 ID 与原题不一致')
    if(previous.answer)return answerReceipt(previous)
  }
  db.writable()
  let q=b.questions.find(q=>!q.answer)
  if(q){
    check(same(q) && (!revise || revise===q.replaces),'请先恢复待答问题：'+q.id)
  }else{
    const known=b.questions.findLast(same)
    if(known && !revise)return answerReceipt(known)
    q={id:'q'+(b.questions.length+1),prompt,choices:[...choices],created:now(),call,replaces:revise}
    b.questions.push(q)
    await db.save(b)
  }
  const request={id:q.id,question:q.prompt,...(choices.length?{options:choices.map(label=>({label})),multiSelect:true}:{})}
  const pending=retry.get(db.owner)
  let saved=pending?.bookId===b.bookId && pending.call===q.call?pending.answer:undefined
  if(!saved){
    const result=await ctx.userQuestions.ask({agent:inv.agent,signal:inv.signal,questions:[request]})
    const answer=result.answers.find((a    )=>a.id===request.id)
    if(!answer)return '问题已保存，尚未回答'
    check(Array.isArray(answer.selected) && answer.selected.every((x       )=>choices.includes(x)) &&
      (answer.custom===undefined || typeof answer.custom==='string'),'回答与题目不匹配，未保存')
    saved={selected:[...answer.selected],custom:answer.custom,at:now(),call}
    retry.set(db.owner,{bookId:b.bookId,call:q.call,answer:saved})
  }
  const fresh=await open(ctx,inv)
  const item=fresh.book?.questions.find(r=>r.id===request.id)
  check(fresh.book && fresh.book.bookId===b.bookId && item && item.call===q.call && same(item),'题目已变更，请重新核对')
  if(!item.answer){
    item.answer=saved
    try{await fresh.save(fresh.book)}
    catch(e){throw new Error('回答未保存，请在本进程用 /wenhao resume 重试。'+(e instanceof Error?e.message:''))}
  }
  retry.delete(db.owner)
  return answerReceipt(item)
}

// Only this command opens a fixed, separate confirmation. Tools cannot provide the choice.
async function confirm(ctx    ,inv           ,b     ,q         ){
  check(answered(q),'跳过或待答的题目不能确认')
  const root=q.replaces??q.id
  check(b.questions.findLast(r=>(r.replaces??r.id)===root)?.id===q.id,'请确认最新修订')
  const last=current(b).get(root)
  if(last?.question===q.id)return '该答复已确认，无重复提交'
  const request=randomUUID()
  const ok='确认本条创作决定'
  const result=await ctx.userQuestions.ask({agent:inv.agent,signal:inv.signal,questions:[{
    id:request,question:'《'+b.title+'》 '+q.id+' · '+q.prompt+'\n拟采用：'+label(q)+'\n仅确认本条设定，不批准正文或续写。',
    options:[{label:'暂不确认'},{label:ok}],multiSelect:false
  }]})
  const a=result.answers?.[0]
  if(result.answers.length!==1 || a?.id!==request || a.custom || a.selected?.length!==1 || a.selected[0]!==ok)
    return '未确认，保留原决定'
  const fresh=await open(ctx,inv)
  check(fresh.book && JSON.stringify(fresh.book)===JSON.stringify(b),'作品已变更，请重新确认')
  const all=fresh.book.decisions??=[]
  all.push({id:'d'+(all.length+1),root,question:q.id,at:now(),request,previous:last?.id})
  await fresh.save(fresh.book)
  return '已确认 '+q.id+' · '+label(q)
}

function cancelled(e        ){
  return e instanceof Error && ((e       ).code==='ASK_ABORTED' || /cancelled ask_user_question|canceled ask_user_question/i.test(e.message))
}
async function display(ctx    ,inv           ,text       ){
  try{
    await ctx.userQuestions.ask({agent:inv.agent,signal:inv.signal,questions:[{
      id:randomUUID(),question:text.slice(0,3000)+(text.length>3000?'…（完整记录见 interview）':''),
      options:[{label:'关闭记录'}]
    }]})
  }catch(e){if(!cancelled(e))throw e}
}
async function command(ctx    ,inv           ){
  const raw=inv.rawInput.trim()
  const {book,owner,save,writable,preparation,repair}=await open(ctx,inv)
  const title=/^init\s+(.{1,120})$/u.exec(raw)?.[1].trim()
  if(preparation && !book)check(title===preparation.title,'建档中断，请使用 /wenhao init '+preparation.title+' 恢复')
  if(raw==='interview')return describe(book,true)
  if(!raw || raw==='status' || raw==='show'){
    await display(ctx,inv,'大文豪 · 开发版 ｜ wenhao\n'+summary(book))
    return raw==='show'?'已查看记录，未修改作品':describe(book)
  }
  if(title){
    if(book && book.title!==title){
      const reason='本会话已绑定《'+book.title+'》，新书请另开会话'
      await display(ctx,inv,reason)
      throw new Error(reason)
    }
    const next     =book??{schema:1,owner,bookId:preparation?.bookId??randomUUID(),title,questions:[]}
    if(book)await repair()
    else await save(next)
    const text=(book?'已绑定':'建档成功')+' · 《'+title+'》\n大文豪 · 开发版（wenhao）\n使用 /wenhao guide 开始访谈，/wenhao show 查看记录。'
    try{await display(ctx,inv,text)}catch{return text+'（卡片不可用，已保存）'}
    return text
  }
  check(book,'请先使用 /wenhao init 书名')
  writable()
  if(raw==='guide')return ask(ctx,inv,{prompt:'你希望主角为什么踏上旅途？',choices:['探索未知','寻找亲友','履行承诺']})
  if(raw==='resume'){
    const q=book.questions.find(q=>!q.answer)
    check(q,'没有待答题')
    return ask(ctx,inv,q)
  }
  const m=/^(confirm|correct) (q\d+)$/.exec(raw)
  const q=book.questions.find(q=>q.id===m?.[2])
  check(m && q,'可用命令：init 书名、status、guide、resume、interview、confirm q1、correct q1')
  if(m[1]==='confirm')return confirm(ctx,inv,book,q)
  check(q.answer && book.questions.findLast(r=>(r.replaces??r.id)===(q.replaces??q.id))?.id===q.id,'请修订最新已答版本')
  return ask(ctx,inv,q,q.replaces??q.id)
}

async function sample(ctx    ,inv           ,text       ){
  const db=await open(ctx,inv)
  check(db.book && typeof text==='string' && text.trim() && text.length<=240,'请建档后提供 1 至 240 字的测试片段')
  check(current(db.book).size,'请先确认至少一条决定')
  db.writable()
  const id=randomUUID()
  const ok=db.book.sample?'替换试写片段':'保存试写片段'
  const result=await ctx.userQuestions.ask({agent:inv.agent,signal:inv.signal,questions:[{
    id,question:'《'+db.book.title+'》仅保存测试草稿，不批准正文。\n'+text,
    options:[{label:'不保存'},{label:ok}],multiSelect:false
  }]})
  const a=result.answers?.[0]
  if(result.answers.length!==1 || a?.id!==id || a.custom || a.selected?.length!==1 || a.selected[0]!==ok)
    return '未保存试写片段'
  const live=await open(ctx,inv)
  check(live.book && JSON.stringify(live.book)===JSON.stringify(db.book),'作品已变更，请重新试写')
  db.book.sample={text,revision:db.book.decisions .length}
  await db.save(db.book)
  const stored=(await open(ctx,inv)).book?.sample
  check(stored?.text===text,'试写回读不一致')
  return '已回读试写草稿，未提交正文：'+stored.text
}

export function apply(ctx    ){
  ctx.effect(()=>ctx.commands.register({
    name:'wenhao',description:'大文豪 · 建档、查看本书与访谈记录',
    input:{hint:'init 书名 | guide | resume | show | interview | confirm q1 | correct q1 | status'},recordInput:false,
    async handler(inv           ){
      try{return {kind:'success',text:await exclusive(inv,()=>command(ctx,inv))}}
      catch(e){return {kind:'error',text:e instanceof Error?e.message:'操作失败'}}
    }
  }))
  function tool(name       ,description       ,parameters       ,run                                           ){
    ctx.effect(()=>ctx.tools.register({name,description,parameters,
      output:{schema:{type:'object',additionalProperties:false,required:['text'],properties:{text:{type:'string'}}},
        render:(_        ,v              )=>[{type:'text',text:v.text}]},
      async execute(args    ,inv           ){return {text:await run(args,inv)}}
    }))
  }
  tool('wenhao_context','只读取当前已确认的创作决定和有效试写。未确认内容不用于创作。',{},async(_,inv)=>describe((await open(ctx,inv)).book))
  tool('wenhao_sample','只在作者明确要求试写时，保存并回读一条测试草稿，不提交正文。',{
    text:{type:'string',required:true,description:'测试片段，最多 240 字'}
  },(args,inv)=>exclusive(inv,()=>sample(ctx,inv,args.text)))
  tool('wenhao_interview','向作者提出一个创作问题，保存原题、选项与真实回答。不得代答。',{
    prompt:{type:'string',required:true,description:'问题原文'},
    choices:{type:'array',items:{type:'string'},description:'可选项，允许多选或补充'}
  },(args,inv)=>exclusive(inv,()=>ask(ctx,inv,args)))
}
