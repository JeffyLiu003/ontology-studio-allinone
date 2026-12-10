# OpenCode + 业务本体 + CodeGraph：一次实际研发闭环

2026-11-12，本次在 `card-demo-11models` 的独立演示副本中完成了“批量清算逐笔隔离”需求。OpenCode负责动态知识查询、方案和代码生成、一次根据图谱的修复；主控负责限定范围、落盘、代码复核和执行测试。没有把原工程变更或生产发布冒充为演示结果。

## 先看验收结果

- 新接口：`POST /api/v1/payment-orders/batch-settle`，请求 `{"paymentIds":[...]}`，逐笔返回成功标志和错误码。
- 三笔请求实际经过 Spring MockMvc → Controller → 批量服务 → 逐笔 Spring 事务 → 原清算服务 → H2，模拟第二笔下游超时：结果为 **成功、失败、成功**；失败单保留 ACCEPTED。
- 原63项测试加新增12项，共 **75项通过、0失败、0错误**。还验证已成功单重试不再过账、外层事务回滚不撤销独立提交、未知系统故障不被吞掉、非法批次不开始执行。
- OpenCode v2.0.32；平台当前配置模型为 **DeepSeek deepseek-chat**，不是早前演示使用的 deepseek-flash。实际5次模型请求，授权上限12次。
- 原支付模块34个Java文件哈希全部未变；新增代码仅在副本。本体和代码图谱原版本没有被替换，没有批准或发布新知识。

[验收摘要](demos/payment-batch/acceptance-summary.json) · [真实请求](demos/payment-batch/acceptance-request.json) · [真实响应](demos/payment-batch/acceptance-response.json) · [新增代码与测试补丁](demos/payment-batch/implementation.patch)

## 过程中什么时候用什么

```mermaid
sequenceDiagram
    participant U as 教学需求
    participant O as OpenCode
    participant B as 本体平台
    participant G as CodeGraph接口
    participant R as 主控/代码复核
    participant T as Maven/H2/MockMvc
    U->>R: 批量清算：单笔失败后继续
    R->>T: 先跑原有测试，63项通过
    R->>O: 6文件198行必要片段，限定需求
    O->>B: ① coding-context，固定本体快照
    B-->>O: M1/M2/M3/MI/M6等定义、断言、评审状态
    O->>G: ② codegraph/context，固定代码快照
    G-->>O: 支付服务一层邻域26节点45关系
    O-->>R: ③ 方案与3个新增Java文件
    R->>T: ④ 编译和验收，暴露生成错误
    R->>O: 错误反馈，要求重新查图谱
    O->>G: ⑤ codegraph/search，查异常类真实位置
    G-->>O: payment/domain/exception/RemoteServiceException.java
    O-->>R: 包名及重试模拟修复
    R->>G: ⑥ 查AccountSnapshot，发现只有文件节点
    R->>T: ⑦ 人工复核、强化测试并回归
    T-->>R: 75项通过，保存真实HTTP验收结果
    R->>B: ⑧ 登记pending研发反馈，不批准/发布
```

| 环节 | 本体怎样用 | CodeGraph怎样用 | 对实现的实际影响 |
| --- | --- | --- | --- |
| 需求分析 | 检索并固定清算行为、规则、接口及状态依赖；读取每条独立评审状态 | 确认既有单笔服务及入口/测试邻域 | 新增的是批量编排，不重写原单笔业务规则 |
| 架构设计 | 沿用 ACCEPTED、SETTLED 幂等返回和稳定幂等键的代码现状；标记新批量规则为教学设计 | 用现有代码位置确定复用边界，再回读源码确认事务注解 | 批量服务 NOT_SUPPORTED；独立Worker Bean REQUIRES_NEW，防止同类自调用和一个大事务 |
| 开发 | 保留已有规则和接口语义，不自动把新设计当已批准规则 | 实际编译失败后，按符号搜索确认异常类位置 | 修复了OpenCode猜错的包名，而不是继续凭名称猜包 |
| 测试 | 把状态和幂等约束转成断言 | 现有测试文件作为回归线索；图谱不替代测试 | 校验失败单状态、重试调用次数、事务回滚边界及旧接口回归 |
| 闭环 | 只登记待核验研发反馈 | 原图谱仍代表原代码；未来合并后才构建新图谱 | 避免演示代码尚未合并，本体却宣称主工程已实现 |

## 实际用了哪些接口和工具

