import fs from "node:fs";
import path from "node:path";
import Papa from "papaparse";
import { createClient } from "@supabase/supabase-js";

function normalize(input) {
  return String(input || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function parseText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function parseNumber(value) {
  const n = Number(String(value || "").replace(/,/g, "").trim());
  return Number.isFinite(n) ? n : 0;
}

function parseCoordinates(value) {
  const points = String(value || "")
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((segment) => {
      const [lngRaw, latRaw] = segment.split(",");
      return [Number(lngRaw), Number(latRaw)];
    })
    .filter(([lng, lat]) => Number.isFinite(lng) && Number.isFinite(lat));

  if (points.length < 3) return [];

  const first = points[0];
  const last = points[points.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    points.push(first);
  }

  return points;
}

function buildHeaderMap(row) {
  const map = new Map();
  for (const key of Object.keys(row || {})) {
    map.set(normalize(key), key);
  }
  return map;
}

function pick(row, headerMap, candidates) {
  for (const candidate of candidates) {
    const key = headerMap.get(candidate);
    if (!key) continue;
    const value = row[key];
    if (typeof value === "string") return value.trim();
  }
  return "";
}

async function main() {
  const csvPathArg = process.argv[2] || "public/mock/khu-vuc.csv";
  const csvPath = path.resolve(process.cwd(), csvPathArg);

  const supabaseUrl =
    process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || "";

  const supabaseKey =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    "";

  if (!supabaseUrl || !supabaseKey) {
    throw new Error(
      "Missing Supabase env vars. Need NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY (or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY).",
    );
  }

  if (!fs.existsSync(csvPath)) {
    throw new Error(`CSV file not found: ${csvPath}`);
  }

  const text = fs.readFileSync(csvPath, "utf8");
  const parsed = Papa.parse(text, {
    header: true,
    delimiter: ";",
    skipEmptyLines: true,
  });

  if (parsed.errors.length > 0) {
    const first = parsed.errors[0];
    throw new Error(`CSV parse error: ${first.message}`);
  }

  const supabase = createClient(supabaseUrl, supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  let imported = 0;
  let skipped = 0;
  let failed = 0;

  for (const row of parsed.data) {
    const headerMap = buildHeaderMap(row);

    const coordinatesText = pick(row, headerMap, ["coordinates"]);
    const ring = parseCoordinates(coordinatesText);
    if (ring.length < 4) {
      skipped += 1;
      continue;
    }

    const maSoKhoan = parseText(pick(row, headerMap, ["masokhuvuckhoan", "masokhuvuc"]));
    const normalizedCode = maSoKhoan.toLowerCase();
    if (normalizedCode === "tong" || normalizedCode === "tổng") {
      skipped += 1;
      continue;
    }

    const nhanVienId = parseText(pick(row, headerMap, ["masonhanvien", "manhanvien"]));
    const hoTen = parseText(pick(row, headerMap, ["hoten", "tennhanvien"]));
    const toDoi = parseText(pick(row, headerMap, ["to", "todoi"]));
    const soMo = parseNumber(pick(row, headerMap, ["somo"]));

    const payload = {
      p_id: null,
      p_ma_so_khoan: maSoKhoan || `KHU-${imported + skipped + failed + 1}`,
      p_nhan_vien_id: nhanVienId || `NV-${imported + skipped + failed + 1}`,
      p_ho_ten: hoTen || "Chua cap nhat",
      p_to_doi: toDoi || "Chua cap nhat",
      p_so_mo: soMo,
      p_geom_geojson: {
        type: "Polygon",
        coordinates: [ring],
      },
    };

    const { error } = await supabase.rpc("fn_save_khu_vuc_khoan", payload);

    if (error) {
      failed += 1;
      console.error("[FAIL]", payload.p_ma_so_khoan, "-", error.message);
      continue;
    }

    imported += 1;
  }

  console.log("Import done");
  console.log(`- Imported: ${imported}`);
  console.log(`- Skipped : ${skipped}`);
  console.log(`- Failed  : ${failed}`);
}

main().catch((err) => {
  console.error("Import failed:", err.message);
  process.exit(1);
});
