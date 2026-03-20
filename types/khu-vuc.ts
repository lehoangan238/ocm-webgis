export type RingCoordinate = [number, number];

export type PolygonGeometry = {
  type: "Polygon";
  coordinates: RingCoordinate[][];
};

export type KhuVucKhoan = {
  id: number;
  ma_so_khoan: string;
  ma_so_khu_vuc_duong?: string;
  nhan_vien_id: string;
  ho_ten: string;
  to_doi: string;
  vi_tri?: string;
  khuon_vien?: string;
  geom_geojson: PolygonGeometry;
  dien_tich: number;
  dien_tich_duong_m2?: number;
  chieu_dai_duong_m?: number;
  khoi_luong_cong_viec?: string;
  so_mo: number;
  bien_ban_url: string | null;
  trang_thai?: string;
  ngay_kiem_tra?: string;
};

export type KhuVucKhoanPayload = {
  id?: number;
  ma_so_khoan: string;
  nhan_vien_id: string;
  ho_ten: string;
  to_doi: string;
  so_mo: number;
  coordinates: RingCoordinate[];
};
