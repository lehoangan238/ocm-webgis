import Papa from "papaparse";
import type { KhuVucKhoan, RingCoordinate } from "@/types/khu-vuc";

type CsvRow = Record<string, string>;

function normalize(input: string) {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function parseNumber(value: string | undefined) {
  if (!value) {
    return 0;
  }
  const n = Number(value.replace(/,/g, "").trim());
  return Number.isFinite(n) ? n : 0;
}

function parseText(value: string | undefined) {
  if (!value) {
    return "";
  }
  return value.replace(/\s+/g, " ").trim();
}

function parseDateText(value: string | undefined) {
  const raw = parseText(value);
  if (!raw) {
    return "";
  }

  // Keep source format when parsing is uncertain, but normalize common dd/mm/yyyy to yyyy-mm-dd.
  const match = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!match) {
    return raw;
  }

  const dd = match[1].padStart(2, "0");
  const mm = match[2].padStart(2, "0");
  const yyyy = match[3];
  return `${yyyy}-${mm}-${dd}`;
}

function parseCoordinates(value: string | undefined): RingCoordinate[] {
  if (!value) {
    return [];
  }

  const points = value
    .split(";")
    .map((segment) => segment.trim())
    .filter(Boolean)
    .map((segment) => {
      const [lngRaw, latRaw] = segment.split(",");
      return [Number(lngRaw), Number(latRaw)] as RingCoordinate;
    })
    .filter(([lng, lat]) => Number.isFinite(lng) && Number.isFinite(lat));

  if (points.length < 3) {
    return [];
  }

  const first = points[0];
  const last = points[points.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    points.push(first);
  }

  return points;
}

function pick(row: CsvRow, normalizedMap: Map<string, string>, candidates: string[]) {
  for (const candidate of candidates) {
    const key = normalizedMap.get(candidate);
    if (!key) {
      continue;
    }
    const value = row[key];
    if (typeof value === "string") {
      return value.trim();
    }
  }
  return "";
}

export async function loadMockKhuVucData() {
  const res = await fetch("/mock/khu-vuc.csv", { cache: "no-store" });
  if (!res.ok) {
    throw new Error(`Không đọc được file CSV: ${res.status}`);
  }

  const text = await res.text();
  const parsed = Papa.parse<CsvRow>(text, {
    header: true,
    delimiter: ";",
    skipEmptyLines: true,
  });

  if (parsed.errors.length > 0) {
    const firstError = parsed.errors[0];
    throw new Error(`Lỗi parse CSV: ${firstError.message}`);
  }

  const rows = parsed.data;
  const output: KhuVucKhoan[] = [];
  let index = 1;

  rows.forEach((row) => {
    const keyMap = new Map<string, string>();
    Object.keys(row).forEach((key) => {
      keyMap.set(normalize(key), key);
    });

    const coordinatesText = pick(row, keyMap, ["coordinates"]);
    const ring = parseCoordinates(coordinatesText);
    if (ring.length < 4) {
      return;
    }

    const maSoKhoan = parseText(pick(row, keyMap, ["masokhuvuckhoan", "masokhuvuc"]));
    const maSoKhuVucDuong = parseText(pick(row, keyMap, ["masokhuvucduong"]));
    const nhanVienId = parseText(pick(row, keyMap, ["masonhanvien", "manhanvien"]));
    const hoTen = parseText(pick(row, keyMap, ["hoten", "tennhanvien"]));
    const toDoi = parseText(pick(row, keyMap, ["to", "todoi"]));
    const viTri = parseText(pick(row, keyMap, ["vitri"]));
    const khuonVien = parseText(pick(row, keyMap, ["khuonvien"]));
    const soMo = parseNumber(pick(row, keyMap, ["somo"]));
    const chieuDaiDuongM = parseNumber(pick(row, keyMap, ["chieudaiduongm", "chieudaiduong"]));
    const dienTichDuongM2 = parseNumber(pick(row, keyMap, ["dientichduongm2", "dientichduong"]));
    const khoiLuongCongViec = parseText(pick(row, keyMap, ["khoiluongcacmuccongvieckhoan", "khoiluongcongviec"]));
    const bienBan = parseText(pick(row, keyMap, ["bienbankiemtra"]));
    const trangThai = parseText(pick(row, keyMap, ["trangthaivesinh"]));
    const ngayKiemTra = parseDateText(pick(row, keyMap, ["ngaykiemtra"]));

    // Skip group-total lines that may still contain malformed geometry text in some exports.
    const normalizedCode = maSoKhoan.toLowerCase();
    if (normalizedCode === "tong" || normalizedCode === "tổng") {
      return;
    }

    output.push({
      id: index,
      ma_so_khoan: maSoKhoan || `KHU-${index}`,
      ma_so_khu_vuc_duong: maSoKhuVucDuong || undefined,
      nhan_vien_id: nhanVienId || `NV-${index}`,
      ho_ten: hoTen || "Chưa cập nhật",
      to_doi: toDoi || "Chưa cập nhật",
      vi_tri: viTri || undefined,
      khuon_vien: khuonVien || undefined,
      geom_geojson: {
        type: "Polygon",
        coordinates: [ring],
      },
      dien_tich: dienTichDuongM2,
      dien_tich_duong_m2: dienTichDuongM2,
      chieu_dai_duong_m: chieuDaiDuongM,
      khoi_luong_cong_viec: khoiLuongCongViec || undefined,
      so_mo: soMo,
      bien_ban_url: bienBan || null,
      trang_thai: trangThai || "Chưa cập nhật",
      ngay_kiem_tra: ngayKiemTra || undefined,
    });

    index += 1;
  });

  return output;
}
