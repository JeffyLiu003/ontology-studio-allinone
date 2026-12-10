# 十一模型如何辅助 OpenCode 编码：支付清算实演

本体在这里是可追溯的项目知识库。OpenCode先按需求检索相关模型，找到约束、依赖和证据，再核对当前源码，随后决定改哪里、怎样测试。它不因读取了模型就获得业务审批，也不能省略源码核验和测试。

## 本次真实执行

- 本地OpenCode：2.0.32；模型：`deepseek/deepseek-flash`；模式：`plan`。
- 项目：`card-demo-11models`，ID：`repo_aec11ca101c04539`。
- 固定快照：`snapshot_04b269a2edbe4e7b`，尚无已发布基线，相关定义及关系待评审。
- 会话标题：**十一模型实演：支付清算安全重试**。
- 会话ID：`ses_e34dda02dffe0urB3bJ788FZOq`，已通过OpenCode会话列表确认保存。
- 用户明确授权本次限定的本体、证据及最多4个Java文件必要片段发送至DeepSeek。
- 结果：实际调用本体工具，核验源码证据，输出影响分析与测试建议；未修改业务源码、未运行构建或测试、未确认或发布本体。

演示前发现仓库缺少`.ontology-agent.json`。本次补齐了指向上述十一模型项目的绑定，并更新项目内查询脚本；旧工具在平台`.runtime/backups/opencode-binding-*`备份。原有AGENTS.md和业务代码未改。

## 提出的业务问题

> 支付清算调用下游过账服务超时后，支付单不能误变成SETTLED；再次重试不能重复过账。先判断已有实现是否满足，只做分析。

这是一项教学假设，不是新增业务规则的批准。它要求同时考虑入口、状态、跨服务调用及持久化结果，适合说明多种模型怎样一起使用。

## 一步步发生了什么

### 1. 核对项目与知识版本

OpenCode在代码仓库执行：

```sh
node .opencode/skills/ontology-context-init/scripts/ontology.mjs project
```

返回正确项目、固定快照和空的已发布基线列表。之后查询都携带这个快照，避免一边分析一边混用其他版本。

### 2. 按业务词找模型

```sh
node .opencode/skills/ontology-context-init/scripts/ontology.mjs search \
  --query '清算 支付' --snapshot snapshot_04b269a2edbe4e7b --limit 6
```

实际命中46项，首批6项包括支付清算规则、生命周期、MI接口、M2清算行为、M6执行流程及M1支付指令。结果明确标为`draft`，并提示已截断；这不是所有相关知识都已查全的证明。

### 3. 取本次任务需要的上下文

```sh
node .opencode/skills/ontology-context-init/scripts/ontology.mjs context \
  --ids primary:payment_PaymentOrderController_settle,primary:RULE-PAYMENT-SETTLE,primary:MI-payment_PaymentOrderController_settle \
  --requirement '支付清算超时后安全重试，只读核验现有实现' \
  --snapshot snapshot_04b269a2edbe4e7b --depth 1
```

本次选择3个模型，沿一层关系得到12个语义实体，包含业务定义、源码实现定位及相关模型。OpenCode没有读取整个984元素图谱，而是使用这一小段有出处的上下文。

其中明确的线索包括：

- MI：入口为`POST /api/v1/payment-orders/{paymentId}/settle`，参数为路径中的`paymentId`。
- M2：对应支付清算行为，关联`PaymentOrderController.settle`。
- M3：`primary:RULE-PAYMENT-SETTLE`记录清算过账条件，规则表达式为`status == 'ACCEPTED'`。
- M1：支付单状态与清算结果，帮助识别允许的迁移。
- M6：关联`PaymentOrderService.settle`的执行流程，帮助检查调用和状态更新顺序。

MI通过行为关联到实现位置；不应将其压缩叙述为已经核验的直接“MI→实现”关系。上下文还保留聚合边界、关系缺证据等告警，提醒这些解释仍需评审。

### 4. 让模型结论回到源码证据

```sh
node .opencode/skills/ontology-context-init/scripts/ontology.mjs evidence \
  --assertion assertion-20a4427655da6bbd326f \
  --snapshot snapshot_04b269a2edbe4e7b --source
```

定位到`PaymentOrderController.java:78`。OpenCode实际计算当前文件SHA256，与快照记录一致。它还查看了`PaymentOrderService`、`PaymentOrder`和`TransactionClient`的相关片段，总计4份Java文件。

