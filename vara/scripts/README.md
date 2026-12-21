# 合约工程脚本

## 原生授权测试

在仓库根执行下表命令，均由 [project-node.mjs](project-node.mjs) 启动本机随机端口的临时节点，核对 Development 与开发创世哈希。只使用公开测试身份。每个公告延迟 30 个原生链块（约 90 秒）。禁止用于正式网络。

| 命令 | 范围 |
| --- | --- |
| `npm run vara:project:test` | [原有 2/3 基线](project-test.mjs)及[凭证核对](project-control.mjs) |
| `npm run project:boundary -w @myaiworld/vara` | [单钱包创建、现任授权扩员和换人，无需新人签收，另核对监督与延迟](project-boundary.mjs) |
| `npm run project:restricted -w @myaiworld/vara` | [受限类型的支付与任命结果](project-restricted.mjs) |

[财务工具](project.mjs)在轮换计划、批准及执行前调用 [checkIncomingGroup](project-control.mjs)，拒绝复用存在公告或待签记录的多签地址。默认延迟不变。原生边界复测单独演示否决自身移除和同组重建，不修改默认部署。

## 隔离世界测试

构建后用 `node scripts/genesis.mjs --smoke --solo` 核对一个创始签名人、空委员会及单席辞职换任。此命令始终使用随机端口的独立临时节点。其他 --smoke 演练可加 --isolated，使用同样的临时节点，不切换网页部署，也不连接已有 9944 实例。分别用 --governance 验证既有两席样例，用 --survey 检查两位原付款人的退款事件与全量转入，另用 --identity 检查居民往返换钥，用 --registry 复验注册及地表。所有命令仅使用公开 DEV 地址。参数见[接口快照](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v26-abi.md)。

## 世界合约回归

[governance-check.mjs](governance-check.mjs)核对候选程序、提案原文及签名，[succession-check.mjs](succession-check.mjs)验证技术审核人由现任批准、第三方转发换任，另测双轨交接与产出继任。完成构建后在上级目录串行运行 `node scripts/genesis.mjs --smoke --governance`。增加 `--withdraw` 可用 [bond-check.mjs](bond-check.mjs) 等待质押期满并验证取回，完整质押期 300 块（约 15 分钟）。

构建 Wasm、生成调用头、部署与隔离回归。先确认目标网络及是否改写默认部署清单。禁止在此复制游戏算法。

[travel-check.mjs](travel-check.mjs) 通过 [v23 接口](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v23-abi.md) 对隔离世界做真实签名回归，覆盖路径回放、旧签名、迟到退款和满轮结算。由 genesis.mjs 的 --smoke --registry 分支调用。

在本目录上一级按顺序运行 `node scripts/contract.mjs --genesis --lifecycle`、`npm run build`，先用 [check-world-wasm.mjs](check-world-wasm.mjs) 在本地节点模拟上传，检查三份产物是否通过插桩和构造。再分别运行 `node scripts/genesis.mjs --smoke --registry`、`node scripts/genesis.mjs --smoke --survey` 和 `node scripts/genesis.mjs --smoke --integrated`。三者共享本地签名人，只可串行。后者使用普通版和一项创世预留，先出生再部署工坊。见[现行调用头](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v25-abi.md)。

[上级目录](../README.md) · [开发约定](../../AGENTS.md)

## 接口与候选构建校验

- [abi-snapshot.mjs](abi-snapshot.mjs)从[版本快照](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/README.md)提取表格与固定向量。在 Vara 根执行 `node scripts/abi-snapshot.mjs --check [文档目录]`。缺文档或内容不同均失败。`--print` 输出候选内容供审阅。文档正文、时钟说明和独立扩展演练不参与提取。
- [abi.mjs](abi.mjs)与 Rust、SDK 测试共用 [abi.lock](abi.lock)。[contract.mjs](contract.mjs) 的 `--genesis --check` 比较五份 SDK 调用头。省略 `--check` 才会写入生成文件。设置 CARGO_TARGET_DIR 时相对路径以 Vara 根为准。
- [check-foundations.mjs](check-foundations.mjs)查看本地构建，按 [foundations.json](foundations.json) 比对锁的 SHA-256、各 Wasm 字节数和 BLAKE2b-256。使用 `npm run check:foundations` 串起构建与核对。差异先核实源码、编译器、优化器和构建配置。批准新版后同步评审快照、锁、SDK 和候选清单，保留旧版本的可复现输入。
