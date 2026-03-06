export type MealType = 'lunch' | 'dinner';

export type ShopKind = 'shop' | 'company';

export type ShopRecord = {
  name: string;
  address: string;
  lat: number;
  lng: number;
  genre?: string;
  price?: string;
  note?: string;
  url?: string;
  type?: ShopKind;
};