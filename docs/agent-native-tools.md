# Agent 原生只读工具（P0-2）

目标：让 OpenCode 直接发现项目专用的业务与代码查询能力，消除猜测 CLI 名称、目录与参数的接入成本。所有工具只访问本机平台，不调用模型、不修改知识或业务代码。接入后的 Agent 是否把查询结果发送给模型，由使用方的模型与数据外发授权决定。

## 界面与安装

1. 左上角选择项目，进入「配置中心 → Agent 原生工具 · OpenCode」。
2. 下载接入脚本，在该项目仓库运行 `node install-ontology-mcp.mjs`（Node.js 24）。安装目标可以作为脚本的第一个参数指定；脚本核验真实目录与平台项目一致。
3. 重启项目 OpenCode，或执行 `opencode reload` 后在 `/mcps` 检查 `ontology-local`。本机验收版本为 OpenCode 2.0.32。
4. `opencode mcp list` 应显示 connected。如果后台服务的位置上下文漂移，可用 `opencode api mcp.list --param 'location[directory]=/项目绝对路径'` 明确指定位置。本次实测初次列表曾为空，刷新并在正确位置重新查询后连接成功；不能仅凭配置文件存在就判断接入成功。

安装文件为 `.ontology-agent.json`、`.opencode/ontology-tools/{server.mjs,project-tools.mjs}`、项目级 `opencode.json` 和追加的 AGENTS 指令。同时安装项目 Skill 和兼容 CLI。只替换哈希匹配已知旧发行版本的工具，保留原有指令、其他模型、权限和 MCP 配置。遇到同名配置或工具文件冲突时先拒绝，再由用户核对，不覆盖。已有 JSONC 或 `.opencode/opencode.json(c)` 时拒绝自动合并，界面提供手工配置；先运行 `node install-ontology-mcp.mjs --prepare-only`，仅准备绑定、工具文件和指令，保留 OpenCode 配置原文；再复制界面配置合并到已有文件。需要平台绑定的实际仓库才能执行安装。

OpenCode V2 使用 `mcp.servers`。本工具设置 `codemode:false`，直接展示专用工具；命令和 `--config` 都使用绝对路径，不依赖 Agent 的工作目录。平台或项目搬家后需重新核对配置；工具更新不静默覆盖用户改动。

## 工具与按需使用

| 工具 | 参数与作用 |
|---|---|
| `context_resolve` | 直接传 requirement，默认生成 L1 任务包。首次可自动固定当前本体和唯一代码版本 |
| `context_expand` | 固定业务版本与 ids，展开 L2。指定代码版本且显式启用 includeSource 才返回单个符号的冻结源码预览 |
| `context_impact` | 固定业务和代码版本，传业务 ids，沿静态入边分析影响 |
| `project_describe` | 获取绑定项目、独立的本体和代码版本、已发布基线、可用能力 |
| `ontology_search` | 固定 snapshot 或 baseline，按业务词、实现名检索，返回理由与状态 |
| `ontology_context` | 根据真实定义 ID 读取规则、关系、问题与边界；默认一层，按需两层 |
| `ontology_evidence` | 断言证据路径、行号、哈希；显式开启源码读取；当前源码已变则拒绝返回其内容作为旧证据 |
| `code_search` | 固定 codeSnapshot/materialId，在完整索引中定位符号或文件 |
| `code_symbol` | 从搜索返回的 ID 读取声明与直接关系。附带 snapshot 或 baseline 可反向查业务映射 |
| `code_neighbors` | 默认一层、30节点、双向静态邻域，不附源码 |
| `code_impact` | 默认入向两层、60节点，候选影响；不代表完整动态派发或必改清单 |
| `code_evidence` | 冻结代码预览、行号、哈希及当前工作区匹配状态 |
| `development_context` | 固定业务与代码两个版本，读取映射及关联上下文；保留候选/确认状态，不附源码 |

只有已建模项目暴露业务工具，只有已有代码产物项目暴露代码工具，两者都有才暴露联合上下文；空项目仅暴露项目检查。新产物生成后重新连接刷新工具列表，不依赖服务端推送。

示例：提出“单笔清算失败不影响其余记录”需求后，Agent 先检查版本，搜索相关业务定义，读取影响本次需求的约束，再用实现名查符号、核对调用者和冻结证据；存在映射时才读取联合上下文。也可以直接使用 [上下文引擎](context-engine.md) 自动定位，再按需展开。工具在 OpenCode 中会带服务名前缀，具体名称以客户端发现结果为准。

## 版本、范围和失败处理

- 每次调用重新验证真实仓库与项目绑定；工具不接受项目 ID、平台 URL 或任意文件路径参数。
- 业务查询必须指定快照或已发布基线。两者同时提供时核对一致；合法历史本体可继续查询。发布基线仍使用后端发布范围，不升级 draft 为 approved。
- 代码查询必须指定资料与版本，并核对该项目最近20次构建可发现的版本；更早版本不会猜测或自动换最新。
- 严格参数类型、数量、层数和范围；不支持的参数直接拒绝。邻域截断、缺证据、当前源码变化均明确返回，不补造知识。
- 每个 HTTP 读取限15秒，取消可传播；无隐式无限重试。离线、超时或响应流中断返回 `PLATFORM_UNAVAILABLE` 与 `retryable:true`，提示恢复同一服务后重试；版本错误应先重新检查版本，不自动换版本。
- 每条工具结果带 traceId、耗时、绑定项目及成功/失败状态。stderr 仅写工具名、trace、耗时、错误码，不写参数、源码或凭据；stdout 仅传 JSON-RPC。
- 单次底层响应上限2MB、最终结果256KB；显式源码预览最多12000字符并标识截断。这是传输保护，不是语义 Token 优化。源码冻结文件的哈希不代表预览已覆盖完整内容。

MCP 工具是只读能力适配，不替代业务审批、测试执行或数据外发授权；原平台仍限定本机使用。

## 本次验收

2026-11-13：CardDemo `card-demo-11models`，本体 `snapshot_04b269a2edbe4e7b`、代码 `d37172a1c3a57c88`，在 `/private/tmp` 启动已安装 MCP，通过真实 stdio 协议发现并调用全部10个工具；均成功。OpenCode V2 指定项目后报告 `ontology-local connected`。916个 Java 文件哈希前后相同；外部模型调用0次。全量81项测试通过，配置中心的工具列表、配置复制、脚本下载与页面入口均通过浏览器检查，无页面运行错误。

本地证据保存在 `.runtime/acceptance/agent-tools/acceptance.json` 与 `tool-traces.jsonl`，不纳入源码共享包。接入配置备份仅本机保留。

## 任务知识包与实测

`ontology_context` 和 `development_context` 支持 `stage`（analysis、design、development、testing、review）、`format`（compact、detailed）和 `budgetTokens`（1,000～16,000）。默认开发阶段、精简格式、3,000 估算 Token。已选定义超限时减少 ID，不会静默丢弃。联合查询的省略信息位于 `ontology.manifest.omitted`。旧版 HTTP 客户端不指定格式和预算时仍保留原响应。

两工程的五组模型对照和 JSON 附件补测见[实测报告](benchmarks/p0-dual-graph-report.md)。

协议参考：[OpenCode MCP 配置](https://opencode.ai/docs/mcp-servers/)、[OpenCode 配置优先级](https://opencode.ai/docs/config/)、[MCP stdio 传输](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports)、[MCP tools](https://modelcontextprotocol.io/specification/2025-06-18/server/tools)。
