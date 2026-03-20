const fs = require("fs");
const Papa = require("papaparse");
const text = fs.readFileSync("public/mock/khu-vuc.csv", "utf8");
const parsed = Papa.parse(text, { header: true, delimiter: ";", skipEmptyLines: true });
const rows = parsed.data;

const norm = (s) =>
  String(s || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

const keys = Object.keys(rows[0] || {});
const keyId = keys.find((k) => norm(k) === "masonhanvien") || keys.find((k) => norm(k) === "manhanvien");
const keyName = keys.find((k) => norm(k) === "hoten");
const keyCoord = keys.find((k) => norm(k) === "coordinates");

const parsePts = (t) =>
  String(t || "")
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((seg) => {
      const [x, y] = seg.split(",");
      return [Number(x), Number(y)];
    })
    .filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));

const same = (a, b) => a[0] === b[0] && a[1] === b[1];
const close = (pts) => {
  if (pts.length < 3) return [];
  const r = [...pts];
  if (!same(r[0], r[r.length - 1])) r.push(r[0]);
  return r;
};
const orient = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const onSeg = (a, b, p) =>
  Math.min(a[0], b[0]) <= p[0] && p[0] <= Math.max(a[0], b[0]) && Math.min(a[1], b[1]) <= p[1] && p[1] <= Math.max(a[1], b[1]);
const inter = (a, b, c, d) => {
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  if ((o1 === 0 && onSeg(a, b, c)) || (o2 === 0 && onSeg(a, b, d)) || (o3 === 0 && onSeg(c, d, a)) || (o4 === 0 && onSeg(c, d, b))) return true;
  return (o1 > 0) !== (o2 > 0) && (o3 > 0) !== (o4 > 0);
};
const selfI = (pts) => {
  const r = close(pts);
  if (r.length < 4) return 0;
  let cnt = 0;
  for (let i = 0; i < r.length - 1; i += 1) {
    for (let j = i + 1; j < r.length - 1; j += 1) {
      if (Math.abs(i - j) <= 1) continue;
      if (i === 0 && j === r.length - 2) continue;
      if (inter(r[i], r[i + 1], r[j], r[j + 1])) cnt += 1;
    }
  }
  return cnt;
};

const out = [];
for (const row of rows) {
  const id = String(row[keyId] || "").trim();
  const name = String(row[keyName] || "").trim();
  const pts = parsePts(row[keyCoord]);
  if (!id || pts.length < 4) continue;
  const s = selfI(pts);
  if (s > 0) out.push({ id, name, points: pts.length, selfIntersections: s });
}

out.sort((a, b) => b.selfIntersections - a.selfIntersections || b.points - a.points);
console.log(JSON.stringify(out.slice(0, 200), null, 2));
console.log("TOTAL_INVALID", out.length);
