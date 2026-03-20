const fs = require("fs");
const Papa = require("papaparse");
const turf = require("@turf/turf");
const text = fs.readFileSync("public/mock/khu-vuc.csv", "utf8");
const parsed = Papa.parse(text, { header: true, delimiter: ";", skipEmptyLines: true });
const rows = parsed.data;
const norm = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase().replace(/[^a-z0-9]/g, "");
const keys = Object.keys(rows[0] || {});
const key = (cands) => cands.map((c) => keys.find((k) => norm(k) === c)).find(Boolean);
const kId = key(["masonhanvien", "manhanvien"]);
const kName = key(["hoten", "tennhanvien"]);
const kCoord = key(["coordinates"]);

function parsePts(t){return String(t||"").split(";").map(s=>s.trim()).filter(Boolean).map(seg=>{const [x,y]=seg.split(",");return [Number(x),Number(y)];}).filter(([x,y])=>Number.isFinite(x)&&Number.isFinite(y));}
function same(a,b){return a[0]===b[0]&&a[1]===b[1];}
function close(pts){if(pts.length<3)return []; const r=[...pts]; if(!same(r[0],r[r.length-1])) r.push(r[0]); return r;}

const bad=[];
rows.forEach((r,idx)=>{
  const pts = parsePts(r[kCoord]);
  if(pts.length<4) return;
  const ring = close(pts);
  try {
    const poly = turf.polygon([ring]);
    const kinks = turf.kinks(poly);
    const n = kinks.features.length;
    if(n>0){
      bad.push({row:idx+2,id:String(r[kId]||"").trim(),name:String(r[kName]||"").trim(),kinks:n,points:pts.length});
    }
  } catch (e) {
    bad.push({row:idx+2,id:String(r[kId]||"").trim(),name:String(r[kName]||"").trim(),error:String(e.message||e)});
  }
});
console.log(JSON.stringify(bad, null, 2));
console.log("TOTAL",bad.length);
