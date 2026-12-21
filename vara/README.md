# Vara 接入

## 构建与接口检查

从本目录执行下列检查。工具链为 Node 24.18.0、Rust 1.100.1、wasm32v1-none、Binaryen 132.0.0。离线运行前须已安装依赖与 Cargo 缓存。

```sh
npm run check:docs
CARGO_NET_OFFLINE=true npm run check:foundations
```

首条比对同级 docs 仓库。独立源码可传 `npm run check:docs -- /path/to/docs/development/blockchain/vara`。第二条仅依赖 BC 内源文件和工具链，运行 Rust 回归、构建五个程序、核对 SDK 调用头和[候选摘要](scripts/foundations.json)。现有 SDK 文件不会被改写。命令不启动节点、不签名、不部署。版本变更按[脚本说明](scripts/README.md#接口与候选构建校验)重新评审。

## 隔离世界

在本目录构建后用 `node scripts/genesis.mjs --smoke --solo` 演练单签名人创世和岗位换任。空委员会不能升入 G2。[v26 接口](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v26-abi.md)用于新建的隔离世界。默认网页部署不变，正式财务未启用。见[测试工具和原生边界](scripts/README.md#原生授权测试)。

[v25 治理与继任](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v25-abi.md)更新注册中心构造、Trade、工坊和质押接口。普通世界默认禁用章程。隔离 DEV 节点运行时在根目录执行 `npm run governance:test -w @myaiworld/vara`。使用独立实例和公开测试账户，不切换网页部署。不要与其他使用同一批测试账户的回归同时运行。

普通新世界使用 [DEV v23 位置、通勤及到场登记](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v23-abi.md)，保留 [v22 气候接口](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v22-abi.md)。气候查询入口在 [sdk/climate.ts](sdk/climate.ts)，与注册、地表共用最终块快照。普通部署只复用匹配当前构建和绑定的 v23。隔离测试不切换网页部署。

contracts 负责权威状态，sdk 负责交易与查询，node 管理本机链，scripts 负责构建部署，test 覆盖链适配。新增业务先区分共识校验与离线算法。

[上级目录](../README.md) · [开发约定](../AGENTS.md)

按[链上规则变更分级](../README.md#规则变更分级)设计和评审，具体到[每条合约规则及其实现状态](contracts/README.md#创世规则分级)。SDK、脚本、测试与本机节点工具的链上修改难度均为无。

本地节点运行时，在链仓根目录执行 `npm run registry:test -w @myaiworld/vara`，用随机盐创建隔离的 v23 世界并核对[分区、地表与资源](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v19-abi.md)及[时钟、昼夜与四季](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v18-clock.md)。另行执行 `npm run catalog:test -w @myaiworld/vara` 验证目录授权、人物追加和出生退款，再用 `npm run identity:test -w @myaiworld/vara` 验证[居民身份、交接与旧证明失效](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v15-abi.md)。各项测试共用本地签名人，请串行执行。

在链仓根目录运行 `npm run extension:test -w @myaiworld/vara`，用两个独立的 DEV 签名人核验 [v21 资源、实例和审批凭据](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v21-abi.md)。仅创建隔离实例，不切换默认世界。

在链仓根目录运行 `npm run workshop:test -w @myaiworld/vara`，验证[独立工坊准入与库存结算](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v20-abi.md)。工坊与地产演练分别构建，使用不同代码摘要。
