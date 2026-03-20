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

const list = [];
rows.forEach((r, idx) => {
  const pts = parsePts(r[kCoord]);
  if (pts.length < 4) return;
  const id = String(r[kId] || "").trim();
  const name = String(r[kName] || "").trim();
  const khoan = String(r[kKhoan] || "").trim();
  if (!id || norm(name).includes("lamthem") || norm(name).startsWith("to")) {
    list.push({ row: idx + 2, id, name, khoan, points: pts.length });
  }
});
console.log(JSON.stringify(list, null, 2));
console.log("TOTAL", list.length);
