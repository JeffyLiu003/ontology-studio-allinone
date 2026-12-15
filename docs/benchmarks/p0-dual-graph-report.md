# 业务本体与代码图谱的编码验收

2026-12-15 更新。实验对象为两个独立的 Java 工程，模型请求只发往本机 Ollama。原仓库与原平台的项目、知识审批、发布基线均未写入。

**使用建议**　需求范围已明确时，先导出任务 JSON，作为附件交给 OpenCode。尚需定位入口、查调用者或核对源码时，再按需调用 MCP。两道小题里，直接附加 JSON 和通过代码图谱取证都能给出正确结果。样本不足以证明哪种方案在真实开发中稳定省时、省 Token。

## 1　怎么用

1. 选择七模型 · v9 或十一模型 · v6，在项目建模工作台分析 Java 源码，再到代码图谱构建同一资料的代码快照。已有快照继续保留，新增条件和计算事实要在重新分析后才能看到。
2. 在「公共能力 → 编码上下文」输入中文需求，点击「按需求检索」。选择相关定义，设置阶段、精简或详细、估算预算。只看本体可以不选代码快照，联合查看时选择匹配的资料和代码版本。
3. 点击「预览知识包」，检查快照、条件方向、出处和省略项，再下载当前 JSON。比如 CardDemo 输入“支付清算”，勾选 PaymentOrderService.settle 的提前返回和异常条件。EPS 输入“支付派发”，勾选 PaymentDispatchService.dispatch 的 INVALID_STATE 和 BLOCKED。
4. 在已授权使用的模型环境中，可以执行 `opencode run --file ./knowledge.json "核对预检条件，列出通过和拒绝的状态及依据"`。文件名换成实际下载名。仅把文件放入目录时，智能体可能跳过读取。
5. 需要动态取证时，在「配置中心 → Agent 原生工具」安装项目级接入。安装目标要与平台项目真实目录一致。分析、设计、开发、测试、评审的用法见 [项目 Skill](../../skills/ontology-context-init/SKILL.md) 和 [10 个工具的说明](../agent-native-tools.md)。

预算只计算紧凑 JSON 的 UTF-8 字节数除以 2.5 并向上取整。默认 3,000，允许 1,000～16,000。选中定义过大时会拒绝并提示缩小范围。相邻定义、断言与代码关系会按需求及阶段排序，未展示部分标记为 `truncated`、`omitted` 和 `boundaryCount`。工具定义、模型对话、缓存及输出另计。

项目 ZIP 须固定两个版本，涵盖全项目业务草稿和所选代码资料，独立于任务预算。解压后从 `.ontology/manifest.json` 和 `sha256.json` 进入，业务按域、代码按模块拆分，分片分别最多 30 个定义和 150 个节点。两个目录的 `ids.json` 可定位分片，出边随源节点保存，`mappings/business-code.json` 可按两侧 ID 查询。局部发布基线请通过指定 baseline 的 MCP 或 CLI 读取。包中没有完整源码文件，但包含源自代码的条件表达式、路径、签名、业务描述与计算片段，仍应按项目数据要求管理。

## 2　建模和检索结果

| 验收项 | CardDemo | Java-EPS-demo |
|---|---:|---:|
| Java 主源码文件 | 820 | 156 |
| 模块 / 业务对象 / 行为 | 28 / 56 / 158 | 12 / 26 / 59 |
| M3 静态规则候选 | 387 | 104 |
| 其中分支候选能定位到同名方法、匹配文件哈希和声明范围 | 378 / 378 | 98 / 98 |
| M6 方法流程 / M7 查询 | 79 / 77 | 25 / 13 |
| MI 接口 / MM 映射 | 158 / 56 | 59 / 26 |
| 代码索引文件 | 1,002 | 271 |
| 代码节点 / 关系 | 14,399 / 24,723 | 3,492 / 6,281 |
| 可供联合查询的候选映射 | 1,522 | 472 |
| CodeGraph 文件解析错误 / 未解析引用 | 0 / 30,049 | 0 / 8,263 |
| 离线语义实体数（含字段、状态、实现等） | 2,442 | 781 |

两工程使用同一个通用解析器。七模型单独跑过，两者的分支候选分别为 378 和 98，未混入十一模型的扩展类型。十一模型进行了双图谱验收。Java-EPS-demo 从含 eps-platform 和 eps-frontend 的根目录输入，业务解析覆盖受支持的 Java 主源码，前端未做同等级的业务语义分析。两个工程没有生成 ME、M4 的静态候选。历史项目专用角色、生命周期、报表公式和页面模板不再自动套入新快照。

匹配率的分母是本次已抽出的条件分支。未评估漏抽分支数量、业务准确率或运行时派发完整性。早退、抛错、事务注解、状态写入、幂等命名及外部调用都是静态线索。一个定义可关联多个符号，确认映射不会批准业务规则。证据变化时需重新核对。

验收检索的目标映射排名如下，属于样例检查。每个样例先通过中文需求获取前五个候选，再检查有无预期符号。样例文件与生产解析器分离。

