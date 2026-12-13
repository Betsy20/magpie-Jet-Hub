/**
 * Today（`today` / `todayintl`）认证服务：凭据保管与池内元数据对账。
 *
 * Better Auth 的会话 Cookie 没有 OAuth `refresh_token` / 上游 refresh 端点，
 * 因此 `refreshable` 恒为 `false`；`refresh()` 与 `refreshAccountCredential()` 仅校验
 * 凭据存在性并完成 `AccountPool` 元数据对账（短寿命 API JWT 在请求期内存按需换取）。
 *
 * @module src/today-auth.ts
 */
import { Service } from '@deepseek-ai/cordis';
import { credentialRef } from '@deepseek-ai/dsh-credentials';
import { syncAccountExpiry } from './expiry-sync.js';
import { TODAY } from './today-product.js';
import { parseTodayCredential, } from './today.js';
const TODAY_EXPIRY_ACCESSORS = {
    expiresAtOf: () => undefined,
    identityOf: (credential) => credential.user_id ?? credential.email ?? '',
};
/** Today 认证服务。 */
export class TodayAuth extends Service {
    product;
    credentialRefName;
    constructor(ctx, options = {}) {
        const product = options.product ?? TODAY;
        super(ctx, options.serviceName ?? `${product.id}Auth`);
        this.product = product;
        this.credentialRefName = product.defaultCredentialRef;
    }
    async logout() { }
    stop() { }
    async status(pool) {
        if (pool === undefined) {
            const credential = await this.readCredential(this.credentialRefName);
            return credential === undefined
                ? { configured: false, refreshable: false }
                : { configured: true, source: 'cookie', refreshable: false };
        }
        for (const entry of pool.listAccountsByProvider(this.product.id)) {
            const credential = await this.readCredential(entry.credentialRef);
            if (credential === undefined)
                continue;
            return { configured: true, source: 'cookie', refreshable: false };
        }
        return { configured: false, refreshable: false };
    }
    async refresh() {
        const credential = await this.readCredential(this.credentialRefName);
        if (credential === undefined) {
            throw new Error(`${this.product.displayName}：凭据 ${this.credentialRefName} 不可用。`
                + `请在 Jet Hub 的「${this.product.displayName}」面板重新导入浏览器 Cookie。`);
        }
    }
    async refreshAccountCredential(refName, pool, accountId) {
        const credential = await this.readCredential(refName);
        if (credential === undefined) {
            this.ctx.logger?.warn?.(`[${this.product.id}] 账号 ${accountId ?? '(未知)'} 的凭据 ${refName} 不可用，跳过对账`);
            return;
        }
        await syncAccountExpiry({
            pool,
            provider: this.product.id,
            credential,
            accessors: TODAY_EXPIRY_ACCESSORS,
            ...accountId === undefined ? {} : { accountId },
            tag: `[${this.product.id}]`,
        });
    }
    async refreshAll(pool) {
        if (pool === undefined)
            return;
        for (const entry of pool.listAccountsByProvider(this.product.id)) {
            const credential = await this.readCredential(entry.credentialRef);
            if (credential === undefined) {
                this.ctx.logger?.warn?.(`[${this.product.id}] 账号 ${entry.id} 的凭据 ${entry.credentialRef} 不可用，跳过对账`);
                continue;
            }
            await syncAccountExpiry({
                pool,
                provider: this.product.id,
                credential,
                accessors: TODAY_EXPIRY_ACCESSORS,
                accountId: entry.id,
                current: {
                    ...entry.expiresAt === undefined ? {} : { expiresAt: entry.expiresAt },
                    refreshable: entry.refreshable,
                },
                tag: `[${this.product.id}]`,
                warn: (message) => this.ctx.logger?.warn?.(message),
            });
        }
    }
    async checkExpired(pool) {
        const status = await this.status(pool);
        return !status.configured;
    }
    async readCredential(refName) {
        const resolved = await this.ctx.credentials
            .resolve(credentialRef(refName))
            .catch(() => undefined);
        if (resolved === undefined)
            return undefined;
        return parseTodayCredential(resolved.value, this.product.realm);
    }
}
//# sourceMappingURL=today-auth.js.map