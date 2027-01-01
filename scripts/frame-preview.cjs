// Private fitting proof only. Do not publish the drafts as verified products.
'use strict'
const fs=require('node:fs')
const path=require('node:path')
const sharp=require('sharp')
const {review,template}=require('./frame-review.cjs')
const samples=[0,15,30,45,60]

async function cutout(filename){
  const {data,info:{width:w,height:h}}=await sharp(filename).rotate().toColourspace('srgb').ensureAlpha().raw().toBuffer({resolveWithObject:true})
  const alpha=(x,y)=>data[4*(y*w+x)+3]
  let l=w,r=-1,t=h,b=-1,clear=false
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const a=alpha(x,y)
    if(a<8)clear=true
    if(a<32)continue
    l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y)
  }
  if(!clear||r-l<10||b-t<2)throw Error('需要有透明背景的獨立零件')
  // Median of the visible column midpoints ignores a single glint at the tip.
  function anchor(right){
    const mids=[]
    for(let i=0;i<=Math.ceil((r-l)*.035);i++){
      const x=right?r-i:l+i
      let a=h,z=-1
      for(let y=t;y<=b;y++)if(alpha(x,y)>=32){a=Math.min(a,y);z=y}
      if(z>a)mids.push((z+a+1)/2-t)
    }
    if(mids.length<2)throw Error('接點輪廓不足，請檢查殘留像素或裁切')
    return mids.sort((a,b)=>a-b)[Math.floor(mids.length/2)]
  }
  const width=r-l+1,height=b-t+1
  const img=await sharp(data,{raw:{width:w,height:h,channels:4}})
    .extract({left:l,top:t,width,height}).raw().toBuffer()
  return {img,width,height,left:anchor(false),right:anchor(true)}
}

// Project the two side planes and the front at the same physical scale.
// Map each output pixel back to the texture to avoid seams between strips.
function render(front,arm,mm,hinges,angle){
  const dst=Buffer.alloc(1800*720*4)
  const a=angle*Math.PI/180,c=Math.cos(a),s=Math.sin(a)
  const project=(x,y,z)=>{
    const k=650/(650+z*c-x*s)
    return [(x*c+z*s)*k,y*k,650/k]
  }
  const width=mm.width,height=width*front.height/front.width
  const depth=mm.temple,armHeight=depth*arm.height/arm.width
  const planes=(angle===0?[]:[-1,1]).map((sign,i)=>{
    const y=(hinges[i]-.5)*height
    return {part:arm,at:(u,v)=>project(sign*(width/2-2),y+(v-hinges[2])*armHeight,u*depth)}
  })
  planes.push({part:front,at:(u,v)=>project((u-.5)*width,(v-.5)*height,0)})
  const corners=planes.flatMap(p=>[0,1].flatMap(u=>[p.at(u,0),p.at(u,1)]))
  const bounds=[0,1].map(i=>[Math.min(...corners.map(p=>p[i])),Math.max(...corners.map(p=>p[i]))])
  const scale=Math.min(...bounds.map(([lo,hi],i)=>(i?630:1650)/(hi-lo)))
  const screen=p=>p.slice(0,2).map((v,i)=>(i?360:900)+scale*(v-(bounds[i][0]+bounds[i][1])/2))
  for(const {part,at} of planes){
    const {width:w,height:h,img}=part
    const p=at(0,0),q=at(1,0)
    const [left,top]=screen(p),[right,end]=screen(q)
    const bottom=screen(at(0,1))[1],base=screen(at(1,1))[1]
    if(Math.abs(right-left)<.001)continue
    for(let x=Math.max(0,Math.floor(Math.min(left,right)));x<Math.min(1800,Math.max(left,right));x++){
      const t=(x+.5-left)/(right-left)
      if(t<0||t>1)continue
      const u=t*p[2]/((1-t)*q[2]+t*p[2])
      const sx=Math.max(0,Math.min(w-1.001,u*w-.5)),ix=Math.floor(sx),fx=sx-ix
      const y0=top+t*(end-top),y1=bottom+t*(base-bottom)
      for(let y=Math.max(0,Math.ceil(y0-.5));y<Math.min(720,y1-.5);y++){
        const sy=Math.max(0,Math.min(h-1.001,(y+.5-y0)*h/(y1-y0)-.5))
        const iy=Math.floor(sy),fy=sy-iy
        const i=4*(iy*w+ix),j=i+w*4,o=4*(y*1800+x)
        const A=img[i+3]*(1-fx)*(1-fy),B=img[i+7]*fx*(1-fy)
        const C=img[j+3]*(1-fx)*fy,D=img[j+7]*fx*fy
        const alpha=A+B+C+D
        if(!alpha)continue
        const back=dst[o+3]*(1-alpha/255)
        for(let k=0;k<3;k++)dst[o+k]=Math.round((A*img[i+k]+B*img[i+4+k]+C*img[j+k]+D*img[j+4+k]+back*dst[o+k])/(alpha+back))
        dst[o+3]=Math.min(255,Math.round(alpha+back))
      }
    }
  }
  return sharp(dst,{raw:{width:1800,height:720,channels:4}})
    .webp({quality:97,alphaQuality:100,effort:2}).toBuffer()
}

