"use client";

import { createContext, useContext, useMemo, useState, useSyncExternalStore } from "react";
import { reviewFlags } from "@/lib/flags";
import { adjustStock, createProduct, deleteProduct, editProduct, emptyLedger, normalizeProfile, recordSale, voidSale } from "@/lib/ledger-ops";
import { fingerprint, summarize } from "@/lib/metrics";
import { buildDemoLedger } from "@/lib/sample-data";
import { loadState, saveState } from "@/lib/storage";
import type { AdjustmentInput, BusinessProfile, Ledger, PersistedState, ProductEdit, ProductInput, SaleInput, StoredInsight } from "@/lib/types";

interface LedgerContextValue {
  ready: boolean;
  persistError: string | null;
  ledger: Ledger;
  summary: ReturnType<typeof summarize>;
  flags: ReturnType<typeof reviewFlags>;
  dataFingerprint: string;
  saveProfile: (profile: BusinessProfile) => string | null;
  saveNewProduct: (input: ProductInput) => string | null;
  saveProductEdit: (id: string, input: ProductEdit) => string | null;
  removeProduct: (id: string) => string | null;
  adjust: (input: AdjustmentInput) => string | null;
  sell: (input: SaleInput) => string | null;
  voidRecordedSale: (id: string) => string | null;
  loadDemo: () => void;
  useOwnRecords: () => void;
  clearOwnRecords: () => void;
  rememberInsight: (insight: StoredInsight) => void;
}

const LedgerContext = createContext<LedgerContextValue | null>(null);

// The ledger is persisted in local storage, an external system, so it lives
// in a small external store and is read with useSyncExternalStore. The server
// snapshot is null, which keeps the loading state for the server render and
// hydration; the first client snapshot loads the persisted state.
interface LedgerStore {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => PersistedState | null;
  getServerSnapshot: () => PersistedState | null;
  commit: (next: PersistedState) => string | null;
}

function createLedgerStore(): LedgerStore {
  let snapshot: PersistedState | null = null;
  let loaded = false;
  const listeners = new Set<() => void>();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot() {
      if (!loaded) {
        loaded = true;
        snapshot = loadState();
      }
      return snapshot;
    },
    getServerSnapshot() {
      return null;
    },
    commit(next) {
      loaded = true;
      snapshot = next;
      const error = saveState(next);
      for (const listener of listeners) listener();
      return error;
    },
  };
}

export function LedgerProvider({ children }: { children: React.ReactNode }) {
  const [store] = useState(createLedgerStore);
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getServerSnapshot);
  const [persistError, setPersistError] = useState<string | null>(null);

  const value = useMemo<LedgerContextValue | null>(() => {
    if (!state) return null;
    const ledger = state.active === "demo" ? state.demo : state.live;
    const summary = summarize(ledger);
    const flags = reviewFlags(ledger, summary);

    const commit = (next: PersistedState) => {
      setPersistError(store.commit(next));
    };

    const mutate = (apply: (current: Ledger) => { ledger: Ledger } | { error: string }): string | null => {
      const current = state;
      const active = current.active === "demo" ? current.demo : current.live;
      const result = apply(active);
      if ("error" in result) return result.error;
      const nextLedger = { ...result.ledger, mode: current.active };
      commit(current.active === "demo" ? { ...current, demo: nextLedger } : { ...current, live: nextLedger });
      return null;
    };

    return {
      ready: true,
      persistError,
      ledger,
      summary,
      flags,
      dataFingerprint: fingerprint(ledger, summary),
      saveProfile: (profile) => {
        const normalized = normalizeProfile(profile);
        if ("error" in normalized) return normalized.error;
        return mutate((current) => ({ ledger: { ...current, profile: normalized.profile } }));
      },
      saveNewProduct: (input) => mutate((current) => createProduct(current, input)),
      saveProductEdit: (id, input) => mutate((current) => editProduct(current, id, input)),
      removeProduct: (id) => mutate((current) => deleteProduct(current, id)),
      adjust: (input) => mutate((current) => adjustStock(current, input)),
      sell: (input) => mutate((current) => recordSale(current, input)),
      voidRecordedSale: (id) => mutate((current) => voidSale(current, id)),
      loadDemo: () => {
        commit({ ...state, active: "demo", demo: buildDemoLedger() });
      },
      useOwnRecords: () => {
        commit({ ...state, active: "live" });
      },
      clearOwnRecords: () => {
        commit({ ...state, active: "live", live: emptyLedger("live") });
      },
      rememberInsight: (insight) => {
        mutate((current) => ({ ledger: { ...current, insight } }));
      },
    };
  }, [persistError, state, store]);

  if (!value) {
    return <div className="grid min-h-full place-items-center text-sm text-[#93a4bd]">Loading your ledger…</div>;
  }

  return <LedgerContext.Provider value={value}>{children}</LedgerContext.Provider>;
}

export function useLedger(): LedgerContextValue {
  const value = useContext(LedgerContext);
  if (!value) throw new Error("useLedger must be used inside LedgerProvider");
  return value;
}
