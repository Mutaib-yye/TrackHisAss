/** Adapter lookup. Couriers without an entry here are tracked by the manual paste fallback only. */
import { ekartAdapter } from "./india/ekart.js";
import { delhiveryAdapter } from "./india/delhivery.js";
import { dhlAdapter } from "./intl/dhl.js";
import { idexpressAdapter } from "./indonesia/idexpress.js";
import type { CourierAdapter } from "./types.js";

export const ADAPTERS: CourierAdapter[] = [ekartAdapter, idexpressAdapter, delhiveryAdapter, dhlAdapter];

export function adaptersFor(courierId: string): CourierAdapter[] {
  return ADAPTERS.filter((a) => a.courierId === courierId);
}
