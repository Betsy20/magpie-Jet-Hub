import type { AccountPool } from './account-pool.js';
import { type NetworkPanelSettings } from './network-config.js';
import { type NetworkProbeDeps } from './network-probe-rpc.js';
type SettingsPool = Pick<AccountPool, 'getNetworkPanelSnapshot' | 'updateNetworkPanelSettings'>;
/** 先保留低层基线，再令新请求读取面板合并的版本。 */
export declare function activateNetworkPanelSettings(panel: NetworkPanelSettings | undefined, options?: {
    clearAccountOverrides?: boolean;
}): void;
export declare function handleNetworkSettingsRpc(pool: SettingsPool, method: string, payload: unknown, deps?: NetworkProbeDeps): Promise<unknown>;
export {};
//# sourceMappingURL=network-settings-rpc.d.ts.map