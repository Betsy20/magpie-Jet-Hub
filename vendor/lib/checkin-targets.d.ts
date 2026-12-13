import type { AccountPool } from './account-pool.js';
export type CheckinTargetPool = Pick<AccountPool, 'providerClosedFor' | 'listAccounts'>;
/**
 * 计算「全部签到」的目标渠道。
 *
 * 默认（onlyOpenProviders=false）保持旧行为：仅去重，不看供应商开关或账号启用态。
 * opt-in 打开后才收窄为「供应商未关闭 + 至少一个启用账号」；它是**渠道级门槛**，
 * 不改变 claimAll 内部「停用账号仍可签到攒积分」的逐账号语义。
 */
export declare function selectCheckinProviders(pool: CheckinTargetPool, candidates: readonly string[], onlyOpenProviders: boolean, warn?: (message: string) => void): Promise<string[]>;
//# sourceMappingURL=checkin-targets.d.ts.map