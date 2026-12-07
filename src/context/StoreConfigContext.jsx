import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { StoreApi } from "../services/api";

/* Fallbacks keep the storefront usable before /api/store/config responds and
   when the API is briefly offline. Real seller identity (GSTIN, FSSAI,
   address) intentionally defaults to empty so nothing fabricated is shown. */
export const STORE_DEFAULTS = {
  name: "Vannu",
  legalName: "",
  address: "",
  gstin: "",
  fssai: "",
  email: "",
  phone: "",
  state: "",
  gstRate: 5,
  hsnCode: "",
  storeUrl: "",
  supportEmail: "",
  instagramUrl: "",
  facebookUrl: "",
  youtubeUrl: "",
  shipping: 49,
  freeShippingOver: 500,
};

const StoreConfigContext = createContext({
  config: STORE_DEFAULTS,
  loading: true,
  refresh: async () => null,
});

export function StoreConfigProvider({ children }) {
  const [config, setConfig] = useState(STORE_DEFAULTS);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const data = await StoreApi.config();
      if (data) setConfig((current) => ({ ...current, ...data }));
      return data;
    } catch {
      /* defaults are safe; checkout/API still validate server-side */
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const value = useMemo(() => ({ config, loading, refresh }), [config, loading, refresh]);
  return <StoreConfigContext.Provider value={value}>{children}</StoreConfigContext.Provider>;
}

export const useStoreConfig = () => useContext(StoreConfigContext);