项目绑定：`repo_aec11ca101c04539`（十一模型 · v6）。

固定本体快照：`snapshot_04b269a2edbe4e7b`，固定代码快照：`d37172a1c3a57c88`。本次上下文没有已发布基线，定义和关系仍需评审。

引用的根模型：

- `primary:payment_PaymentOrderController_settle`：M2清算行为。
- `primary:RULE-PAYMENT-SETTLE`：M3清算规则。
- `primary:MI-payment_PaymentOrderController_settle`：MI单笔接口。

OpenCode实际执行了三次受限本地工具调用：

```sh
node demo-context.mjs ontology
node demo-context.mjs codegraph
# 首轮编译失败后再次执行，补充异常类精确查询
node demo-context.mjs codegraph
```

本演示使用项目接入Skill的查询方式，但为了执行用户限定的数据范围，工具包装为只允许上述命令的演示脚本；没有宣称OpenCode自动加载了原项目全部Skill或任意读写工程。

包装脚本对应的本地平台接口是：

```text
POST /api/projects/:id/coding-context?snapshot=snapshot_04b269a2edbe4e7b
POST /api/projects/:id/codegraph/context
GET  /api/projects/:id/codegraph/search?codeSnapshot=d37172a1c3a57c88&query=RemoteServiceException
```

本体接口取得12个定义、30条断言及范围告警；图谱取得一层26节点45关系。图谱没有附带源码文本，输入仅发送6个指定Java文件的198行必要片段。初次准备拼入完整文件的动作被自动审批拦截，未执行；随后缩小为上述片段才调用模型。

本机完整会话及工具证据位于平台 `.runtime/demos/opencode-rd-20261112/`。OpenCode会话ID：`ses_e314453d6ffeMzNm4lQ4QBj5Kl`。可在该目录的 `agent` 下继续查看会话：

```sh
opencode run --standalone --session ses_e314453d6ffeMzNm4lQ4QBj5Kl '解释本次需求使用本体和代码图谱的具体步骤，不再修改代码'
```

上述继续会话会产生新的模型请求，不属于本次已经执行的5次；本次授权预算不自动延伸到后续操作。

## 哪些问题确实解决了，哪些不能夸大

**实际解决：**OpenCode生成了错误的 `infrastructure.client.RemoteServiceException` 导入。第二轮实际调用图谱搜索，返回本工程的 `domain/exception/RemoteServiceException.java`，OpenCode据此输出精确修复。主控又查询AccountSnapshot，按文件路径修正另一处猜测导入。

**实际辅助：**本体把状态条件、原接口和幂等语义集中到同一份有版本、可追溯的上下文，生成实现复用了现有 `PaymentOrderService.settle`，只新增编排、接口和测试。本次没有“只读源码、不读知识”的对照实验，不能量化声称减少多少时间或错误。

**仍靠测试和人工解决：**模型忘记给重试模拟设置第二次成功；模拟批次号42字符超出数据库36字符上限；独立事务提交的测试数据污染旧分页测试。前者由OpenCode二次修复，后两者由主控复核修复；主控还强化了外层回滚及未知异常测试。不能把这些归功于图谱自动解决，也不能声称已完整使用MM校验所有字段约束。

**已暴露的图谱盲区：**AccountSnapshot这个Java record仅命中文件节点，没有命中类型节点。静态图不能证明Spring事务代理生效、远端过账真正幂等或所有动态依赖完整；本次使用真实Spring代理/H2验证本地事务，用Mockito验证调用键和次数，没有验证真实下游分布式幂等。

## 在本机复现验收

```sh
cd /Users/louis/work-space/Code-projects/Codex/icode-demo/ontology-studio-allinone
mvn -o -f .runtime/demos/opencode-rd-20261112/repository/services/payment-service/pom.xml test
```

测试使用H2和模拟下游，不需要启动真实支付或过账服务。测试结束会在该模块 `target` 中生成 `batch-acceptance-request.json` 和 `batch-acceptance-response.json`。新增内容已经整理为可审阅补丁，未应用回原CardDemo。

平台内可在“十一模型 · v6 → card-demo-11models → 项目建模工作台”的编码反馈中查看 `feedback_c7bfa7fa89f1446b`，状态pending，明确标记独立副本、未合并。后续若正式采纳，需要补充批量MI契约、M2编排行为、M6逐笔异常处理流程及输入规则，再经评审；合并源码后重新索引，不用旧图谱冒充新代码。
