// Offline compatibility test. Load only the installed file-operations module;
// substitute brand constructors and unused patch helpers, not the DSH application.
import fs from 'node:fs/promises'
import path from 'node:path'
import {readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
if(!process.env.DSH_ASAR)throw Error('Set DSH_ASAR to a trusted DSH app.asar before testing')
const bytes=readFileSync(process.env.DSH_ASAR)
const base=8+bytes.readUInt32LE(4)
const root=JSON.parse(bytes.subarray(16,16+bytes.readUInt32LE(12)))
function lookup(node,p=''){
  if(p.endsWith('/@deepseek-ai/dsh-util-file-operations/lib/index.js'))return node
  for(const [n,entry] of Object.entries(node.files??{})){
    const found=lookup(entry,p+'/'+n)
    if(found)return found
  }
}
const entry=lookup(root)
const start=base+Number(entry.offset)
const body=bytes.toString('utf8',start,start+entry.size)
  .replace(/^import .*dsh-fs";/m,'const FS_ERROR_CODES=[], FsError=Error, FsTargetKey=x=>x, FsVersion=x=>x;')
  .replace(/^import .*dsh-fs-patch";/m,'const applyHunks=()=>{throw Error("unused")};')
const {fileOperations,fileOperation}=await import('data:text/javascript;base64,'+Buffer.from(body).toString('base64'))
export function hostFiles(cwd){
  return fileOperations((request,signal)=>fileOperation(request,{fs,path,cwd,platform:process.platform,signal,hooks:{randomUUID}}),
    {keyOf:x=>x,pathOf:t=>t.targetKey,cwd,basisMaxBytes:16384})
}
