# 上下文引擎 P0

## 操作入口

在「AI 编程」输入需求并选择阶段。默认在当前本体快照上检索。存在唯一代码快照时自动关联，多个版本时须选择具体代码版本或明确选择仅本体。MCP 自动模式遇到多个版本返回版本冲突，需明确版本或选择仅本体。未建模时请先完成业务建模。

- L0 提供候选目录和匹配词。可勾选定义，点击「按勾选生成」。
- L1 提供业务定义、规则表达式和分支方向、映射、代码位置、关联与核验项。suggested 表示自动推荐，selected 表示手工范围，两者都不改变审批状态。
- L2 提供详细定义与实现证据。要读取冻结源码，勾选映射到同一个符号的定义，点击「读取单个源码预览」。检查工作区与冻结版本是否一致。静态影响按入边追踪，最多两层。
- 下载和复制始终使用当前 JSON 预览。勾选后先重新生成。手工知识包、传统导出和全项目 ZIP 保留在折叠区。ZIP 是完整草稿，包含代码派生信息，分享前需核对范围。
- 「检索评测与调用记录」可选取多个期望定义，在当前需求下重新检索 L1。排名计算不使用目标 ID。最近 100 次项目调用记录保存耗时、版本、状态、规模和评测指标，不记录原始需求、源码和响应正文。
- 「系统设置 → 上下文策略」设置全局默认阶段、预算（1,000 至 16,000）、候选展示上限（1 至 20）及是否自动关联代码。

## 内嵌实现

服务沿用 Node.js 和 SQLite。server/context/engine.mjs 编排版本、权限范围、检索、组装与指标。retriever.mjs 使用已有分词和业务词典，补充常见业务表达、映射符号及阶段权重，沿触发行为、关联规则和声明查找相同实现的条件分支。packet.mjs 复用已有定义、证据和符号投影。候选排序、同方法分支补全和预算裁剪可分别验证。未引入向量服务、外部记忆库或额外大模型请求。

业务快照及代码快照独立固定，项目资料之间不自动合并。局部基线只解析已发布范围内的定义和符号，禁用源码预览，查询时必须持续携带 baseline。候选映射、定义评审、关系评审独立。静态调用者仅用于寻找候选影响，不能保证动态派发覆盖。词典扩展可能命中不同业务，出现同分或范围过宽时请核对 L0。

## 接入协议

首次任务可直接调用 context_resolve。示例输入如下。

```json
{"requirement":"检查库存变更时的数量限制","stage":"development","level":"L1","budgetTokens":3000}
```

1. 项目从安装绑定获取。可传 snapshot 或 baseline，代码可传 materialId 与 codeSnapshot。只需要本体可传 useCode=false。
2. 从 manifest 读取固定版本，保留 entities 的 id。context_expand 传 ids 及原业务版本，涉及代码还需传原代码版本。includeSource 默认为 false。context_impact 传同一组版本和 ids，可指定 hops 为 1 或 2。
3. evidenceRefs、evidenceRef、factRefs 为包内从零开始的引用，分别指向 evidence 和 facts。检查 manifest.omitted、unmapped、graphTruncated 及 mappings 中的 currentMatchesIndex。no_match 不表示业务不存在。自动 L1 超预算时返回 budget_exceeded 和 L0 目录，显式选定项或详细证据超预算则拒绝并提示调整范围。
4. 旧工具仍可用。项目本地 MCP 服务器可追加 `--scope context`，仅暴露项目检查和当前可用的上下文工具。已有安装从配置中心重新下载并在对应项目运行，重连后以 tools/list 为准。安装器只自动更新已知版本的未改动文件。
5. 离线 ZIP 从 .ontology/context/index.json 读取 L0 目录，按 overview 定位 L1 索引，再按 detail 读取 L2 分片。离线层级用于导航全量分片。单任务 JSON 可独立交给 Agent，无须整包加载。

HTTP 路径以 `/api/projects/{projectId}/context/` 开头。POST resolve、expand、impact 和 evaluate，GET history。evaluate 额外接收 expectedIds。HTTP 返回 packet、trace、candidates 和 expansions，提交给智能体或下载时仅提取 packet。全局配置通过 GET 或 PUT `/api/context/settings` 读取及保存。模型侧预算只统计紧凑 packet，按 UTF-8 字节数除以 2.5 向上取整。MCP 封装、工具声明、历史对话及模型输出不计入此值。

## 2026-12-17 本机验收

以两份本地工程的隔离副本重新构建十一模型和 CodeGraph。验收数据仅在 script/benchmarks 和测试中使用，生产检索无需工程名、项目 ID、固定类名或方法。另用库存业务测试同名方法、跨文件隔离及预算边界。

| 工程 | Java 主源码文件 | 代码节点 | 代码关系 | L0 目标符号进入前五 | 五阶段目标规则及映射保留 |
|---|---:|---:|---:|---:|---:|
| CardDemo | 820 | 14,399 | 24,723 | 5/5 | 5/5 |
| Java-EPS-demo | 156 | 3,492 | 6,281 | 3/3 | 5/5 |

目录题覆盖支付清算、账户冻结、计息、授权决策、分期计划计算器、支付派发、支付审批和外汇汇率。五阶段以清算预检和派发预检为任务，每题核对两条分支、条件结果、方法映射及工作区源文件哈希。

| 自动 L1 的估算 Token | 分析 | 设计 | 开发 | 测试 | 评审 |
|---|---:|---:|---:|---:|---:|
| CardDemo | 2,741 | 2,927 | 2,742 | 2,802 | 2,740 |
| Java-EPS-demo | 1,657 | 2,736 | 1,658 | 2,264 | 1,656 |

两道原始需求及四个口语化改写各执行一次，每次核对两条预期规则。前五命中 11/12，前十命中 12/12，最终交付覆盖 12/12。EPS 的“什么情况下能把这笔款项送去检查？”有一条规则排名第 7，通过同方法规则补全进入任务包。这些是开发时使用的回归样例，包含词典适配，不能外推到陌生工程。

同一轮 10 个包，自动组装合计估算 23,923 Token，原始人工指定两条规则的 development_context 合计 26,445。两者包含的关联内容不同，CardDemo 自动包更大。没有运行模型计费对照，不能据此推断实际模型耗时、调用次数或节省比例。

自动化测试覆盖 stdio 握手和工具调用、项目隔离、局部发布范围、配置、口径与失败路径。浏览器检查覆盖中文与英文、窄屏、项目切换、L0/L1/L2、影响、评测、下载 JSON 与预览一致性。真实项目使用 MCP 工具处理器、HTTP 与离线包，未向模型外发数据。

### 复验

使用 Node.js 24、本地 CodeGraph 及已配置的 Python，在工程根目录执行。

```sh
npm test
node script/benchmarks/build-fixture.mjs /path/to/Java-EPS-demo /path/to/carddemo-java-1110
node script/benchmarks/verify-graphs.mjs .runtime/benchmarks/graphs-XXXXXX
```

最后一行目录替换为上一步的 Fixture 输出。验证结果写入其 verification 子目录。使用其他项目时可把独立样例 JSON 路径作为 verify-graphs 的第二个参数。样例格式见 guard-cases.json，目标类、方法、预期值仅用于验证。