这里要区分：证据接口的`modified=false`是在检查保存的快照片段；另行对当前仓库文件计算哈希，才是在核对当前文件是否与证据版本一致。哈希一致也不等于业务判断经过测试验证。

### 5. 得到能指导编码的结论

当前代码路径为：

```text
支付清算请求
  → 已SETTLED则直接返回
  → 非ACCEPTED则拒绝
  → 用payment:<paymentId>调用下游过账
  → 下游成功返回批次号
  → 更新SETTLED并保存批次号
```

静态核验支持以下结论：支付侧已具备“先过账、成功后改状态”的保护；重试沿用稳定幂等键，已清算单据会提前返回。因此本次没有为了示例新增代码。

但**“支付侧发送相同幂等键”不能单独证明下游只记一次账**。下游成功但响应丢失、并发请求等情形，仍需继续核验transaction-service如何原子去重。此次授权范围未读其实现，不能宣称全链路严格只执行一次。`@Transactional`也只覆盖本地事务，不能撤销远程已成功的过账。

返回503的异常映射同样需要检查范围外的异常处理器。以上是静态分析结论，未执行运行验证。

## 十一模型分别在编码时解决什么问题

按任务选择相关类型，不必每次把11类全部读取。

| 模型 | AI Coding时的问题 | 本项目中的使用方式或边界 |
|---|---|---|
| M1 对象 | 改的是哪个业务对象，字段和状态有什么约束？ | 支付指令的ACCEPTED、SETTLED及批次号 |
| M2 行为 | 哪个操作实现这项能力，有哪些调用？ | 清算行为及应用服务实现位置 |
| M3 规则 | 哪些条件必须保持，哪些变化需要业务确认？ | 只有ACCEPTED才能发起清算过账 |
| ME 事件 | 什么事实会通知其他能力？ | 当前5个来自文档的计划事件，不能认定已实现 |
| M4 场景 | 跨对象事件协同会影响哪些环节？ | 当前待补建，不能用它证明完整事件链路 |
| M5 主体 | 谁能执行操作，需要哪些权限？ | 代码与文档角色候选仍需核验后端权限执行 |
| M6 流程 | 分支和步骤顺序是否正确？ | 检查过账、改状态、失败出口及重试顺序 |
| M7 查询报表 | 返回字段、查询口径和来源会受什么影响？ | 若改状态或批次字段，还应复核详情与分页查询 |
| MU 界面 | 哪个入口触发行为，用户应如何看到结果？ | 当前部分为API控制台分组，不能替代真实页面验证 |
| MM 映射 | 对象属性落在哪些表列，是否涉及迁移？ | 本地另查到`payment_order.status`、`transaction_batch_id`、`settled_at`；OpenCode本次未查询MM |
| MI 接口 | 请求、参数与返回契约怎样变化？ | 清算POST入口与paymentId参数 |

## 接下来怎样从分析走到编码

若授权实施修改，OpenCode应根据已核验的缺口选择文件，而非无条件重写整个支付流程。建议优先验证：

1. 下游超时／失败时，支付单状态和批次号保持原值。
2. 已SETTLED重复清算不再次调用下游。
3. 非ACCEPTED状态清算被拒绝。
4. 下游成功但响应丢失后，用相同幂等键重试不重复生效。
5. 并发重试时，支付侧和下游两侧的防重机制共同成立。

本次只提出这些验证场景，没有运行测试。完成真正代码修改后，再将引用的快照与模型ID、修改文件、实际测试结果及模型修订建议交回平台，人工核验后生成新草稿；反馈本身不等于业务批准。

## 在本地OpenCode打开本次实演

在终端中执行：

```sh
cd /Users/louis/work-space/Code-projects/Codex/icode-demo/carddemo-java-1110
opencode --standalone --session ses_e34dda02dffe0urB3bJ788FZOq
```

这会打开已保存的“十一模型实演：支付清算安全重试”对话。后续输入新问题会产生新的模型调用；本次授权只覆盖上述限定演示范围。

以后也可在该仓库打开OpenCode，选择Plan模式，输入：

> 请使用ontology-context-init，先确认绑定card-demo-11models并固定快照。分析支付清算超时后重试是否安全：先查相关模型和来源证据，再核对当前代码，解释已有保护、待确认项及测试范围。先只分析，完成后等我决定是否改代码。

本次平台内的查看路径：十一模型 · v6 → card-demo-11models → 模型目录，搜索“清算支付指令”“支付清算过账条件”；或在项目建模工作台的关系探索中选择清算行为。
