const fs = require("fs");
const Papa = require("papaparse");
const text = fs.readFileSync("public/mock/khu-vuc.csv","utf8");
const rows = Papa.parse(text,{header:true,delimiter:";",skipEmptyLines:true}).data;
const norm=(s)=>String(s||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/đ/g,"d").replace(/Đ/g,"D").toLowerCase().replace(/[^a-z0-9]/g,"");
const keys=Object.keys(rows[0]||{});
const key=(cs)=>cs.map(c=>keys.find(k=>norm(k)===c)).find(Boolean);
const kId=key(["masonhanvien","manhanvien"]); const kCoord=key(["coordinates"]);
const row=rows.find(r=>String(r[kId]||"").trim().toLowerCase()==="cnk0033");
const parse=t=>String(t||"").split(";").map(s=>s.trim()).filter(Boolean).map(seg=>{const [x,y]=seg.split(",");return [Number(x),Number(y)];}).filter(([x,y])=>Number.isFinite(x)&&Number.isFinite(y));
let pts=parse(row[kCoord]);
const same=(a,b)=>a[0]===b[0]&&a[1]===b[1]; if(pts.length>1&&same(pts[0],pts[pts.length-1])) pts=pts.slice(0,-1);
const close=(p)=>{const r=[...p]; if(!same(r[0],r[r.length-1])) r.push(r[0]); return r;};
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const area=(p)=>{const r=close(p); let s=0; for(let i=0;i<r.length-1;i++) s+=r[i][0]*r[i+1][1]-r[i+1][0]*r[i][1]; return Math.abs(s)/2;};
const peri=(p)=>{const r=close(p); let s=0; for(let i=0;i<r.length-1;i++) s+=dist(r[i],r[i+1]); return s;};
const angle=(a,b,c)=>{ const ab=[a[0]-b[0],a[1]-b[1]]; const cb=[c[0]-b[0],c[1]-b[1]]; const dot=ab[0]*cb[0]+ab[1]*cb[1]; const nab=Math.hypot(ab[0],ab[1]); const ncb=Math.hypot(cb[0],cb[1]); const cos=Math.max(-1,Math.min(1,dot/(nab*ncb))); return Math.acos(cos)*180/Math.PI; };
function despike(points){
 let out=[...points];
 let changed=true;
 while(changed && out.length>10){
  changed=false;
  for(let i=0;i<out.length;i++){
   const a=out[(i-1+out.length)%out.length], b=out[i], c=out[(i+1)%out.length];
   const ang=angle(a,b,c);
   const e1=dist(a,b), e2=dist(b,c);
   if(ang < 18 && (e1>0.00035 || e2>0.00035)) { out.splice(i,1); changed=true; break; }
  }
 }
 return out;
}
const out=despike(pts);
const comp=(p)=>{const A=area(p),P=peri(p); return (P*P)/(4*Math.PI*A);};
console.log(JSON.stringify({before:{points:pts.length,area:area(pts),comp:comp(pts)},after:{points:out.length,area:area(out),comp:comp(out)}},null,2));
