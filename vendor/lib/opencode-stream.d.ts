/**
 * V2 响应边界：在共享 SSE 消费器建块之前还原工具名、归一缺失的 index。
 * 不能在 block-end 才还原：早期 delta 的别名或保留工具已经可能被宿主执行。
 * 名字跨帧拼接，参数仍逐帧交给消费器。
 *
 * ⚠️ 未知/保留/残缺名字一律**剔除该次调用**（去掉 name 后照原样下发），
 * **不得**整轮报错。三条理由（2026-10-15 真机实测）：
 * 1. 只广告内置工具集（＝调用方没传工具，`toolsDisabled`）时，模型**会**去调它
 *    —— 同一句「读取 /tmp/a.txt」，`big-pickle` 多次产出 `read{path}` 调用
 *    （3 次独立观测；**非必然**：另有一次它直接作答）。若此处抛错，整轮对话
 *    直接死掉，已流出的正文也一并作废。
 * 2. 共享消费器对**无名** tool-call 已有既定语义：**不发任何 chunk**（不执行、也不会把
 *    `unknown tool ""` 写进会话；注意它在内部**仍登记**一条不会 `announced` 的调用，
 *    见下一段），又在没有别的可用调用时报 `max-tokens`（`droppedUnnamedCalls`，
 *    见 `openai-compat.ts`）—— 这正是「模型想调工具但被剔除」的既有信号，
 *    不必另造一种失败（Issue IKLRIK 的同一口径）。
 * 3. 上游把名字切成分片是常态（实测 big-pickle / mimo 的续帧是
 *    `{"name":null}`），把「名字还没拼完」当错误会让正常流偶然致命。
 *
 * ⚠️ 正因为消费器**仍登记**坏调用，剔除时**必须连参数一起丢掉**：它的 `argsTruncated`
 * 遍历全部调用块（含未 `announced` 者），坏调用的半截参数会把同批**合法**调用也拖成
 * `max-tokens`（宿主丢弃并重试 ⇒ 合法调用白丢一轮）。残留一格：名字晚于参数到达
 * （真机名字都在首帧，未观察到）时，早到的参数字节已进消费器，无法回收。
 *
 * 真正 fail-closed 的只剩**线上歧义**（同名 id 或同下标指向两条不同调用、
 * 名字已确定后又改口）：那时无法判断参数属于谁，执行谁都是错的。
 *
 * ⚠️ 如实登记的边界（2026-10-15 独立审计 + 对抗性审计确证机制）：
 * - 前缀歧义只能靠「参数到了没有」判断名字是否已完整（见 `restore` 的 `longer`）。
 *   故**纯分片**若恰好先给出一个短别名、参数又已到、随后才补长名，也会落进
 *   「改口」这条 fail-closed ⇒ **整轮失败**。线上未观察到该切法（真机名字整帧
 *   到达 + `name:null` 续帧），但机制可达、代码分不清「模型改口」与「我们猜早了」。
 * - 反之，若歧义直到收尾都没消解（如同时启用 `read` 与 `read_image`，上游只给
 *   `dsh_read` 且**一个参数字节都没有**），这条**本可执行**的无参调用会被剔除。
 * - 同一次请求同时广告客户端 `read`（别名 `dsh_read`）与内置 `read` 时，同名调用
 *   结局相反：调 `dsh_read` 执行、调裸 `read` 被剔除（内置名永不还原，见 `restore`）。
 *   刻意保留：把裸 `read` 当客户端调用执行＝把**门禁调用**猜成客户端意图，而门禁
 *   schema 是 `{path}`、客户端 `read` 要 `{file_path}`，猜错就是执行一个模型没打算
 *   调的工具；剔除的代价只是这一次调用没发生（有 warn 留痕）。
 */
import { type OpencodeRequestShape } from './opencode-messages.js';
type RecordValue = Record<string, unknown>;
export declare function createOpencodeFrameNormalizer(request: Pick<OpencodeRequestShape, 'toolAliases' | 'toolsDisabled'>, warn?: (message: string) => void): {
    transformFrame: (frame: RecordValue) => void;
    assertComplete: () => void;
};
/**
 * OpenCode 专用 SSE 前置流，不改共享消费器，也不缓冲整条响应。
 * 只在完整 SSE 事件边界改写 JSON；正文/思考/usage 字段仍由共享消费器原样处理。
 * pipeThrough 保留背压与取消传播，调用方停止消费时上游连接也会被取消。
 */
export declare function normalizeOpencodeResponse(response: Response, request: Pick<OpencodeRequestShape, 'toolAliases' | 'toolsDisabled'>, warn?: (message: string) => void): Response;
export {};
//# sourceMappingURL=opencode-stream.d.ts.map