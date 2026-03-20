"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import maplibregl, { GeoJSONSource, type LngLatLike, type Map as MapLibreMap, type Marker } from "maplibre-gl";
import { area as turfArea, polygon as turfPolygon } from "@turf/turf";
import { getMapTilerKey } from "@/lib/env";
import { getSupabaseClient } from "@/lib/supabase";
import { loadMockKhuVucData } from "@/lib/mock-khu-vuc";
import type { KhuVucKhoan, RingCoordinate } from "@/types/khu-vuc";

type Mode = "VIEW" | "DRAW" | "EDIT";
type PanelMode = "DETAIL" | "CREATE";

type DrawForm = {
  ma_so_khoan: string;
  nhan_vien_id: string;
  ho_ten: string;
  to_doi: string;
  so_mo: number;
};

type ToastItem = {
  id: number;
  message: string;
};

type LegendItem = {
  key: string;
  label: string;
  color: string;
};

type WorkStatus = "CHUA_KIEM_TRA" | "DAT" | "CHUA_DAT";
type StatusFilter = "ALL" | WorkStatus;

type DailyCheckRecord = {
  status: WorkStatus;
  checkedAt: string;
  checkedBy: string;
};

type DailyCheckMap = Record<string, DailyCheckRecord>;

const SOURCE_POLYGONS = "polygons";
const SOURCE_HIGHLIGHT = "highlight";
const SOURCE_TEMP = "temp-source";
const LAYER_FILL = "polygon-fill";
const LAYER_OUTLINE = "polygon-outline";
const LAYER_LABELS = "polygon-labels";
const LAYER_HIGHLIGHT = "highlight-line";
const LAYER_DRAW_FILL = "draw-fill";
const LAYER_DRAW_LINE = "draw-line";
const LAYER_DRAW_POINTS = "draw-points";

const MAP_CENTER: LngLatLike = [106.6521, 11.1836];
const MAP_ZOOM = 17;
const USE_MOCK_DATA = false;
const DAILY_CHECK_STORAGE_KEY = "webgis.daily-checks.v1";

const emptyForm: DrawForm = {
  ma_so_khoan: "",
  nhan_vien_id: "",
  ho_ten: "",
  to_doi: "",
  so_mo: 0,
};

function closeRing(coords: RingCoordinate[]): RingCoordinate[] {
  if (coords.length < 3) {
    return coords;
  }

  const first = coords[0];
  const last = coords[coords.length - 1];
  if (first[0] === last[0] && first[1] === last[1]) {
    return coords;
  }

  return [...coords, first];
}

function stringToColor(value: string) {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = value.charCodeAt(i) + ((hash << 5) - hash);
  }
  const hue = Math.abs(hash % 360);
  return `hsl(${hue} 70% 50%)`;
}

function getKhuColorKey(maSoKhoan: string) {
  const raw = maSoKhoan.trim();
  if (!raw) {
    return "KHU-KHAC";
  }

  const normalized = raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase();

  const match = normalized.match(/KHU\s*([A-Z0-9]+)/);
  if (match) {
    return `KHU-${match[1]}`;
  }

  return normalized;
}

function getKhuColor(maSoKhoan: string) {
  const key = getKhuColorKey(maSoKhoan);
  const match = key.match(/KHU-([0-9]+)/);

  // Fixed palette to guarantee neighboring khu groups are visually distinct.
  const palette = [
    "#2563eb",
    "#dc2626",
    "#16a34a",
    "#d97706",
    "#7c3aed",
    "#0891b2",
    "#be123c",
    "#65a30d",
  ];

  if (match) {
    const khuNumber = Number(match[1]);
    if (Number.isFinite(khuNumber) && khuNumber > 0) {
      return palette[(khuNumber - 1) % palette.length];
    }
  }

  return stringToColor(key);
}

function ringToText(coords: RingCoordinate[]) {
  return coords.map((c) => `${c[0].toFixed(6)},${c[1].toFixed(6)}`).join(";");
}

function geometryToRing(item: KhuVucKhoan): RingCoordinate[] {
  const ring = item.geom_geojson.coordinates[0] || [];
  const withoutClose = [...ring];
  if (withoutClose.length > 1) {
    const first = withoutClose[0];
    const last = withoutClose[withoutClose.length - 1];
    if (first[0] === last[0] && first[1] === last[1]) {
      withoutClose.pop();
    }
  }
  return withoutClose;
}

function getRingBounds(ring: RingCoordinate[]) {
  if (ring.length === 0) {
    return null;
  }

  let minLng = ring[0][0];
  let minLat = ring[0][1];
  let maxLng = ring[0][0];
  let maxLat = ring[0][1];

  ring.forEach(([lng, lat]) => {
    minLng = Math.min(minLng, lng);
    minLat = Math.min(minLat, lat);
    maxLng = Math.max(maxLng, lng);
    maxLat = Math.max(maxLat, lat);
  });

  return { minLng, minLat, maxLng, maxLat };
}

function getTodayDate() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function getTodayMonth() {
  return getTodayDate().slice(0, 7);
}

function normalizeStatusText(value?: string | null): WorkStatus {
  const text = (value || "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d");
  if (!text) {
    return "CHUA_KIEM_TRA";
  }
  if (text.includes("dat") || text.includes("xong") || text.includes("hoan thanh")) {
    return "DAT";
  }
  if (text.includes("khong dat") || text.includes("chua dat") || text.includes("that bai")) {
    return "CHUA_DAT";
  }
  return "CHUA_KIEM_TRA";
}

function getStatusLabel(status: WorkStatus) {
  if (status === "DAT") {
    return "Đạt";
  }
  if (status === "CHUA_DAT") {
    return "Chưa đạt";
  }
  return "Chưa kiểm tra";
}

function getStatusColor(status: WorkStatus) {
  if (status === "DAT") {
    return "#34C759";
  }
  if (status === "CHUA_DAT") {
    return "#FF3B30";
  }
  return "#8E8E93";
}

function matchStatusFilter(status: WorkStatus, filter: StatusFilter) {
  if (filter === "ALL") {
    return true;
  }
  return status === filter;
}

function getCheckKey(date: string, id: number) {
  return `${date}|${id}`;
}

function getKhuLabelFromKey(key: string) {
  if (key === "ALL") {
    return "Tất cả khu";
  }
  return key.replace("KHU-", "KHU ");
}

