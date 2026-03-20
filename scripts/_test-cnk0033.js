const fs = require("fs");
const Papa = require("papaparse");
const text = fs.readFileSync("public/mock/khu-vuc.csv", "utf8");
const parsed = Papa.parse(text, { header: true, delimiter: ";", skipEmptyLines: true });
const rows = parsed.data;

const norm = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase().replace(/[^a-z0-9]/g, "");
const keys = Object.keys(rows[0] || {});
const key = (cands) => cands.map((c) => keys.find((k) => norm(k) === c)).find(Boolean);
const kId = key(["masonhanvien", "manhanvien"]);
const kCoord = key(["coordinates"]);

const parsePts = (t) => String(t || "").split(";").map((s) => s.trim()).filter(Boolean).map((seg) => { const [x,y] = seg.split(","); return [Number(x), Number(y)];}).filter(([x,y]) => Number.isFinite(x)&&Number.isFinite(y));
const same = (a,b) => a[0]===b[0]&&a[1]===b[1];
const close=(pts)=>{if(pts.length<3)return [];const r=[...pts];if(!same(r[0],r[r.length-1]))r.push(r[0]);return r;};
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const area=(pts)=>{const r=close(pts);let s=0;for(let i=0;i<r.length-1;i++)s+=r[i][0]*r[i+1][1]-r[i+1][0]*r[i][1];return Math.abs(s)/2;};
const peri=(pts)=>{const r=close(pts);let p=0;for(let i=0;i<r.length-1;i++)p+=dist(r[i],r[i+1]);return p;};
const stats=(pts)=>{const a=area(pts); const p=peri(pts); const comp=(p*p)/(4*Math.PI*a); const r=close(pts); let m=0; for(let i=0;i<r.length-1;i++)m=Math.max(m,dist(r[i],r[i+1])); return {a,p,comp,maxEdge:m};};

const reorderByAngle=(points)=>{const c=points.reduce((acc,p)=>[acc[0]+p[0],acc[1]+p[1]],[0,0]); c[0]/=points.length; c[1]/=points.length; return [...points].sort((a,b)=>Math.atan2(a[1]-c[1],a[0]-c[0])-Math.atan2(b[1]-c[1],b[0]-c[0]));};

const row = rows.find((r)=>String(r[kId]||"").trim().toLowerCase()==="cnk0033");
const pts = parsePts(row[kCoord]);
const s1 = stats(pts);
const pts2 = reorderByAngle(pts);
const s2 = stats(pts2);
console.log(JSON.stringify({before:s1, afterAngle:s2, points:pts.length}, null, 2));
