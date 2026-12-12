import {readFileSync,statSync} from 'node:fs'
import {dirname,resolve,sep} from 'node:path'
import {fileURLToPath} from 'node:url'
process.chdir(dirname(fileURLToPath(import.meta.url)))
const rows=JSON.parse(readFileSync('progresso/itens.json','utf8'))
const file=p=>typeof p==='string'&&p.length>0&&resolve(p).startsWith(process.cwd()+sep)&&!resolve(p).startsWith(resolve('referencia')+sep)&&statSync(p,{throwIfNoEntry:false})?.isFile()
let missing=0
for(const [prefix,n] of Object.entries({R:129,V:54,D:29,J:12})){
 let count=0
 for(let i=1;i<=n;i++){
 const id=prefix+String(i).padStart(String(n).length,'0')
 const matches=rows.filter(x=>x.id===id)
 if(matches.length!==1)throw Error('ID ausente ou duplicado '+id)
 const x=matches[0]
 if(x.status!=='validado')continue
 if(!file(x.destino)||!file(x.teste)||!x.evidencia?.trim()){console.error('Prova incompleta',id);continue}
 count++
 }
 console.log(prefix,count+'/'+n);missing+=n-count
}
if(rows.length!==224)throw Error('Total inesperado')
console.log(missing+' itens sem comprovação. Esta conferência documental não executa os testes.')
if(missing&&process.argv.includes('--final'))process.exitCode=1