export default function WebGisApp() {
  const mapRef = useRef<MapLibreMap | null>(null);
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const markersRef = useRef<Marker[]>([]);

  const modeRef = useRef<Mode>("VIEW");
  const recordsRef = useRef<KhuVucKhoan[]>([]);
  const satelliteRef = useRef(false);
  const selectedDateRef = useRef(getTodayDate());
  const statusFilterRef = useRef<StatusFilter>("ALL");
  const dailyChecksRef = useRef<DailyCheckMap>({});
  const drawCoordsRef = useRef<RingCoordinate[]>([]);
  const editCoordsRef = useRef<RingCoordinate[]>([]);

  const [mode, setMode] = useState<Mode>("VIEW");
  const [isSatellite, setIsSatellite] = useState(false);
  const [zoom, setZoom] = useState(17);
  const [loading, setLoading] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const [records, setRecords] = useState<KhuVucKhoan[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [drawCoords, setDrawCoords] = useState<RingCoordinate[]>([]);
  const [drawMouse, setDrawMouse] = useState<RingCoordinate | null>(null);
  const [editCoords, setEditCoords] = useState<RingCoordinate[]>([]);
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelMode, setPanelMode] = useState<PanelMode>("DETAIL");
  const [drawForm, setDrawForm] = useState<DrawForm>(emptyForm);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [searchText, setSearchText] = useState("");
  const [hiddenKhuKeys, setHiddenKhuKeys] = useState<string[]>([]);
  const [selectedDate, setSelectedDate] = useState(getTodayDate());
  const [selectedMonth, setSelectedMonth] = useState(getTodayMonth());
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("ALL");
  const [dailyChecks, setDailyChecks] = useState<DailyCheckMap>({});
  const [reportKhuKey, setReportKhuKey] = useState("ALL");

  const [swipeStartY, setSwipeStartY] = useState<number | null>(null);

  const hiddenKhuRef = useRef<string[]>([]);

  const selectedItem = useMemo(
    () => records.find((item) => item.id === selectedId) || null,
    [records, selectedId],
  );

  const resolveStatusForDate = useCallback(
    (item: KhuVucKhoan, date: string): WorkStatus => {
      const override = dailyChecks[getCheckKey(date, item.id)];
      if (override) {
        return override.status;
      }

      if (date === getTodayDate()) {
        return normalizeStatusText(item.trang_thai);
      }
      return "CHUA_KIEM_TRA";
    },
    [dailyChecks],
  );

  const dailyReport = useMemo(() => {
    const rows = records
      .filter((item) => reportKhuKey === "ALL" || getKhuColorKey(item.ma_so_khoan) === reportKhuKey)
      .map((item) => {
      const status = resolveStatusForDate(item, selectedDate);
      return {
        id: item.id,
        maSoKhoan: item.ma_so_khoan,
        hoTen: item.ho_ten,
        toDoi: item.to_doi,
        status,
      };
      });

    const dat = rows.filter((r) => r.status === "DAT").length;
    const chuaDat = rows.filter((r) => r.status === "CHUA_DAT").length;
    const chuaKiemTra = rows.filter((r) => r.status === "CHUA_KIEM_TRA").length;
    const tong = rows.length;
    const checked = dat + chuaDat;
    const tyLeHoanThanh = tong > 0 ? Math.round((checked / tong) * 100) : 0;

    return {
      rows,
      dat,
      chuaDat,
      chuaKiemTra,
      tong,
      checked,
      tyLeHoanThanh,
    };
  }, [records, reportKhuKey, resolveStatusForDate, selectedDate]);

  const monthlyReport = useMemo(() => {
    const monthPrefix = `${selectedMonth}-`;
    const daySet = new Set<string>();

    Object.keys(dailyChecks).forEach((key) => {
      const day = key.split("|")[0];
      if (day.startsWith(monthPrefix)) {
        daySet.add(day);
      }
    });

    const today = getTodayDate();
    if (today.startsWith(monthPrefix)) {
      daySet.add(today);
    }

    const days = Array.from(daySet).sort();
    const perDay = days.map((day) => {
      let dat = 0;
      let chuaDat = 0;
      let chuaKiemTra = 0;

      const items = records.filter(
        (item) => reportKhuKey === "ALL" || getKhuColorKey(item.ma_so_khoan) === reportKhuKey,
      );

      items.forEach((item) => {
        const status = resolveStatusForDate(item, day);
        if (status === "DAT") {
          dat += 1;
        } else if (status === "CHUA_DAT") {
          chuaDat += 1;
        } else {
          chuaKiemTra += 1;
        }
      });

      const tong = items.length;
      const checked = dat + chuaDat;
      const tyLeHoanThanh = tong > 0 ? Math.round((checked / tong) * 100) : 0;

      return { day, dat, chuaDat, chuaKiemTra, tong, checked, tyLeHoanThanh };
    });

    const tongNgay = perDay.length;
    const avgTyLe =
      tongNgay > 0 ? Math.round(perDay.reduce((sum, d) => sum + d.tyLeHoanThanh, 0) / tongNgay) : 0;

    return {
      perDay,
      tongNgay,
      avgTyLe,
    };
  }, [dailyChecks, records, reportKhuKey, resolveStatusForDate, selectedMonth]);

  const searchResults = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    if (!q) {
      return [];
    }

    return records
      .filter((item) => {
        const status = resolveStatusForDate(item, selectedDate);
        if (!matchStatusFilter(status, statusFilter)) {
          return false;
        }

        return (
          item.ma_so_khoan.toLowerCase().includes(q) ||
          item.ho_ten.toLowerCase().includes(q) ||
          item.nhan_vien_id.toLowerCase().includes(q) ||
          item.to_doi.toLowerCase().includes(q)
        );
      })
      .slice(0, 8);
  }, [records, resolveStatusForDate, searchText, selectedDate, statusFilter]);

  const legendItems = useMemo(() => {
    const map = new Map<string, LegendItem>();
    records.forEach((item) => {
      const key = getKhuColorKey(item.ma_so_khoan);
      if (map.has(key)) {
        return;
      }

      map.set(key, {
        key,
        label: key.replace("KHU-", "KHU "),
        color: getKhuColor(item.ma_so_khoan),
      });
    });

    return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label));
  }, [records]);

  const reportKhuOptions = useMemo(
    () => [{ key: "ALL", label: "Tất cả khu" }, ...legendItems.map((item) => ({ key: item.key, label: item.label }))],
    [legendItems],
  );

  const statusText = useMemo(() => {
    if (mode === "DRAW") {
      return "Bấm để vẽ...";
    }
    if (mode === "EDIT" && editCoords.length > 0) {
      return selectedItem ? `Đang sửa: ${selectedItem.ma_so_khoan}` : "Đang sửa";
    }
    if (mode === "EDIT") {
      return "Chọn vùng để sửa";
    }
    return "Chế độ xem";
  }, [mode, editCoords.length, selectedItem]);

  const styleUrl = useMemo(() => {
    const key = getMapTilerKey();
    return isSatellite
      ? `https://api.maptiler.com/maps/satellite/style.json?key=${key}`
      : `https://api.maptiler.com/maps/streets-v2/style.json?key=${key}`;
  }, [isSatellite]);

  const initialStyleRef = useRef("");
  if (!initialStyleRef.current) {
    initialStyleRef.current = styleUrl;
  }

  const pushToast = useCallback((message: string) => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev, { id, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3000);
  }, []);

  const clearMarkers = useCallback(() => {
    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];
  }, []);

  const clearHighlight = useCallback(() => {
    const map = mapRef.current;
    if (!map) {
      return;
    }
    const source = map.getSource(SOURCE_HIGHLIGHT) as GeoJSONSource | undefined;
    if (source) {
      source.setData({ type: "FeatureCollection", features: [] });
    }
  }, []);

  const updateTempLayer = useCallback(() => {
    const map = mapRef.current;
    if (!map) {
      return;
    }
    const source = map.getSource(SOURCE_TEMP) as GeoJSONSource | undefined;
    if (!source) {
      return;
    }

    const features: GeoJSON.Feature[] = [];

    if (modeRef.current === "DRAW") {
      const display = [...drawCoords];
      if (drawMouse) {
        display.push(drawMouse);
      }

      if (display.length > 1) {
        features.push({
          type: "Feature",
          geometry: { type: "LineString", coordinates: display },
          properties: {},
        });
      }

      if (display.length > 2) {
        features.push({
          type: "Feature",
          geometry: { type: "Polygon", coordinates: [closeRing(display)] },
          properties: {},
        });
      }

      display.forEach((pt) => {
        features.push({
          type: "Feature",
          geometry: { type: "Point", coordinates: pt },
          properties: {},
        });
      });
    }

    if (modeRef.current === "EDIT" && editCoords.length > 0) {
      const closed = closeRing(editCoords);
      features.push({
        type: "Feature",
        geometry: { type: "LineString", coordinates: closed },
        properties: {},
      });
      features.push({
        type: "Feature",
        geometry: { type: "Polygon", coordinates: [closed] },
        properties: {},
      });
    }

    source.setData({ type: "FeatureCollection", features });
  }, [drawCoords, drawMouse, editCoords]);

  const renderData = useCallback(() => {
    const map = mapRef.current;
    if (!map) {
      return;
    }
    const source = map.getSource(SOURCE_POLYGONS) as GeoJSONSource | undefined;
    if (!source) {
      return;
    }

    const today = getTodayDate();
    const currentDate = selectedDateRef.current;
    const currentFilter = statusFilterRef.current;

    const features = recordsRef.current
      .filter((item) => {
        if (hiddenKhuRef.current.includes(getKhuColorKey(item.ma_so_khoan))) {
          return false;
        }

        const override = dailyChecksRef.current[getCheckKey(currentDate, item.id)];
        const status = override?.status || (currentDate === today ? normalizeStatusText(item.trang_thai) : "CHUA_KIEM_TRA");
        return matchStatusFilter(status, currentFilter);
      })
      .map((item) => ({
        type: "Feature" as const,
        geometry: item.geom_geojson,
        properties: {
          id: item.id,
          maSoKhuVucKhoan: item.ma_so_khoan,
          nhanVien: item.nhan_vien_id,
          hoTen: item.ho_ten,
          to: item.to_doi,
          dienTich: item.dien_tich,
          soMo: item.so_mo,
          bienBanKiemTra: item.bien_ban_url,
          _color: getKhuColor(item.ma_so_khoan),
        },
      }));

    source.setData({
      type: "FeatureCollection",
      features,
    });
  }, []);

  const ensureLayers = useCallback(() => {
    const map = mapRef.current;
    if (!map) {
      return;
    }

    if (!map.getSource(SOURCE_POLYGONS)) {
      map.addSource(SOURCE_POLYGONS, {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
    }

    if (!map.getSource(SOURCE_HIGHLIGHT)) {
      map.addSource(SOURCE_HIGHLIGHT, {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
    }

    if (!map.getSource(SOURCE_TEMP)) {
      map.addSource(SOURCE_TEMP, {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
    }

    [
      LAYER_FILL,
      LAYER_OUTLINE,
      LAYER_LABELS,
      LAYER_HIGHLIGHT,
      LAYER_DRAW_FILL,
      LAYER_DRAW_LINE,
      LAYER_DRAW_POINTS,
    ].forEach((id) => {
      if (map.getLayer(id)) {
        map.removeLayer(id);
      }
    });

    map.addLayer({
      id: LAYER_FILL,
      type: "fill",
      source: SOURCE_POLYGONS,
      paint: {
        "fill-color": ["get", "_color"],
        "fill-opacity": 0.4,
      },
    });

    map.addLayer({
      id: LAYER_OUTLINE,
      type: "line",
      source: SOURCE_POLYGONS,
      paint: {
        "line-color": satelliteRef.current ? "#ffffff" : "#000000",
        "line-width": 1.5,
        "line-opacity": satelliteRef.current ? 0.8 : 0.3,
      },
    });

    map.addLayer({
      id: LAYER_LABELS,
      type: "symbol",
      source: SOURCE_POLYGONS,
      layout: {
        "text-field": [
          "step",
          ["zoom"],
          ["to-string", ["get", "maSoKhuVucKhoan"]],
          17,
          [
            "concat",
            ["to-string", ["get", "maSoKhuVucKhoan"]],
            "\n",
            ["to-string", ["get", "hoTen"]],
          ],
        ],
        "text-size": ["step", ["zoom"], 12, 17, 13],
        "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
        "text-anchor": "center",
      },
      paint: {
        "text-color": "#333",
        "text-halo-color": "#fff",
        "text-halo-width": 2,
      },
    });

    map.addLayer({
      id: LAYER_HIGHLIGHT,
      type: "line",
      source: SOURCE_HIGHLIGHT,
      paint: {
        "line-color": "#007AFF",
        "line-width": 5,
      },
    });

    map.addLayer({
      id: LAYER_DRAW_FILL,
      type: "fill",
      source: SOURCE_TEMP,
      paint: {
        "fill-color": "#FF3B30",
        "fill-opacity": 0.3,
      },
      filter: ["==", ["geometry-type"], "Polygon"],
    });

    map.addLayer({
      id: LAYER_DRAW_LINE,
      type: "line",
      source: SOURCE_TEMP,
      paint: {
        "line-color": "#FF3B30",
        "line-width": 3,
        "line-dasharray": [2, 1],
      },
      filter: ["==", ["geometry-type"], "LineString"],
    });

    map.addLayer({
      id: LAYER_DRAW_POINTS,
      type: "circle",
      source: SOURCE_TEMP,
      paint: {
        "circle-color": "#FF3B30",
        "circle-radius": 4,
        "circle-stroke-width": 2,
        "circle-stroke-color": "#ffffff",
      },
      filter: ["==", ["geometry-type"], "Point"],
    });

    renderData();
  }, [renderData]);

  const fetchData = useCallback(async () => {
    if (USE_MOCK_DATA) {
      setLoading(true);
      try {
        const typed = await loadMockKhuVucData();
        setRecords(typed);
        pushToast(`Đã nạp dữ liệu cứng (${typed.length} vùng)`);
      } catch (error) {
        const message = error instanceof Error ? error.message : "Không xác định";
        pushToast(`Lỗi nạp dữ liệu cứng: ${message}`);
      } finally {
        setLoading(false);
      }
      return;
    }

    const supabase = getSupabaseClient();
    if (!supabase) {
      pushToast("Không khởi tạo được Supabase");
      return;
    }

    setLoading(true);
    const { data, error } = await supabase.rpc("fn_get_khu_vuc_khoan", {
      search_text: null,
    });
    setLoading(false);

    if (error) {
      pushToast(`Lỗi tải dữ liệu: ${error.message}`);
      return;
    }

    const typed = (data || []) as KhuVucKhoan[];
    setRecords(typed);
    pushToast("Đã cập nhật dữ liệu");
  }, [pushToast]);

  const selectItem = useCallback((item: KhuVucKhoan, openPanel = true) => {
    const map = mapRef.current;
    if (!map) {
      return;
    }

    // Highlight the polygon without zooming
    const source = map.getSource(SOURCE_HIGHLIGHT) as GeoJSONSource | undefined;
    if (source) {
      source.setData({
        type: "FeatureCollection",
        features: [{ type: "Feature", geometry: item.geom_geojson, properties: {} }],
      });
    }

    setSelectedId(item.id);
    setPanelMode("DETAIL");
    if (openPanel) {
      setPanelOpen(true);
    }
  }, []);

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  useEffect(() => {
    recordsRef.current = records;
    renderData();
  }, [records, renderData]);

  useEffect(() => {
    drawCoordsRef.current = drawCoords;
  }, [drawCoords]);

  useEffect(() => {
    editCoordsRef.current = editCoords;
  }, [editCoords]);

  useEffect(() => {
    selectedDateRef.current = selectedDate;
    renderData();
  }, [selectedDate, renderData]);

  useEffect(() => {
    statusFilterRef.current = statusFilter;
    renderData();
  }, [statusFilter, renderData]);

  useEffect(() => {
    dailyChecksRef.current = dailyChecks;
    renderData();
  }, [dailyChecks, renderData]);

  useEffect(() => {
    satelliteRef.current = isSatellite;
  }, [isSatellite]);

  useEffect(() => {
    hiddenKhuRef.current = hiddenKhuKeys;
    renderData();
  }, [hiddenKhuKeys, renderData]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const raw = window.localStorage.getItem(DAILY_CHECK_STORAGE_KEY);
    if (!raw) {
      return;
    }

    try {
      const parsed = JSON.parse(raw) as DailyCheckMap;
      setDailyChecks(parsed);
    } catch {
      window.localStorage.removeItem(DAILY_CHECK_STORAGE_KEY);
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    window.localStorage.setItem(DAILY_CHECK_STORAGE_KEY, JSON.stringify(dailyChecks));
  }, [dailyChecks]);

  useEffect(() => {
    updateTempLayer();
  }, [updateTempLayer]);

  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) {
      return;
    }

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: initialStyleRef.current,
      center: MAP_CENTER,
      zoom: MAP_ZOOM,
      pitch: 0,
      attributionControl: false,
    });

    mapRef.current = map;

    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
    map.addControl(
      new maplibregl.GeolocateControl({
        positionOptions: { enableHighAccuracy: true },
        trackUserLocation: true,
      }),
      "bottom-right",
    );

    map.on("style.load", () => {
      ensureLayers();
    });

    map.on("zoom", () => {
      setZoom(map.getZoom());
    });

    map.on("load", () => {
      setZoom(map.getZoom());
      void fetchData();
    });

    map.on("click", (e) => {
      const features = map.queryRenderedFeatures(e.point, { layers: [LAYER_FILL] });
      const clicked = features.length > 0 ? features[0] : null;

      if (modeRef.current === "DRAW") {
        setDrawCoords((prev) => [...prev, [e.lngLat.lng, e.lngLat.lat]]);
        return;
      }

      if (modeRef.current === "EDIT") {
        if (!clicked || editCoordsRef.current.length > 0) {
          return;
        }

        const idValue = clicked.properties?.id;
        const id = typeof idValue === "number" ? idValue : Number(idValue);
        const target = recordsRef.current.find((r) => r.id === id);
        if (!target) {
          pushToast("Không tìm thấy khu vực");
          return;
        }

        setSelectedId(target.id);
        setEditCoords(geometryToRing(target));

        clearMarkers();
        geometryToRing(target).forEach((coord, index) => {
          const el = document.createElement("div");
          el.style.width = "14px";
          el.style.height = "14px";
          el.style.background = "#FF3B30";
          el.style.borderRadius = "50%";
          el.style.border = "2px solid white";
          el.style.boxShadow = "0 0 4px rgba(0,0,0,0.5)";
          el.style.cursor = "grab";

          const marker = new maplibregl.Marker({ element: el, draggable: true }).setLngLat(coord).addTo(map);
          marker.on("drag", () => {
            const lngLat = marker.getLngLat();
            setEditCoords((prev) => {
              const next = prev.length > 0 ? [...prev] : geometryToRing(target);
              next[index] = [lngLat.lng, lngLat.lat];
              return next;
            });
          });
          markersRef.current.push(marker);
        });

        pushToast("Đang sửa tọa độ đỉnh");
        return;
      }

      if (!clicked) {
        setPanelOpen(false);
        clearHighlight();
        return;
      }

      const idValue = clicked.properties?.id;
      const id = typeof idValue === "number" ? idValue : Number(idValue);
      const target = recordsRef.current.find((r) => r.id === id);
      if (!target) {
        return;
      }

      selectItem(target, true);
    });

    map.on("mousemove", (e) => {
      if (modeRef.current !== "DRAW" || drawCoordsRef.current.length === 0) {
        return;
      }
      setDrawMouse([e.lngLat.lng, e.lngLat.lat]);
    });

    return () => {
      clearMarkers();
      map.remove();
      mapRef.current = null;
    };
  }, [ensureLayers, fetchData, clearMarkers, clearHighlight, pushToast, selectItem]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) {
      return;
    }
    map.setStyle(styleUrl);
  }, [styleUrl]);

  const setModeAction = (newMode: Mode) => {
    setPanelOpen(false);
    clearHighlight();

    if (modeRef.current === "DRAW") {
      setDrawCoords([]);
      setDrawMouse(null);
      setDrawForm(emptyForm);
    }

    if (modeRef.current === "EDIT") {
      clearMarkers();
      setEditCoords([]);
      setSelectedId(null);
    }

    const next = modeRef.current === newMode ? "VIEW" : newMode;
    setMode(next);

    if (next === "DRAW") {
      pushToast("Bấm lên bản đồ để bắt đầu vẽ");
    }
    if (next === "EDIT") {
      pushToast("Bấm vào một khu vực để chỉnh sửa");
    }
  };

  const undoDraw = () => {
    setDrawCoords((prev) => prev.slice(0, -1));
  };

  const fitAllVisible = useCallback(() => {
    const map = mapRef.current;
    if (!map) {
      return;
    }

    const today = getTodayDate();
    const currentDate = selectedDateRef.current;
    const currentFilter = statusFilterRef.current;

    const visible = recordsRef.current.filter((item) => {
      if (hiddenKhuRef.current.includes(getKhuColorKey(item.ma_so_khoan))) {
        return false;
      }

      const override = dailyChecksRef.current[getCheckKey(currentDate, item.id)];
      const status = override?.status || (currentDate === today ? normalizeStatusText(item.trang_thai) : "CHUA_KIEM_TRA");
      return matchStatusFilter(status, currentFilter);
    });
    if (visible.length === 0) {
      pushToast("Không có khu vực hiển thị");
      return;
    }

    let minLng = Infinity;
    let minLat = Infinity;
    let maxLng = -Infinity;
    let maxLat = -Infinity;

    visible.forEach((item) => {
      const ring = geometryToRing(item);
      const b = getRingBounds(ring);
      if (!b) {
        return;
      }
      minLng = Math.min(minLng, b.minLng);
      minLat = Math.min(minLat, b.minLat);
      maxLng = Math.max(maxLng, b.maxLng);
      maxLat = Math.max(maxLat, b.maxLat);
    });

    if (!Number.isFinite(minLng)) {
      return;
    }

    map.fitBounds(
      [
        [minLng, minLat],
        [maxLng, maxLat],
      ],
      { padding: 60, duration: 700 },
    );
  }, [pushToast]);

  const savePolygon = async (payload: {
    id: number | null;
    ma_so_khoan: string;
    nhan_vien_id: string;
    ho_ten: string;
    to_doi: string;
    so_mo: number;
    coordinates: RingCoordinate[];
  }) => {
    if (USE_MOCK_DATA) {
      setRecords((prev) => {
        const geometry = {
          type: "Polygon" as const,
          coordinates: [closeRing(payload.coordinates)],
        };

        if (payload.id === null) {
          const maxId = prev.reduce((max, item) => Math.max(max, item.id), 0);
          const nextItem: KhuVucKhoan = {
            id: maxId + 1,
            ma_so_khoan: payload.ma_so_khoan,
            nhan_vien_id: payload.nhan_vien_id,
            ho_ten: payload.ho_ten,
            to_doi: payload.to_doi,
            so_mo: payload.so_mo,
            dien_tich: turfArea(turfPolygon([closeRing(payload.coordinates)])),
            bien_ban_url: null,
            geom_geojson: geometry,
          };
          return [...prev, nextItem];
        }

        return prev.map((item) => {
          if (item.id !== payload.id) {
            return item;
          }
          return {
            ...item,
            ma_so_khoan: payload.ma_so_khoan,
            nhan_vien_id: payload.nhan_vien_id,
            ho_ten: payload.ho_ten,
            to_doi: payload.to_doi,
            so_mo: payload.so_mo,
            dien_tich: turfArea(turfPolygon([closeRing(payload.coordinates)])),
            geom_geojson: geometry,
          };
        });
      });

      return true;
    }

    const supabase = getSupabaseClient();
    if (!supabase) {
      pushToast("Không khởi tạo được Supabase");
      return false;
    }

    setSaving(true);
    const { error } = await supabase.rpc("fn_save_khu_vuc_khoan", {
      p_id: payload.id,
      p_ma_so_khoan: payload.ma_so_khoan,
      p_nhan_vien_id: payload.nhan_vien_id,
      p_ho_ten: payload.ho_ten,
      p_to_doi: payload.to_doi,
      p_so_mo: payload.so_mo,
      p_geom_geojson: {
        type: "Polygon",
        coordinates: [closeRing(payload.coordinates)],
      },
    });
    setSaving(false);

    if (error) {
      pushToast(`Lưu thất bại: ${error.message}`);
      return false;
    }

    await fetchData();
    return true;
  };

  const finishDraw = () => {
    if (drawCoords.length < 3) {
      pushToast("Cần ít nhất 3 điểm");
      return;
    }
    setPanelMode("CREATE");
    setPanelOpen(true);
  };

  const createFromDraw = async () => {
    if (!drawForm.ma_so_khoan || !drawForm.nhan_vien_id || !drawForm.ho_ten || !drawForm.to_doi) {
      pushToast("Nhập đầy đủ thông tin khu vực");
      return;
    }

    const success = await savePolygon({
      id: null,
      ma_so_khoan: drawForm.ma_so_khoan,
      nhan_vien_id: drawForm.nhan_vien_id,
      ho_ten: drawForm.ho_ten,
      to_doi: drawForm.to_doi,
      so_mo: drawForm.so_mo,
      coordinates: drawCoords,
    });

    if (!success) {
      return;
    }

    pushToast("Đã tạo khu vực mới");
    setPanelOpen(false);
    setDrawCoords([]);
    setDrawMouse(null);
    setDrawForm(emptyForm);
    setMode("VIEW");
    modeRef.current = "VIEW";
  };

  const finishEdit = async () => {
    if (!selectedItem || editCoords.length < 3) {
      pushToast("Không đủ dữ liệu để lưu sửa");
      return;
    }

    const success = await savePolygon({
      id: selectedItem.id,
      ma_so_khoan: selectedItem.ma_so_khoan,
      nhan_vien_id: selectedItem.nhan_vien_id,
      ho_ten: selectedItem.ho_ten,
      to_doi: selectedItem.to_doi,
      so_mo: selectedItem.so_mo,
      coordinates: editCoords,
    });

    if (!success) {
      return;
    }

    clearMarkers();
    setEditCoords([]);
    setMode("VIEW");
    modeRef.current = "VIEW";
    pushToast("Đã lưu thay đổi");
  };

  const uploadFile = async (file: File) => {
    if (!selectedItem) {
      pushToast("Chưa chọn khu vực");
      return;
    }

    if (USE_MOCK_DATA) {
      const localUrl = URL.createObjectURL(file);
      setRecords((prev) =>
        prev.map((item) => (item.id === selectedItem.id ? { ...item, bien_ban_url: localUrl } : item)),
      );
      pushToast("Đã gắn file tạm thời (mock)");
      return;
    }

    const supabase = getSupabaseClient();
    if (!supabase) {
      pushToast("Không khởi tạo được Supabase");
      return;
    }

    setUploading(true);
    setLoading(true);

    const ext = file.name.split(".").pop() || "bin";
    const filePath = `${selectedItem.ma_so_khoan}/${selectedItem.id}-${Date.now()}.${ext}`;

    const { error: upErr } = await supabase.storage.from("bien-ban").upload(filePath, file, {
      upsert: true,
      contentType: file.type,
      cacheControl: "3600",
    });

    if (upErr) {
      setUploading(false);
      setLoading(false);
      pushToast(`Tải lên thất bại: ${upErr.message}`);
      return;
    }

    const { data } = supabase.storage.from("bien-ban").getPublicUrl(filePath);
    const { error: urlErr } = await supabase.rpc("fn_update_bien_ban_url", {
      p_id: selectedItem.id,
      p_bien_ban_url: data.publicUrl,
    });

    setUploading(false);
    setLoading(false);

    if (urlErr) {
      pushToast(`Cập nhật URL thất bại: ${urlErr.message}`);
      return;
    }

    pushToast("Tải lên thành công");
    await fetchData();
  };

  const setSelectedStatus = useCallback(
    (status: WorkStatus) => {
      if (!selectedItem) {
        pushToast("Chưa chọn khu vực");
        return;
      }

      const next: DailyCheckRecord = {
        status,
        checkedAt: new Date().toISOString(),
        checkedBy: selectedItem.ho_ten || selectedItem.nhan_vien_id || "Không rõ",
      };

      setDailyChecks((prev) => ({
        ...prev,
        [getCheckKey(selectedDate, selectedItem.id)]: next,
      }));

      if (selectedDate === getTodayDate()) {
        setRecords((prev) =>
          prev.map((item) =>
            item.id === selectedItem.id
              ? {
                  ...item,
                  trang_thai: getStatusLabel(status),
                }
              : item,
          ),
        );
      }

      pushToast(`Đã cập nhật trạng thái: ${getStatusLabel(status)}`);
    },
    [selectedDate, selectedItem, pushToast],
  );

  const printDailyReport = useCallback(() => {
    if (typeof window === "undefined") {
      return;
    }

    const win = window.open("", "_blank", "width=1024,height=800");
    if (!win) {
      pushToast("Không mở được cửa sổ in");
      return;
    }

    const rows = dailyReport.rows
      .map((r, idx) => {
        const check = dailyChecks[getCheckKey(selectedDate, r.id)];
        const source = records.find((it) => it.id === r.id);
        const checkedAt = check?.checkedAt ? new Date(check.checkedAt).toLocaleTimeString("vi-VN") : "";
        const checkedBy = check?.checkedBy || "";
        const bienBan = source?.bien_ban_url ? "Có" : "Không";
        const dat = r.status === "DAT" ? "X" : "";
        const chuaDat = r.status === "CHUA_DAT" ? "X" : "";
        const chuaKiemTra = r.status === "CHUA_KIEM_TRA" ? "X" : "";

        return `<tr>
          <td class="text-center">${idx + 1}</td>
          <td>${r.maSoKhoan}</td>
          <td>${r.hoTen}</td>
          <td>${r.toDoi}</td>
          <td class="text-center">${dat}</td>
          <td class="text-center">${chuaDat}</td>
          <td class="text-center">${chuaKiemTra}</td>
          <td class="text-center">${bienBan}</td>
          <td>${checkedBy}</td>
          <td class="text-center">${checkedAt}</td>
        </tr>`;
      })
      .join("");

    win.document.write(`<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Bảng kiểm tra vệ sinh quét đường ${getKhuLabelFromKey(reportKhuKey)} ngày ${selectedDate}</title>
    <style>
      body { font-family: 'Times New Roman', serif; padding: 18px 22px; color: #111; }
      .head { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 8px; }
      .head-left { font-size: 12px; line-height: 1.4; }
      .head-right { font-size: 12px; text-align: center; line-height: 1.4; }
      .line { border-top: 1px solid #111; width: 120px; margin: 3px auto 0; }
      h1 { margin: 10px 0 2px; text-align: center; font-size: 18px; text-transform: uppercase; }
      .subtitle { text-align: center; margin-bottom: 10px; font-size: 13px; }
      .meta { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; margin: 10px 0 12px; }
      .meta-item { border: 1px solid #111; padding: 6px 8px; font-size: 12px; }
      table { width: 100%; border-collapse: collapse; }
      th, td { border: 1px solid #111; padding: 6px 6px; font-size: 11px; text-align: left; }
      th { text-align: center; background: #f8f8f8; }
      .text-center { text-align: center; }
      .note { margin-top: 8px; font-size: 11px; font-style: italic; }
      .sign-row { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 20px; margin-top: 18px; }
      .sign-box { text-align: center; font-size: 12px; }
      .sign-title { font-weight: 700; }
      .sign-sub { font-style: italic; margin-top: 2px; }
      .sign-space { height: 70px; }
    </style>
  </head>
  <body>
    <div class="head">
      <div class="head-left">
        <div><strong>ĐƠN VỊ QUẢN LÝ</strong></div>
        <div>Bộ phận vệ sinh môi trường</div>
      </div>
      <div class="head-right">
        <div><strong>CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</strong></div>
        <div>Độc lập - Tự do - Hạnh phúc</div>
        <div class="line"></div>
      </div>
    </div>

    <h1>Bảng kiểm tra vệ sinh quét đường hằng ngày</h1>
    <div class="subtitle">${getKhuLabelFromKey(reportKhuKey)} - Ngày kiểm tra: ${selectedDate}</div>

    <div class="meta">
      <div class="meta-item"><strong>Phạm vi:</strong> ${getKhuLabelFromKey(reportKhuKey)}</div>
      <div class="meta-item"><strong>Đã kiểm tra:</strong> ${dailyReport.checked}</div>
      <div class="meta-item"><strong>Đạt:</strong> ${dailyReport.dat} | <strong>Chưa đạt:</strong> ${dailyReport.chuaDat}</div>
      <div class="meta-item"><strong>Hoàn thành:</strong> ${dailyReport.tyLeHoanThanh}%</div>
    </div>

    <table>
      <thead>
        <tr>
          <th>STT</th>
          <th>Mã khu/khoán</th>
          <th>Nhân viên phụ trách</th>
          <th>Tổ</th>
          <th>Đạt</th>
          <th>Chưa đạt</th>
          <th>Chưa kiểm tra</th>
          <th>Biên bản</th>
          <th>Người kiểm</th>
          <th>Giờ kiểm</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>

    <div class="note">Ghi chú: Đánh dấu X vào cột trạng thái tương ứng. "Biên bản" = có file đính kèm.</div>

    <div class="sign-row">
      <div class="sign-box">
        <div class="sign-title">Người lập bảng</div>
        <div class="sign-sub">(Ký, ghi rõ họ tên)</div>
        <div class="sign-space"></div>
      </div>
      <div class="sign-box">
        <div class="sign-title">Tổ trưởng</div>
        <div class="sign-sub">(Ký, ghi rõ họ tên)</div>
        <div class="sign-space"></div>
      </div>
      <div class="sign-box">
        <div class="sign-title">Người phê duyệt</div>
        <div class="sign-sub">(Ký, đóng dấu)</div>
        <div class="sign-space"></div>
      </div>
    </div>
  </body>
</html>`);

    win.document.close();
    win.focus();
    win.print();
  }, [dailyReport, dailyChecks, pushToast, records, reportKhuKey, selectedDate]);

  const printMonthlyReport = useCallback(() => {
    if (typeof window === "undefined") {
      return;
    }

    const win = window.open("", "_blank", "width=1024,height=800");
    if (!win) {
      pushToast("Không mở được cửa sổ in");
      return;
    }

    const rows = monthlyReport.perDay
      .map(
        (d, idx) => `<tr>
          <td class="text-center">${idx + 1}</td>
          <td class="text-center">${d.day}</td>
          <td class="text-center">${d.tong}</td>
          <td class="text-center">${d.checked}</td>
          <td class="text-center">${d.dat}</td>
          <td class="text-center">${d.chuaDat}</td>
          <td class="text-center">${d.chuaKiemTra}</td>
          <td class="text-center">${d.tyLeHoanThanh}%</td>
        </tr>`,
      )
      .join("");

    win.document.write(`<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Bảng tổng hợp kiểm tra vệ sinh quét đường ${getKhuLabelFromKey(reportKhuKey)} tháng ${selectedMonth}</title>
    <style>
      body { font-family: 'Times New Roman', serif; padding: 18px 22px; color: #111; }
      h1 { text-align: center; margin: 0 0 4px; font-size: 18px; text-transform: uppercase; }
      .subtitle { text-align: center; margin: 0 0 10px; font-size: 13px; }
      .summary { display: flex; gap: 10px; margin: 10px 0 12px; }
      .sum { border: 1px solid #111; padding: 6px 8px; font-size: 12px; }
      table { width: 100%; border-collapse: collapse; margin-top: 10px; }
      th, td { border: 1px solid #111; padding: 7px 6px; font-size: 11px; }
      th { background: #f8f8f8; text-align: center; }
      .text-center { text-align: center; }
      .sign { margin-top: 18px; text-align: right; font-size: 12px; }
      .sign-space { height: 70px; }
    </style>
  </head>
  <body>
    <h1>Bảng tổng hợp kiểm tra vệ sinh quét đường</h1>
    <div class="subtitle">${getKhuLabelFromKey(reportKhuKey)} - Tháng ${selectedMonth}</div>

    <div class="summary">
      <div class="sum"><strong>Số ngày có dữ liệu:</strong> ${monthlyReport.tongNgay}</div>
      <div class="sum"><strong>Tỉ lệ hoàn thành TB:</strong> ${monthlyReport.avgTyLe}%</div>
    </div>

    <table>
      <thead>
        <tr>
          <th>STT</th>
          <th>Ngày</th>
          <th>Tổng khu</th>
          <th>Đã kiểm tra</th>
          <th>Đạt</th>
          <th>Chưa đạt</th>
          <th>Chưa kiểm tra</th>
          <th>Hoàn thành</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>

    <div class="sign">
      <div>Ngày ...... tháng ...... năm ......</div>
      <div><strong>Người lập báo cáo</strong></div>
      <div>(Ký, ghi rõ họ tên)</div>
      <div class="sign-space"></div>
    </div>
  </body>
</html>`);

    win.document.close();
    win.focus();
    win.print();
  }, [monthlyReport, pushToast, reportKhuKey, selectedMonth]);

  const areaPreview = useMemo(() => {
    const ring = mode === "DRAW" ? drawCoords : editCoords;
    if (ring.length < 3) {
      return 0;
    }
    return turfArea(turfPolygon([closeRing(ring)]));
  }, [mode, drawCoords, editCoords]);

  const selectedItemStatus = useMemo(() => {
    if (!selectedItem) {
      return "CHUA_KIEM_TRA" as WorkStatus;
    }
    return resolveStatusForDate(selectedItem, selectedDate);
  }, [resolveStatusForDate, selectedDate, selectedItem]);

  const panelTitle = panelMode === "CREATE" ? "Tạo khu vực mới" : selectedItem?.ma_so_khoan || "Thông tin khu vực";

  return (
    <div className="page-root" aria-busy={loading}>
      <div ref={mapContainerRef} id="map" role="region" aria-label="Bản đồ khu vực" />

      <div id="loadingOverlay" style={{ opacity: loading ? 1 : 0 }} role="status" aria-live="polite">
        Đang tải dữ liệu...
      </div>

      <div id="toast-container" role="status" aria-live="polite" aria-atomic="true">
        {toasts.map((toast) => (
          <div key={toast.id} className="toast">
            {toast.message}
          </div>
        ))}
      </div>

      <div className="toolbar">
        <div className="search-wrap">
          <input
            className="search-input"
            placeholder="Tìm mã khu, họ tên, mã NV, tổ..."
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            aria-label="Tìm kiếm khu vực"
          />
          {searchResults.length > 0 && (
            <div className="search-results" role="listbox" aria-label="Kết quả tìm kiếm">
              {searchResults.map((item) => (
                <button
                  key={item.id}
                  className="search-item"
                  type="button"
                  onClick={() => {
                    selectItem(item, true);
                    setSearchText("");
                  }}
                >
                  <strong>{item.ma_so_khoan}</strong> - {item.ho_ten}
                </button>
              ))}
            </div>
          )}
        </div>

        <input
          className="date-input"
          type="date"
          value={selectedDate}
          onChange={(e) => setSelectedDate(e.target.value)}
          title="Ngày kiểm tra"
          aria-label="Ngày kiểm tra"
        />

        <input
          className="date-input"
          type="month"
          value={selectedMonth}
          onChange={(e) => setSelectedMonth(e.target.value)}
          title="Báo cáo tháng"
          aria-label="Tháng báo cáo"
        />

        <select
          className="status-select"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
          title="Lọc theo trạng thái"
          aria-label="Lọc theo trạng thái"
        >
          <option value="ALL">Tất cả trạng thái</option>
          <option value="CHUA_KIEM_TRA">Chưa kiểm tra</option>
          <option value="DAT">Đạt</option>
          <option value="CHUA_DAT">Chưa đạt</option>
        </select>

        <select
          className="status-select"
          value={reportKhuKey}
          onChange={(e) => setReportKhuKey(e.target.value)}
          title="Chọn khu in báo cáo"
          aria-label="Chọn khu để in báo cáo"
        >
          {reportKhuOptions.map((item) => (
            <option key={item.key} value={item.key}>
              {item.label}
            </option>
          ))}
        </select>

        <button className="control-btn" type="button" onClick={() => void fetchData()}>
          Làm mới
        </button>

        <button className="control-btn" type="button" onClick={printDailyReport}>
          In báo cáo ngày
        </button>

        <button className="control-btn" type="button" onClick={printMonthlyReport}>
          In báo cáo tháng
        </button>

        <button className="control-btn" type="button" onClick={fitAllVisible}>
          Toàn khu
        </button>

        <button className="control-btn" type="button" onClick={() => setIsSatellite((prev) => !prev)}>
          {isSatellite ? "Bản đồ" : "Vệ tinh"}
        </button>

        <button className="control-btn" type="button" onClick={() => setModeAction("DRAW")}>
          Vẽ vùng
        </button>

        <button className="control-btn" type="button" onClick={() => setModeAction("EDIT")}>
          Sửa vùng
        </button>

        {mode === "DRAW" && (
          <button className="control-btn" type="button" onClick={undoDraw}>
            Hoàn tác
          </button>
        )}

        {mode === "DRAW" && (
          <button className="control-btn btn-primary" type="button" onClick={finishDraw}>
            Xong
          </button>
        )}

        {mode === "EDIT" && editCoords.length > 0 && (
          <button className="control-btn btn-warning" type="button" onClick={() => void finishEdit()}>
            Lưu sửa
          </button>
        )}

        <div className={`status-label ${mode === "DRAW" ? "status-active" : ""} ${mode === "EDIT" ? "status-edit" : ""}`}>
          {statusText}
        </div>

        <div className="status-label">Thu phóng: {zoom.toFixed(2)}</div>

        <div className="kpi-chip">Tổng: {dailyReport.tong}</div>
        <div className="kpi-chip">Đạt: {dailyReport.dat}</div>
        <div className="kpi-chip">Chưa đạt: {dailyReport.chuaDat}</div>
        <div className="kpi-chip">Chưa KT: {dailyReport.chuaKiemTra}</div>
        <div className="kpi-chip">Hoàn thành: {dailyReport.tyLeHoanThanh}%</div>
      </div>

      <div className="legend-box">
        <div className="legend-title">Màu theo KHU</div>
        <div className="legend-list">
          {legendItems.map((item) => {
            const hidden = hiddenKhuKeys.includes(item.key);
            return (
              <button
                key={item.key}
                className={`legend-item ${hidden ? "legend-item-hidden" : ""}`}
                type="button"
                aria-pressed={!hidden}
                onClick={() => {
                  setHiddenKhuKeys((prev) =>
                    prev.includes(item.key) ? prev.filter((k) => k !== item.key) : [...prev, item.key],
                  );
                }}
              >
                <span className="legend-dot" style={{ background: item.color }} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <aside id="infoPanel" className={panelOpen ? "active" : ""}>
        <div
          id="panelHeader"
          onTouchStart={(e) => {
            setSwipeStartY(e.touches[0].clientY);
          }}
          onTouchMove={(e) => {
            if (swipeStartY === null) {
              return;
            }
            if (e.touches[0].clientY - swipeStartY > 50) {
              setPanelOpen(false);
            }
          }}
          onTouchEnd={() => setSwipeStartY(null)}
        >
          <div className="drag-indicator" />
          <h3 id="panelTitle" className="panel-title">
            {panelTitle}
          </h3>
          <button className="panel-close" type="button" aria-label="Đóng panel" onClick={() => setPanelOpen(false)}>
            x
          </button>
        </div>

        <div id="panelContent">
          {panelMode === "DETAIL" && selectedItem && (
            <>
              <div className="info-row" style={{ borderBottom: "1px solid #ddd", paddingBottom: "10px", marginBottom: "10px" }}>
                <span className="info-label">Nhân viên:</span>
                <span className="info-value" style={{ fontSize: "14px", fontWeight: "600" }}>{selectedItem.ho_ten}</span>
              </div>

              <div className="info-row">
                <span className="info-label">Tổ:</span>
                <span className="info-value">{selectedItem.to_doi}</span>
              </div>

              <div className="info-row">
                <span className="info-label">Mã số nhân viên:</span>
                <span className="info-value">{selectedItem.nhan_vien_id}</span>
              </div>

              <div className="info-row">
                <span className="info-label">Trạng thái:</span>
                <span className="info-value" style={{ color: getStatusColor(selectedItemStatus), fontWeight: "600" }}>
                  {getStatusLabel(selectedItemStatus)} ({selectedDate})
                </span>
              </div>

              <div className="status-actions">
                <button className="status-btn status-gray" type="button" onClick={() => setSelectedStatus("CHUA_KIEM_TRA")}>
                  Chưa kiểm tra
                </button>
                <button className="status-btn status-green" type="button" onClick={() => setSelectedStatus("DAT")}>
                  Đạt
                </button>
                <button className="status-btn status-red" type="button" onClick={() => setSelectedStatus("CHUA_DAT")}>
                  Chưa đạt
                </button>
              </div>

              <div className="info-row" style={{ marginTop: "10px", paddingTop: "10px", borderTop: "1px solid #ddd" }}>
                <span className="info-label">Diện tích:</span>
                <span className="info-value">{(selectedItem.dien_tich || 0).toFixed(2)} m2</span>
              </div>

              <div className="info-row">
                <span className="info-label">Số mộ:</span>
                <span className="info-value">{selectedItem.so_mo}</span>
              </div>

              <div className="upload-box">
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 10 }}>
                  <span className="info-label">Biên bản:</span>
                  {selectedItem.bien_ban_url ? (
                    <a href={selectedItem.bien_ban_url} target="_blank" rel="noreferrer" style={{ color: "#007AFF", fontWeight: 600, textDecoration: "none" }}>
                      Mở file
                    </a>
                  ) : (
                    <span style={{ color: "#FF3B30" }}>Chưa có</span>
                  )}
                </div>

                <input
                  type="file"
                  accept="image/*,application/pdf"
                  style={{ width: "100%", marginBottom: 10, fontSize: 12 }}
                  aria-label="Tải lên biên bản"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      void uploadFile(file);
                    }
                  }}
                />

                {uploading && (
                  <p style={{ margin: "0 0 10px", color: "#666", fontSize: 12 }}>
                    Đang tải lên...
                  </p>
                )}

                <button className="upload-btn" type="button" onClick={() => setModeAction("EDIT")}>
                  Chỉnh sửa ranh giới
                </button>
              </div>
            </>
          )}

          {panelMode === "CREATE" && (
            <>
              <p style={{ color: "#666", fontSize: 13, marginTop: 0 }}>
                Diện tích tạm tính: {areaPreview.toFixed(2)} m2
              </p>

              <div className="form-grid">
                <input
                  className="field"
                  placeholder="Mã số khoán"
                  value={drawForm.ma_so_khoan}
                  onChange={(e) => setDrawForm((prev) => ({ ...prev, ma_so_khoan: e.target.value }))}
                  aria-label="Mã số khoán"
                />
                <input
                  className="field"
                  placeholder="Mã nhân viên"
                  value={drawForm.nhan_vien_id}
                  onChange={(e) => setDrawForm((prev) => ({ ...prev, nhan_vien_id: e.target.value }))}
                  aria-label="Mã nhân viên"
                />
                <input
                  className="field"
                  placeholder="Họ tên"
                  value={drawForm.ho_ten}
                  onChange={(e) => setDrawForm((prev) => ({ ...prev, ho_ten: e.target.value }))}
                  aria-label="Họ tên"
                />
                <input
                  className="field"
                  placeholder="Tổ"
                  value={drawForm.to_doi}
                  onChange={(e) => setDrawForm((prev) => ({ ...prev, to_doi: e.target.value }))}
                  aria-label="Tổ"
                />
                <input
                  className="field"
                  type="number"
                  placeholder="Số mộ"
                  value={drawForm.so_mo}
                  aria-label="Số mộ"
                  onChange={(e) => {
                    const num = Number(e.target.value);
                    setDrawForm((prev) => ({ ...prev, so_mo: Number.isNaN(num) ? 0 : num }));
                  }}
                />
              </div>

              <p className="coords-preview">{ringToText(drawCoords)}</p>

              <button className="upload-btn" type="button" disabled={saving} onClick={() => void createFromDraw()}>
                {saving ? "Đang lưu..." : "Lưu khu vực"}
              </button>
            </>
          )}

          {panelMode === "DETAIL" && !selectedItem && <p>Chưa chọn khu vực.</p>}
        </div>
      </aside>

      <style jsx>{`
        .page-root {
          position: relative;
          height: 100vh;
          width: 100%;
          overflow: hidden;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        }

        #map {
          height: 100vh;
          width: 100%;
        }

        .toolbar {
          position: absolute;
          top: 15px;
          left: 15px;
          z-index: 1000;
          display: flex;
          gap: 8px;
          flex-wrap: wrap;
          max-width: 90%;
          align-items: center;
        }

        .search-wrap {
          position: relative;
          min-width: 280px;
          max-width: 360px;
          flex: 1;
        }

        .search-input {
          width: 100%;
          padding: 10px 12px;
          border-radius: 8px;
          border: 1px solid #cbd5e1;
          box-shadow: 0 2px 8px rgba(0, 0, 0, 0.12);
          font-size: 13px;
          outline: none;
          background: #fff;
        }

        .date-input,
        .status-select {
          background: #fff;
          border: 1px solid #cbd5e1;
          border-radius: 8px;
          font-size: 13px;
          padding: 9px 10px;
          box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
        }

        .search-input:focus-visible,
        .date-input:focus-visible,
        .status-select:focus-visible,
        .control-btn:focus-visible,
        .search-item:focus-visible,
        .legend-item:focus-visible,
        .panel-close:focus-visible,
        .status-btn:focus-visible,
        .upload-btn:focus-visible,
        .field:focus-visible,
        a:focus-visible {
          outline: 3px solid #2563eb;
          outline-offset: 2px;
        }

        .search-results {
          position: absolute;
          top: calc(100% + 6px);
          left: 0;
          right: 0;
          background: white;
          border: 1px solid #eee;
          border-radius: 10px;
          box-shadow: 0 8px 22px rgba(0, 0, 0, 0.18);
          max-height: 240px;
          overflow: auto;
          z-index: 1200;
        }

        .search-item {
          width: 100%;
          text-align: left;
          border: none;
          background: #fff;
          padding: 10px 12px;
          font-size: 13px;
          cursor: pointer;
        }

        .search-item:hover {
          background: #f3f7ff;
        }

        .control-btn {
          background: white;
          padding: 10px 14px;
          border-radius: 8px;
          box-shadow: 0 2px 8px rgba(0, 0, 0, 0.15);
          cursor: pointer;
          font-size: 13px;
          font-weight: 600;
          transition: all 0.2s;
          border: 1px solid #eee;
          display: flex;
          align-items: center;
          gap: 6px;
          user-select: none;
        }

        .control-btn:hover {
          background: #f8f8f8;
          transform: translateY(-1px);
          box-shadow: 0 4px 12px rgba(0, 0, 0, 0.2);
        }

        .btn-primary {
          background: #007aff;
          color: white;
          border: none;
        }

        .btn-warning {
          background: #ff9500;
          color: white;
          border: none;
        }

        .status-label {
          background: rgba(255, 255, 255, 0.95);
          padding: 8px 12px;
          border-radius: 8px;
          font-size: 13px;
          font-weight: 600;
          color: #334155;
          box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
        }

        .kpi-chip {
          background: rgba(255, 255, 255, 0.95);
          border: 1px solid #ececec;
          border-radius: 8px;
          padding: 8px 10px;
          font-size: 12px;
          color: #333;
          box-shadow: 0 2px 8px rgba(0, 0, 0, 0.08);
          font-weight: 600;
        }

        .status-active {
          color: #007aff;
          border: 1px solid #007aff;
          background: #eef7ff;
        }

        .status-edit {
          color: #ff9500;
          border: 1px solid #ff9500;
          background: #fff5e6;
        }

        #toast-container {
          position: absolute;
          bottom: 30px;
          left: 50%;
          transform: translateX(-50%);
          z-index: 9999;
          display: flex;
          flex-direction: column;
          gap: 10px;
          pointer-events: none;
        }

        .toast {
          background: rgba(0, 0, 0, 0.8);
          color: white;
          padding: 10px 20px;
          border-radius: 20px;
          font-size: 13px;
          font-weight: 500;
          box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
          animation: fadein 0.3s, fadeout 0.3s 2.7s forwards;
        }

        @keyframes fadein {
          from {
            opacity: 0;
          }
          to {
            opacity: 1;
          }
        }

        @keyframes fadeout {
          from {
            opacity: 1;
          }
          to {
            opacity: 0;
          }
        }

        #loadingOverlay {
          position: absolute;
          top: 0;
          left: 0;
          right: 0;
          bottom: 0;
          background: rgba(255, 255, 255, 0.7);
          z-index: 2000;
          display: flex;
          justify-content: center;
          align-items: center;
          font-weight: bold;
          font-size: 18px;
          color: #007aff;
          backdrop-filter: blur(2px);
          transition: opacity 0.3s;
          pointer-events: none;
        }

        #infoPanel {
          position: absolute;
          background: white;
          z-index: 1005;
          display: flex;
          flex-direction: column;
          transition: transform 0.3s cubic-bezier(0.2, 0.8, 0.2, 1);
          box-shadow: 0 4px 20px rgba(0, 0, 0, 0.15);
        }

        .legend-box {
          position: absolute;
          right: 15px;
          top: 15px;
          z-index: 1000;
          width: 210px;
          background: rgba(255, 255, 255, 0.96);
          border: 1px solid #eee;
          border-radius: 10px;
          box-shadow: 0 6px 18px rgba(0, 0, 0, 0.16);
          padding: 10px;
        }

        .legend-title {
          font-size: 12px;
          font-weight: 700;
          color: #333;
          margin-bottom: 8px;
          text-transform: uppercase;
          letter-spacing: 0.02em;
        }

        .legend-list {
          display: grid;
          gap: 6px;
          max-height: 240px;
          overflow: auto;
        }

        .legend-item {
          border: 1px solid #e8e8e8;
          background: #fff;
          border-radius: 8px;
          padding: 6px 8px;
          display: flex;
          align-items: center;
          gap: 8px;
          cursor: pointer;
          font-size: 12px;
          color: #1e293b;
          text-align: left;
        }

        .legend-item-hidden {
          opacity: 0.45;
          text-decoration: line-through;
        }

        .legend-dot {
          width: 12px;
          height: 12px;
          border-radius: 999px;
          display: inline-block;
          flex: 0 0 auto;
        }

        #panelHeader {
          padding: 16px 20px 10px;
          display: flex;
          justify-content: space-between;
          align-items: center;
          border-bottom: 1px solid #f0f0f0;
          position: relative;
        }

        .drag-indicator {
          display: none;
          width: 40px;
          height: 5px;
          background: #ddd;
          border-radius: 3px;
          position: absolute;
          top: 8px;
          left: 50%;
          transform: translateX(-50%);
        }

        .panel-title {
          color: #007aff;
          font-size: 18px;
          font-weight: 700;
          margin: 0;
        }

        .panel-close {
          background: #f5f5f5;
          border: none;
          width: 30px;
          height: 30px;
          border-radius: 50%;
          font-size: 16px;
          cursor: pointer;
          color: #555;
          display: flex;
          align-items: center;
          justify-content: center;
        }

        #panelContent {
          padding: 20px;
          overflow-y: auto;
          flex: 1;
          font-size: 14px;
        }

        .info-row {
          display: flex;
          justify-content: space-between;
          margin-bottom: 12px;
          border-bottom: 1px dashed #f0f0f0;
          padding-bottom: 8px;
        }

        .info-label {
          color: #475569;
          font-weight: 500;
        }

        .info-value {
          color: #222;
          font-weight: 600;
          text-align: right;
          max-width: 60%;
          word-wrap: break-word;
        }

        .upload-box {
          margin-top: 20px;
          padding: 15px;
          background: #f9f9f9;
          border-radius: 8px;
          border: 1px solid #eee;
        }

        .status-actions {
          display: grid;
          grid-template-columns: repeat(3, minmax(0, 1fr));
          gap: 6px;
          margin-top: 10px;
        }

        .status-btn {
          border: none;
          border-radius: 6px;
          color: #fff;
          font-size: 12px;
          font-weight: 600;
          padding: 8px 6px;
          cursor: pointer;
        }

        .status-green {
          background: #34c759;
        }

        .status-red {
          background: #ff3b30;
        }

        .status-gray {
          background: #8e8e93;
        }

        .upload-btn {
          width: 100%;
          background: #007aff;
          color: white;
          border: none;
          padding: 12px;
          border-radius: 8px;
          font-weight: bold;
          cursor: pointer;
          font-size: 14px;
        }

        .upload-btn:disabled {
          opacity: 0.6;
          cursor: not-allowed;
        }

        .form-grid {
          display: grid;
          grid-template-columns: 1fr;
          gap: 8px;
        }

        .field {
          width: 100%;
          border: 1px solid #ddd;
          border-radius: 8px;
          padding: 10px;
          font-size: 13px;
        }

        .coords-preview {
          margin-top: 10px;
          margin-bottom: 12px;
          color: #475569;
          font-size: 12px;
          max-height: 90px;
          overflow: auto;
          border: 1px dashed #ccc;
          border-radius: 6px;
          padding: 8px;
          font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        }

        @media (prefers-reduced-motion: reduce) {
          *,
          *::before,
          *::after {
            animation-duration: 0.01ms !important;
            animation-iteration-count: 1 !important;
            transition-duration: 0.01ms !important;
            scroll-behavior: auto !important;
          }

          .control-btn:hover {
            transform: none;
          }
        }

        @media (min-width: 768px) {
          #infoPanel {
            top: 0;
            left: 0;
            width: 360px;
            height: 100vh;
            transform: translateX(-100%);
          }

          #infoPanel.active {
            transform: translateX(0);
          }
        }

        @media (max-width: 767px) {
          .search-wrap {
            min-width: 100%;
            max-width: 100%;
          }

          .date-input,
          .status-select {
            width: 100%;
          }

          .legend-box {
            right: 10px;
            top: auto;
            bottom: 12px;
            width: 180px;
          }

          #infoPanel {
            top: auto;
            bottom: 0;
            left: 0;
            width: 100%;
            max-height: 85vh;
            border-radius: 20px 20px 0 0;
            transform: translateY(100%);
          }

          #infoPanel.active {
            transform: translateY(0);
          }

          .drag-indicator {
            display: block;
          }

          #panelHeader {
            padding-top: 24px;
            cursor: grab;
          }
        }
      `}</style>
    </div>
  );
}