| 工程 | 需求词 | 目标代码 | 排名 |
|---|---|---|---:|
| CardDemo | 支付清算 | PaymentOrderService.settle | 1 |
| CardDemo | 账户冻结 | HoldApplicationService.create | 1 |
| CardDemo | 计息 | AccountApplicationService.accrueInterest | 2 |
| CardDemo | 授权决策 | AuthorizationService.authorize | 1 |
| CardDemo | 分期计划计算器 | ScheduleCalculator | 1 |
| EPS | 支付派发 | PaymentDispatchService.dispatch | 2 |
| EPS | 支付审批 | PaymentApplicationService.approve | 2 |
| EPS | 外汇汇率 | FxRate | 1 |

两道预检题各选两条分支规则，按五个研发阶段检索。十个返回包均保留目标规则与实现映射，估算 2,602～2,657 Token。已核验十个工具的处理逻辑、业务与代码双向查询、HTTP 与工具返回一致性、ZIP 哈希和跨分片引用。浏览器验证覆盖两个项目的检索、切换快照、预览、下载、切换阶段与清空选择。

## 3　OpenCode 五组实测及补测

OpenCode 2.0.32，模型 gemma4:12b-it-qat，温度 0。每个任务、每种模式各一次，独立工作目录中放同一份目标 Java 文件。每次最多 5 次本地模型请求，允许只读查找、检索和读取。B 和 D 提示里已给出规则 ID，C 提示里有符号名。没有要求智能体必须使用指定工具。没有对完整工程编译、启动支付服务或发起真实业务交易。

- CardDemo 检查发起新下游过账的资格。源码中已清算时幂等返回，只有 ACCEPTED 可以新发起。
- EPS 检查是否允许进入筛查。只有 WAIT 允许进入，后续筛查结果不属于本题判定范围。

对留存回答统一提取唯一符合受限语法的 Java 布尔表达式，使用 javac 编译后遍历 6 个或 8 个枚举值进行断言。评分器忽略说明文字和被引用的其他类型返回值，无法提取、存在冲突或结果错误均不通过。计分时无需再次请求模型。

| 组别 | 清算 | 派发 | 两题请求合计 | 总 Token | 两题总耗时（秒） |
|---|---|---|---:|---:|---:|
| A 仅提供源码文件 | 错误 | 错误 | 2 | 3,395 | 74.013 |
| B 源码 + 业务 MCP | 未完成 | 通过 | 10 | 40,389 | 201.720 |
| C 源码 + 代码 MCP | 通过 | 通过 | 10 | 33,384 | 155.744 |
| D 源码 + 联合 MCP | 通过 | 通过 | 10 | 51,972 | 241.838 |
| E 源码 + 目录中的 JSON | 错误 | 通过 | 8 | 17,285 | 138.851 |
| E+ 单独补测，直接附加更新后的 JSON | 通过 | 通过 | 2 | 7,908 | 96.568 |

[逐次调用指标和工具记录](p0-opencode.csv)保留实际请求次数、输入、缓存命中、输出、首个请求的首段正文延迟、模型耗时、总耗时和判定结果。缓存命中已包含在输入内。首个请求只产生工具调用时首段正文延迟留空。总耗时包含 CLI 启动和本地判题。没有单独计量工具定义开销，不能把所有输入差异归因于知识正文。

A 两次都没读文件就回答。B 清算达到请求上限，输出不完整。C、D 均调用代码证据工具。E 清算出现读取错误，无法证明完整读到了 JSON。E+ 使用补充了分支结果说明的新快照，并改用 `--file` 直接附加，清算 3,975 Token、派发 3,933 Token。版本与传递方式同时变化，不能单独归因。随后针对计算器证据定位重新构建了验收快照，核对过这两题的四条规则 ID、表达式、分支方向、结果类型和源文件哈希均与补测包一致。可复现脚本使用当前实现，无法保证复现历史时延和输出。

## 4　复验

以下命令在平台根目录执行，需要 Node.js 24、Python 3.10+ 和可用的 CodeGraph 环境。可为 ONTOLOGY_PYTHON 指定 Python 绝对路径。模型对照另需本地 OpenCode、JDK、已启动的本机 Ollama 及已下载的本地模型。

```sh
node --test tests/*.test.mjs
node script/benchmarks/build-fixture.mjs /path/to/Java-EPS-demo /path/to/carddemo-java-1110
# 取上一步输出的 Fixture 路径，使用独立且未运行服务的验收数据目录
FIXTURE=.runtime/benchmarks/graphs-xxxxxx
node script/benchmarks/verify-graphs.mjs "$FIXTURE"
LOCAL_MODEL=gemma4:12b-it-qat node script/benchmarks/agent-comparison.mjs "$FIXTURE"
ATTACH_JSON=1 GROUPS_TO_RUN=E LOCAL_MODEL=gemma4:12b-it-qat node script/benchmarks/agent-comparison.mjs "$FIXTURE"
# 每个 Report 目录分别执行
node script/benchmarks/score-comparison.mjs "$FIXTURE/comparison-xxxxxx"
```

其他 Java 仓库直接传给 build-fixture。仅核对建模和分片可给 verify-graphs 增加第二个参数，指向内容为 `[]` 的样例文件。需要预检实验时按 [样例](../../script/benchmarks/guard-cases.json) 提供目标文件、方法、枚举值和预期结果。枚举类型由样例中的 `enumType` 指定，当前判题器面向枚举预检，扩展到其他类型的开发需求需要相应的验收测试。隔离目录保存输入副本与诊断信息，不纳入 Git。
