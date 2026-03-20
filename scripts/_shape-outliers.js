const fs = require("fs");
const Papa = require("papaparse");
const text = fs.readFileSync("public/mock/khu-vuc.csv", "utf8");
const parsed = Papa.parse(text, { header: true, delimiter: ";", skipEmptyLines: true });
const rows = parsed.data;

const norm = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase().replace(/[^a-z0-9]/g, "");
const keys = Object.keys(rows[0] || {});
const key = (cands) => cands.map((c) => keys.find((k) => norm(k) === c)).find(Boolean);
const kId = key(["masonhanvien", "manhanvien"]);
const kName = key(["hoten", "tennhanvien"]);
const kKhoan = key(["masokhuvuckhoan", "masokhuvuc"]);
const kCoord = key(["coordinates"]);

const parsePts = (t) => String(t || "").split(";").map((s) => s.trim()).filter(Boolean).map((seg) => { const [x,y] = seg.split(","); return [Number(x), Number(y)];}).filter(([x,y]) => Number.isFinite(x)&&Number.isFinite(y));
const same = (a,b) => a[0]===b[0] && a[1]===b[1];
const close = (pts) => { if (pts.length < 3) return []; const r=[...pts]; if(!same(r[0], r[r.length-1])) r.push(r[0]); return r; };
const dist = (a,b) => Math.hypot(a[0]-b[0], a[1]-b[1]);
const perimeter = (pts) => { const r=close(pts); let p=0; for(let i=0;i<r.length-1;i++) p += dist(r[i], r[i+1]); return p; };
const area = (pts) => { const r=close(pts); let s=0; for(let i=0;i<r.length-1;i++) s += r[i][0]*r[i+1][1]-r[i+1][0]*r[i][1]; return Math.abs(s)/2; };

const out=[];
rows.forEach((r, idx) => {
  const pts = parsePts(r[kCoord]);
  if (pts.length < 4) return;
  const id = String(r[kId]||"").trim();
  const name = String(r[kName]||"").trim();
  const khoan = String(r[kKhoan]||"").trim();
  const a = area(pts);
  const p = perimeter(pts);
  if (a <= 0) return;
  const compactness = (p*p)/(4*Math.PI*a);
  const maxEdge = (() => { const rr=close(pts); let m=0; for(let i=0;i<rr.length-1;i++) m=Math.max(m, dist(rr[i], rr[i+1])); return m; })();
  out.push({row: idx+2, id, name, khoan, points: pts.length, compactness: Number(compactness.toFixed(2)), maxEdge: Number(maxEdge.toFixed(6))});
});

out.sort((a,b)=>b.compactness-a.compactness);
console.log(JSON.stringify(out.slice(0, 20), null, 2));
