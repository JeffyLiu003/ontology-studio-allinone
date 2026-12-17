# 五页工作区与项目接口

## 操作路径

从左上角选择建模方法和项目。在首页接入新源码工程会先建模，再自动生成主资料的代码图谱。纯文档项目只生成业务本体。已有项目不会在打开页面时重建。首页「更新双图谱」会重新分析主资料并产生新的快照。多资料项目从首页更新时会转入工作台，请使用「项目建模工作台 → 项目资料与增量任务」的增量分析。代码构建失败可以在代码图谱单独重试。

首页统计来自相应图谱。两个独立快照都存在时标记草稿可用，仍需结合签名、源码哈希和评审状态核实适用性。业务节点按定义 ID 加入，未对应定义的节点和代码符号用作检索词。代码节点同时固定资料和代码版本。候选匹配不能保证每个检索词都入包。切换版本前请移除不同版本的所选代码节点。当前需求暂存于当前标签页内存，按项目与业务快照隔离。

知识确认沿用原范围评审。模型建议、业务定义确认、代码映射确认和发布各自独立。智能体接入默认精简范围，可用工具取决于项目是否有本体和代码。需要文件和符号搜索等完整能力时，从系统设置下载完整工具配置。已有不同配置会被安装器保护，请手工核对后合并。

## 本机接口

使用 `/api/v1/projects/{projectId}` 前缀，旧 `/api/projects/{projectId}` 仍可使用。方法参数 `?method=seven` 或 `?method=eleven` 可用于校验项目所属方法。

| 相对路径 | 用途 |
|---|---|
| GET /status | 业务快照、代码版本列表、近期任务和草稿可用情况 |
| POST /build | 启动主资料构建，返回首个任务。已有活动任务时返回 409 |
| POST /context/resolve | 传 requirement 和可选 stage、budgetTokens、pinnedIds、snapshot、materialId、codeSnapshot、baseline |
| POST /context/expand | 传 contextRef 和 ids 获取详细证据，默认不带源码 |
| POST /context/impact | 传含代码版本的 contextRef 和 ids 查询静态影响 |
| GET /agent/tools?scope=context | 精简工具目录、OpenCode 配置和项目安装脚本地址 |

HTTP 返回的 `packet` 与 UI 下载和 MCP 数据共用上下文引擎。`contextRef` 引用项目最近 100 次调用中的版本信息，过期、跨项目或版本参数冲突时返回 409。只固定版本，评审决定按查询时读取。MCP 仍按 manifest 显式携带版本。多个可选代码版本且需要联合查询时，应传明确版本或选择 `useCode:false`。`partial` 表示存在预算裁剪、缺少映射或代码等情况，可核对 manifest.omitted、unmapped 和 graphTruncated。`ready` 仅表示任务包可用，审批状态见 knowledgeState。

本地 CLI 使用 Node.js 24。省略 output 时向标准输出写入任务包，状态和引用写入标准错误。已有文件不会被覆盖。

```sh
node script/context.mjs --project PROJECT_ID --port 45991 --stage development --output context.json "检查业务状态变化的前置条件"
```

## 隔离验证

通过 `npm test` 执行回归。用 `node script/benchmarks/build-fixture.mjs /path/to/projectA /path/to/projectB` 构建隔离工程，再将打印的目录传给 `node script/benchmarks/verify-graphs.mjs`。

| 验证工程 | Java 主源码 | 代码节点 | 关系 | 业务规则 | 静态映射候选 |
|---|---:|---:|---:|---:|---:|
| CardDemo | 820 | 14,399 | 24,723 | 387 | 1,522 |
| Java-EPS-demo | 156 | 3,492 | 6,281 | 104 | 473 |

Java-EPS-demo 有 473 条静态候选，其中 472 条通过映射筛选。CardDemo 的 1,522 条候选均通过映射筛选。这些数字不代表人工确认。

支付清算与支付派发样例覆盖分析、设计、开发、测试、评审五个阶段。浏览器验证覆盖首页生成、双图选点、映射跳转、评审入口、精简工具配置、JSON 下载一致性、证据与影响分析、中英文与窄屏。测试没有向模型发送源码，也没有批准真实项目的业务知识。
