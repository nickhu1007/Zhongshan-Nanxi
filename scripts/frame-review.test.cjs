const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const sharp=require('sharp')
const {spawnSync}=require('node:child_process')
const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'frame-test-'))
const exec=(...args)=>spawnSync(process.execPath,[path.join(__dirname,'frame-review.cjs'),...args],{cwd:dir,encoding:'utf8'})
;(async()=>{
  const [item]=JSON.parse(exec('--init','test','clear').stdout)
  for(const name of Object.values(item.views)){
    await sharp({create:{width:80,height:60,channels:3,background:'white'}}).jpeg().toFile(path.join(dir,name))
  }
  const mm={lens:48,bridge:22,height:40,width:143,temple:150}
  const batch=[item,{...item,id:'ok',mm},{...item,id:'missing',mm,views:{...item.views,side:'missing.jpg'}},
    {...item,id:'repeat',mm,views:{...item.views,side:'front.jpg'}},{...item,id:'ok',mm},
    {id:'broken',type:'opaque',mm,output:'{angle}.webp',sample:[0,1]}]
  fs.writeFileSync(path.join(dir,'0.webp'),'invalid')
  fs.writeFileSync(path.join(dir,'batch.json'),JSON.stringify(batch))
  assert.equal(exec('batch.json','result').status,1)
  const report=path.join(dir,'result/report.json')
  const first=fs.readFileSync(report,'utf8')
  assert.deepEqual(JSON.parse(first).map(r=>r.errors.length),[5,0,1,1,1,2])
  assert.equal(exec('batch.json','result').status,1)
  assert.equal(fs.readFileSync(report,'utf8'),first)
  console.log('素材、缺尺寸、缺檔、重複路徑、重複款色、損壞成品及防覆寫通過')
})().finally(()=>fs.rmSync(dir,{recursive:true,force:true}))
