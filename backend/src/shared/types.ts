export type SupplierName = 'Supplier A' | 'Supplier B';

export type SimulationMode = 'normal' | 'delay' | 'timeout' | 'empty' | 'error' | 'flaky';

export interface SupplierSimulationConfig {
  mode?: SimulationMode;
  delayMs?: number;
}

export interface SearchSimulationOptions {
  supplierA?: SupplierSimulationConfig;
  supplierB?: SupplierSimulationConfig;
}

export interface HotelSearchRequest {
  city: string;
  checkIn: string;
  checkOut: string;
  /** Optional workflow timeout override per supplier (defaults to 5000ms) */
  supplierTimeoutMs?: number;
  /** Optional mock supplier behavior overrides for testing/demo */
  simulation?: SearchSimulationOptions;
}

export interface HotelItem {
  hotelId: string;
  name: string;
  price: number;
}

export interface HotelOffer extends HotelItem {
  supplier: SupplierName;
}

export type SupplierFetchOutcome =
  | { supplier: SupplierName; status: 'ok'; hotels: HotelItem[] }
  | { supplier: SupplierName; status: 'timeout'; error: string }
  | { supplier: SupplierName; status: 'error'; error: string };

export type HotelSearchResult =
  | {
      status: 'FOUND';
      bestRate: HotelOffer;
      warnings?: string[];
    }
  | {
      status: 'NO_RESULTS';
      message: 'No hotels found';
      bestRate: null;
      warnings?: string[];
    };
