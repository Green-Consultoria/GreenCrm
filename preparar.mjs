import {execFileSync as run} from 'node:child_process'
import {readFileSync,existsSync,writeFileSync,mkdirSync,mkdtempSync,rmSync,renameSync} from 'node:fs'
import {join,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {tmpdir} from 'node:os'
process.chdir(dirname(fileURLToPath(import.meta.url)))
const sha='6ee5cb95da2f12a9f55b11c174a3c4ac7e13227e'
const paths=readFileSync('guia/fontes.txt','utf8').trim().split(/\r?\n/)
if(paths.length!==117 || paths.some(p=>!/^plugins\/Green_(crm|meta_leads)\/[\w./-]+$/.test(p)||p.includes('..')))throw Error('Lista de fontes inválida')
if(existsSync('referencia')){
 if(readFileSync('referencia/REVISAO','utf8').trim()!==sha||paths.some(p=>!existsSync(join('referencia',p))))throw Error('Referência incompleta. Preserve a pasta e use uma extração limpa.')
 console.log('Referência já preparada.');process.exit(0)
}
const temp=mkdtempSync(join(tmpdir(),'green-')), out=mkdtempSync('ref-temp-')
const git=(...args)=>run('git',['-C',temp,...args],{maxBuffer:32000000})
try{
 git('init','-q')
 git('fetch','--depth=1','https://github.com/TiagoWFFrank/RiseCrm_Open.git',sha)
 if(git('rev-parse','FETCH_HEAD').toString().trim()!==sha)throw Error('Revisão inesperada')
 for(const p of paths){
 const dest=join(out,p)
 mkdirSync(dirname(dest),{recursive:true})
 writeFileSync(dest,git('show',sha+':'+p))
 }
 writeFileSync(join(out,'REVISAO'),sha)
 renameSync(out,'referencia')
 console.log('117 arquivos de referência prontos. Execute claude e cole a linha de INICIAR.txt.')
}finally{
 rmSync(temp,{recursive:true,force:true})
 if(existsSync(out))rmSync(out,{recursive:true,force:true})
}
