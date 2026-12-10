import { makeAutoObservable } from 'mobx';
import { DEFAULT_RISK_GUARD, TRiskGuardSettings } from '@/utils/risk-guard';

const STORAGE_KEY = 'deltaprime.risk_guard';

const load = (): TRiskGuardSettings => {
    try {
        const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
        return saved ? { ...DEFAULT_RISK_GUARD, ...saved } : { ...DEFAULT_RISK_GUARD };
    } catch {
        return { ...DEFAULT_RISK_GUARD };
    }
};

// Shared by the toolbar panel (settings) and the watcher (enforcement); saved on this device.
class RiskGuardState {
    settings: TRiskGuardSettings = load();
    last_stop: string | null = null;

    constructor() {
        makeAutoObservable(this);
    }

    update(patch: Partial<TRiskGuardSettings>) {
        this.settings = { ...this.settings, ...patch };
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(this.settings));
        } catch {
            // storage full or blocked: keep the settings for this visit only
        }
    }

    setLastStop(message: string | null) {
        this.last_stop = message;
    }
}

export const risk_guard = new RiskGuardState();
