import {stripTypeScriptTypes} from 'node:module'
import {mkdir, readFile, writeFile} from 'node:fs/promises'
await mkdir('dist',{recursive:true})
const source = await readFile('src/index.ts','utf8')
await writeFile('dist/index.js',stripTypeScriptTypes(source))
