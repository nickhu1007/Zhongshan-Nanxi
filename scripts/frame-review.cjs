// Offline only. Run outside the repository with a private manifest and sharp.
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const sharp = require('sharp')
const angles = Array.from({length:61}, (_,i)=>i)
const profiles = {
  opaque:['front','temple','rear'],
  clear:['front','side','oblique'],
  metal:['native','side','edge','pad','profile','oblique','far-pad']
}
const focus = {
  opaque:'逆 R 鉸鏈、鉚釘、黑色暗部',
  clear:'透明框緣、金屬芯、背景殘色',
  metal:'鼻鬚、鉸鏈、腳套前後順序、反光'
}
const check = (ok,msg)=>{if(!ok) throw Error(msg)}
const json = x=>JSON.stringify(x,null,2)+'\n'
function template(id,type){
  check(Object.hasOwn(profiles,type),'未知材質')
  return {id,type,mm:{lens:null,bridge:null,height:null,width:null,temple:null},
    views:{front:'front.jpg',oblique:'oblique.jpg',side:'side.jpg'},
    parts:Object.fromEntries(profiles[type].map(k=>[k,'parts/'+k+'.png'])),
    output:'renders/{angle}.webp'}
}
async function read(file,kind){
  const src=sharp(file,{failOn:'error'})
  const {width,height,hasAlpha}=await src.metadata()
  if(kind==='frame') check(width===1800&&height===720,'角度圖應為 1800×720')
  const raw=await src.ensureAlpha().raw().toBuffer()
  if(kind==='edge')check(width>=18&&height>=388,'側壁貼圖小於目前渲染器取樣區')
  if(kind==='frame'||kind==='part'){
    check(hasAlpha,'缺透明通道')
    let visible=0,clear=0
    for(let i=3;i<raw.length;i+=4){
      if(raw[i]>16)visible++
      if(raw[i]<8)clear++
    }
    check(visible&&clear,'空圖或背景全不透明')
  }
  if(kind!=='frame')return [width,height]
  // Compare premultiplied luminance and silhouette, ignoring hidden RGB.
  const data=await sharp(raw,{raw:{width,height,channels:4}})
    .resize(450,180).raw().toBuffer()
  const signal=new Uint8Array(450*180*2)
  for(let i=0;i<data.length;i+=4){
    const a=data[i+3]
    signal[i/2]=a
    signal[i/2+1]=a*(data[i]+2*data[i+1]+data[i+2])/1020
  }
  return signal
}
function compare(a,b,angle){
  // Rank local changes in 120×120 source-pixel tiles. No quality verdict.
  const blocks=new Float64Array(90)
  for(let p=0;p<a.length;p+=2){
    const i=p/2,k=Math.floor(i/13500)*15+Math.floor(i%450/30)
    blocks[k]+=Math.abs(a[p]-b[p])+Math.abs(a[p+1]-b[p+1])
  }
  const score=Math.max(...blocks),k=blocks.indexOf(score)
  return {pair:[angle-1,angle],score,x:120*(k%15),y:120*Math.floor(k/15)}
}
async function review(item,root,output,index){
  const {id,type,mm,views,parts}=item
  check(typeof id==='string'&&id.trim()&&Object.hasOwn(profiles,type),'請填款色識別與材質')
  check(views||parts||item.output,'未提供任何素材或成品')
  const errors=[],sizes={},warnings=[]
  for(const key of ['lens','bridge','height','width','temple']){
    if(!(Number.isFinite(mm?.[key])&&mm[key]>0))errors.push('尺寸缺漏或非正數 '+key)
  }
  if(!errors.length&&mm.width<2*mm.lens+mm.bridge)warnings.push('請核對總寬與鏡片寬、中樑')
  const file=f=>{check(typeof f==='string'&&f.trim(),'缺路徑');return path.resolve(root,f)}
  async function inspect(label,name,kind){
    try{return await read(file(name),kind)}
    catch(e){errors.push(label+' '+(e.message.includes('Input file')?'缺檔或無法讀取':e.message))}
  }
  if(views&&new Set(Object.values(views).map(file)).size<3)errors.push('原照路徑重複')
  if(views)for(const k of ['front','oblique','side'])sizes['photo/'+k]=await inspect('原照 '+k,views[k],'photo')
  else warnings.push('未檢查原照，只核對衍生素材')
  if(parts)for(const k of profiles[type])sizes[k]=await inspect('貼圖 '+k,parts[k],k==='edge'?'edge':'part')
  else warnings.push('未檢查貼圖')
  const sample=item.sample??angles
  check(Array.isArray(sample)&&sample.length&&sample.every((v,i)=>angles.includes(v)&&(!i||v>sample[i-1])),'角度必須為 0 至 60 的遞增整數')
  const render=n=>{
    const pattern=typeof item.output==='string'?item.output:n<16?item.output.low:item.output.high
    check(pattern?.includes('{angle}'),'輸出路徑需含 {angle}')
    return file(pattern.replace('{angle}',n))
  }
  const changes=[],valid=[]
  let previous,last
  if(item.output)for(const n of sample){
    const next=await inspect(n+'°',render(n),'frame')
    if(!next){previous=null;continue}
    valid.push(n)
    if(previous&&last===n-1){
      const diff=compare(previous,next,n)
      if(!diff.score)warnings.push('連續畫面相同 '+diff.pair.join('–')+'°')
      changes.push(diff)
    }
    previous=next;last=n
  }
  const picks=[]
  // Choose one pair per view range so large side motion cannot hide a front seam.
  for(const [lo,hi] of [[1,12],[13,35],[36,60]]){
    const best=changes.filter(c=>c.pair[1]>=lo&&c.pair[1]<=hi).sort((a,b)=>b.score-a.score)[0]
    if(best)picks.push(best)
  }
  // Landmarks at known transitions supplement, never replace, motion ranking.
  for(const [end,u,v] of item.watch??[]){
    check(angles.includes(end)&&end>0&&[u,v].every(x=>Number.isFinite(x)&&x>=0&&x<=1),'檢查點格式錯誤')
    if(!valid.includes(end-1)||!valid.includes(end)){warnings.push('檢查點缺圖 '+end+'°');continue}
    picks.push({pair:[end-1,end],x:Math.round(1800*u)-60,y:Math.round(720*v)-60,manual:true})
  }
  const mode=!item.output?'素材':sample.length===61?'完整序列':'抽樣'
  if(valid.length){
    const layers=[]
    const rows=picks.length?picks:[...new Set([valid[0],valid[Math.floor(valid.length/2)],valid.at(-1)])].map(n=>({pair:[n]}))
    for(const [row,{pair,x,y}] of rows.entries())for(const [col,n] of pair.entries()){
      const pic=sharp(render(n))
      if(pair.length===2)pic.extract({left:Math.max(0,Math.min(1440,x-120)),top:Math.max(0,Math.min(480,y-60)),width:360,height:240})
      else pic.resize(720,240,{fit:'contain',background:'#faf6ee'})
      const left=col*372,top=row*280
      layers.push({input:await pic.png().toBuffer(),left,top:top+34})
      layers.push({input:Buffer.from('<svg width="130" height="32" xmlns="http://www.w3.org/2000/svg"><text x="9" y="23" font-size="20">'+n+'°</text></svg>'),left,top})
    }
    await sharp({create:{width:732,height:280*rows.length,channels:3,background:'#faf6ee'}})
      .composite(layers).png().toFile(path.join(output,index+'.png'))
  }
  return {id,mode,valid:valid.length,expected:item.output?sample.length:0,errors,warnings,sizes,
    adjacent:changes.length,picks,manual:focus[type],status:errors.length?'需修正':'待人工核對'}
}
async function main([source,out,type]){
  if(source==='--init'||source==='--full'){
    const item=template(out,type)
    if(source==='--init'){delete item.parts;delete item.output}
    else item.watch=[[3,.9,.4],[11,.9,.4]]
    console.log(json([item]));return
  }
  check(source&&out,'用法：node frame-review.cjs 批次.json 新報告目錄')
  const batch=JSON.parse(fs.readFileSync(source,'utf8'))
  check(Array.isArray(batch)&&batch.length,'批次需為非空陣列')
  fs.mkdirSync(out)
  const reports=[],seen=new Set()
  for(const [i,item] of batch.entries()){
    try{
      check(!seen.has(item?.id),'款色識別重複')
      const report=await review(item,path.dirname(source),out,i+1)
      seen.add(report.id);reports.push(report)
    }catch(e){reports.push({id:item?.id,errors:[e.message],status:'需修正'})}
  }
  fs.writeFileSync(path.join(out,'report.json'),json(reports))
  for(const r of reports)console.log(r.id,r.mode||'',r.valid??0,r.status,r.errors.length)
  if(reports.some(r=>r.errors.length))process.exitCode=1
}
if(require.main===module)main(process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1})
module.exports={template,compare,review}