async function build(item,root,out,index){
  const {id,type,mm}=item
  const {front,side}=item.cutouts||{}
  const paths=[front,side].map(f=>path.resolve(root,f))
  if(paths[0]===paths[1])throw Error('框面和鏡腳不可共用同一張圖')
  const [f,a]=await Promise.all(paths.map(cutout))
  const hinges=item.hinges??[f.left/f.height,f.right/f.height,a.left/a.height]
  if(!Array.isArray(hinges)||hinges.length!==3||!hinges.every(v=>Number.isFinite(v)&&v>0&&v<1))throw Error('接點高度應為三個 0 到 1 之間的比例')
  const folder=path.join(out,String(index))
  fs.mkdirSync(folder)
  const spec={id,type,mm,output:index+'/{angle}.webp',sample:samples}
  for(const n of samples)fs.writeFileSync(path.join(folder,n+'.webp'),await render(f,a,mm,hinges,n))
  const result=await review(spec,out,out,index)
  const estimate=mm.width*f.height/f.width
  if(Math.abs(estimate-mm.height)>mm.height*.25)result.warnings.push('外框高與鏡片高落差較大，核對裁切及尺寸')
  return {...result,warnings:result.warnings.filter(s=>s!=='未檢查貼圖'),hinges,sourcePixels:[f.width,a.width],estimatedFrontHeight:estimate}
}

async function main([source,out,type]){
  if(source==='--init'){
    const {id,mm}=template(out,type)
    console.log(JSON.stringify([{id,type,mm,cutouts:{front:'front.png',side:'side.png'}}],null,2))
    return
  }
  if(!source||!out)throw Error('請提供批次 JSON 與新輸出資料夾')
  const items=JSON.parse(fs.readFileSync(source,'utf8'))
  if(!Array.isArray(items)||!items.length)throw Error('請提供非空批次')
  fs.mkdirSync(out)
  const reports=[],seen=new Set()
  for(const [i,item] of items.entries()){
    try{
      if(!item?.id?.trim()||seen.has(item.id))throw Error('缺識別或款色重複')
      seen.add(item.id)
      const model=template(item.id,item.type)
      if(!Object.keys(model.mm).every(k=>Number.isFinite(item.mm?.[k])&&item.mm[k]>0))throw Error('請填五項正確尺寸')
      if(!item.cutouts?.front||!item.cutouts?.side)throw Error('缺框面或鏡腳去背圖')
      reports.push(await build(item,path.dirname(source),out,i+1))
    }catch(e){reports.push({id:item?.id,status:'需修正',errors:[e.message]})}
  }
  fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(reports,null,2))
  for(const r of reports)console.log(r.id,r.status,r.valid||0)
  if(reports.some(r=>r.errors.length))process.exitCode=1
}
main(process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1})
