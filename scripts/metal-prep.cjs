'use strict'
// Experimental warm full-rim extraction on a neutral background, open temples.
const sharp=require('sharp'),fs=require('node:fs'),path=require('node:path')
async function extract(file,kind,out){
 const {data:p,info:{width:w,height:h}}=await sharp(file).rotate().toColourspace('srgb').ensureAlpha().raw().toBuffer({resolveWithObject:true})
 const raw={width:w,height:h,channels:1},mask=Buffer.alloc(w*h)
 const warm=i=>p[4*i]-p[4*i+2]>=10&&p[4*i+1]<191
 if(kind==='front'){
  for(let i=0;i<w*h;i++)if(warm(i)||p[4*i]-p[4*i+2]>=5&&p[4*i+1]<86)mask[i]=255
  const soft=await sharp(mask,{raw}).greyscale().blur(Math.max(.5,w/1180)).raw().toBuffer()
  const seg=Buffer.from(p)
  for(let i=0;i<w*h;i++)seg[i*4]=seg[i*4+1]=seg[i*4+2]=soft[i]>78?0:255
  const shape=autoFrame(seg,w,h,128)
  if(!shape)throw Error('無法找到兩個完整鏡圈')
  for(let i=0;i<w*h;i++)mask[i]=seg[4*i+3]
  for(const [index,{L,R,T,B,k}] of shape.holes.entries()){
   const dx=R-L,dy=B-T
   // Interpolate the boundary only where the temple enters the lens.
   const dir=index?-1:1, edge=index?R:L
   let prev
   for(let y=Math.ceil(T+.1*dy);y<T+.6*dy;y++){
    let d=0
    while(d<dx/2&&shape.labels[y*w+edge+dir*d]!==k)d++
    const v=2*(y-T)/dy-1
    if((y-T)/dy>.185&&(y-T)/dy<.405||d>dx*(.54-.5*Math.sqrt(1-v*v)))continue
    if(prev&&y-prev.y>1&&y-prev.y<dy*.33){
     for(let row=prev.y+1;row<y;row++){
      const t=(row-prev.y)/(y-prev.y)
      const start=Math.round(prev.d+(d-prev.d)*t-dx*1.36*((y-prev.y)/dy)**2*t*(1-t))
      for(let j=start;j<dx/2;j++)mask[row*w+edge+dir*j]=0
     }
    }
    prev={d,y}
   }
   // Retain neutral nose-pad edges at the inner side of each opening.
   const inner=index?L:R
   for(let y=Math.ceil(T+dy*.39);y<T+dy*.73;y++){
    for(let j=0;j<dx*.097;j++){
     const i=y*w+inner+dir*j
     if(p[4*i+1]<181)mask[i]=Math.max(mask[i],Math.min(255,(181-p[4*i+1])*6))
    }
   }
   for(let x=Math.ceil(L+.22*dx);x<R-.22*dx;x++){
    let y=B
    while(y>T&&shape.labels[y*w+x]!==k)y--
    if(y>T+.7*dy)for(let j=y+Math.ceil(.026*dx);j<h;j++)mask[j*w+x]=0
   }
  }
  console.log('鏡片開口像素',shape.holes.map(o=>[o.R-o.L,o.B-o.T]))
 }else{
  // Find the lower dark sleeve, not the most contrasted one in the photograph.
  const x0=Math.floor(w*.7)
  let seed,run=0
  for(let y=Math.floor(h*.43);y<h*.88;y++){
   if(p[4*(y*w+x0)+1]<96)run++
   else{if(run>w*.01&&run<w*.08)seed=[y-run/2,run];run=0}
  }
  if(!seed)throw Error('無法定位近側深色腳套')
  const on=(x,j)=>j>=0&&j<h&&(x>w*.82?p[(j*w+x)*4+1]<70:p[(j*w+x)*4+1]<116||warm(j*w+x))
  for(const direction of [-1,1]){
   let [y,th]=seed
   for(let x=x0;x>=0&&x<w;x+=direction){
    let m=Math.round(y),hit=false
    for(let k=0;k<=th*.55;k++){
     if(on(x,m+k)){m+=k;hit=true;break}
     if(on(x,m-k)){m-=k;hit=true;break}
    }
    if(!hit)break
    let a=m,b=m
    while(on(x,a-1))a--
    while(on(x,b+1))b++
    if(x<w*.2){
     const gap=Math.max(2,Math.round(w*.003))
     while(a>0&&(on(x,a-1)||on(x,a-gap)))a--
     while(b<h-1&&(on(x,b+1)||on(x,b+gap)))b++
     th=Math.max(th,w*.022)
    }
    if(b-a>th*1.65){a=Math.max(a,Math.round(y-th*.5));b=Math.min(b,Math.round(y+th*.5))}
    if(b-a>=th*.45){y+=Math.max(-2,Math.min(2,(a+b)/2-y));th+=(b-a-th)*.09}
    for(let j=a;j<=b;j++)mask[j*w+x]=255
   }
  }
 }
 if(kind==='side'){
  const clean=await sharp(mask,{raw}).greyscale().median(15).raw().toBuffer()
  for(let i=0;i<w*h;i++)if(i%w<w*.2)mask[i]=clean[i]
 }
 const alpha=await sharp(mask,{raw}).greyscale().blur(.65).raw().toBuffer()
 for(let i=0;i<w*h;i++)p[4*i+3]=alpha[i]
 await sharp(p,{raw:{...raw,channels:4}}).trim({threshold:1}).png().toFile(path.join(out,kind+'.png'))
}
async function main([front,side,out]){
 fs.mkdirSync(out)
 await extract(front,'front',out)
 await extract(side,'side',out)
}
main(process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1})
function autoFrame(p,w,h,limit){
 const n=w*h,labels=new Int32Array(n),q=new Int32Array(n)
 for(let i=0;i<n;i++)if(p[i*4+3]>100&&p[4*i]*.3+p[4*i+1]*.59+p[4*i+2]*.11<limit)labels[i]=-1
 let k=0,best=null
 function fill(i,val){
 let a=0,b=1,L=w,R=0,T=h,B=0;q[0]=i;labels[i]=++k
 function visit(j){if(labels[j]===val){labels[j]=k;q[b++]=j}}
 while(a<b){let j=q[a++],x=j%w,y=~~(j/w);if(x<L)L=x;if(x>R)R=x;if(y<T)T=y;if(y>B)B=y;if(x)visit(j-1);if(x<w-1)visit(j+1);if(y)visit(j-w);if(y<h-1)visit(j+w)}
 return {L,R,T,B,b,k}
 }
 for(let i=0;i<n;i++)if(labels[i]===-1){
 const o=fill(i,-1),{L,R,T,B,b}=o,W=R-L+1,H=B-T+1
 if(L>0&&R<w-1&&T>0&&B<h-1&&W>w*.45&&W/H>2&&W/H<4.8&&b>W*H*.09&&b<W*H*.72&&Math.abs((T+B)/2-h/2)<h*.28&&(!best||best.b<b))best=o
 }
 if(!best)return null
 const {L,R,T,B}=best,W=R-L+1,H=B-T+1
 for(let i=0;i<n;i++)if(labels[i]!==best.k)labels[i]=0;else labels[i]=-1
 let holes=[]
 for(let i=0;i<n;i++)if(labels[i]===0){
 let o=fill(i,0)
 if(o.L>L&&o.R<R&&o.T>T&&o.B<B&&o.b>W*H*.085&&o.R-o.L>W*.19&&o.B-o.T>H*.42)holes.push(o)
 }
 if(holes.length!==2||Math.min(...holes.map(o=>o.b))/Math.max(...holes.map(o=>o.b))<.65)return null
 holes.sort((a,b)=>a.L-b.L)
 if(holes[0].R>holes[1].L)return null
 for(let i=0;i<n;i++)if(labels[i]!==-1)p[4*i+3]=0
 return {L,T,W,H,holes,labels}
}
