const fs = require("fs");
const Papa = require("papaparse");

const oldPath = "C:/Users/Administrator/Desktop/BẢNG LIỆT KÊ VỊ TRÍ, SỐ LƯỢNG MỘ, KHUÔN VIÊN VÀ DIỆN TÍCH ĐƯỜNG.csv";
const newPath = "C:/Users/Administrator/Desktop/OCM/OCM_CacKhu/webgis-ocm/public/mock/khu-vuc.csv";
const targets = new Set(["CNK0029", "CNK0033"]);

function normalize(s) {
  return String(s || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function parse(path) {
  const text = fs.readFileSync(path, "utf8");
  return Papa.parse(text, { header: true, delimiter: ";", skipEmptyLines: true });
}

function key(row, cands) {
  const keys = Object.keys(row || {});
  for (const c of cands) {
    const found = keys.find((k) => normalize(k) === c);
    if (found) return found;
  }
  return null;
}

const oldParsed = parse(oldPath);
const newParsed = parse(newPath);
const oldRows = oldParsed.data;
const newRows = newParsed.data;

const kIdOld = key(oldRows[0], ["masonhanvien", "manhanvien"]);
const kCoordOld = key(oldRows[0], ["coordinates"]);
const kIdNew = key(newRows[0], ["masonhanvien", "manhanvien"]);
const kCoordNew = key(newRows[0], ["coordinates"]);

const oldCoordById = new Map();
for (const r of oldRows) {
  const id = String((kIdOld && r[kIdOld]) || "").trim().toUpperCase();
  if (!targets.has(id)) continue;
  oldCoordById.set(id, String((kCoordOld && r[kCoordOld]) || ""));
}

let updated = 0;
for (const r of newRows) {
  const id = String((kIdNew && r[kIdNew]) || "").trim().toUpperCase();
  if (!targets.has(id)) continue;
  const oldCoord = oldCoordById.get(id);
  if (!oldCoord) continue;
  r[kCoordNew] = oldCoord;
  updated += 1;
}

const out = Papa.unparse(newRows, {
  header: true,
  delimiter: ";",
  newline: "\n",
  quotes: true,
});
fs.writeFileSync(newPath, out, "utf8");
console.log("UPDATED", updated);
