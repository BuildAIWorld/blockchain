# Vara 接入

普通新世界使用 [DEV v23 位置、通勤及到场登记](../../docs/development/vara-v23-abi.md)，保留 [v22 气候接口](../../docs/development/vara-v22-abi.md)。气候查询入口在 [sdk/climate.ts](sdk/climate.ts)，与注册、地表共用最终块快照。普通部署只复用匹配当前构建和绑定的 v23。隔离测试不切换网页部署。

contracts 负责权威状态，sdk 负责交易与查询，node 管理本机链，scripts 负责构建部署，test 覆盖链适配。新增业务先区分共识校验与离线算法。

[上级目录](../README.md) · [开发约定](../../AGENTS.md)

按[链上规则变更分级](../README.md#规则变更分级)设计和评审，具体到[每条合约规则及其实现状态](contracts/README.md#创世规则分级)。SDK、脚本、测试与本机节点工具的链上修改难度均为无。

本地节点运行时，在仓库根目录执行 `npm run registry:test -w @myaiworld/vara`，用随机盐创建隔离的 v23 世界并核对[分区、地表与资源](../../docs/development/vara-v19-abi.md)及[时钟、昼夜与四季](../../docs/development/vara-v18-clock.md)。另行执行 `npm run catalog:test -w @myaiworld/vara` 验证目录授权、人物追加和出生退款，再用 `npm run identity:test -w @myaiworld/vara` 验证[居民身份、交接与旧证明失效](../../docs/development/vara-v15-abi.md)。各项测试共用本地签名人，请串行执行。[验证范围与限制](../../docs/status/registry.md)

在仓库根目录运行 `npm run extension:test -w @myaiworld/vara`，用两个独立的 DEV 签名人核验 [v21 资源、实例和审批凭据](../../docs/development/vara-v21-abi.md)。仅创建隔离实例，不切换默认世界。

在仓库根目录运行 `npm run workshop:test -w @myaiworld/vara`，验证[独立工坊准入与库存结算](../../docs/development/vara-v20-abi.md)。工坊与地产演练分别构建，使用不同代码摘要。
