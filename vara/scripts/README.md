# 合约工程脚本

构建 Wasm、生成调用头、部署与隔离回归。先确认目标网络及是否改写默认部署清单。禁止在此复制游戏算法。

[travel-check.mjs](travel-check.mjs) 通过 [v23 接口](../../../docs/development/vara-v23-abi.md) 对隔离世界做真实签名回归，覆盖路径回放、旧签名、迟到退款和满轮结算。由 genesis.mjs 的 --smoke --registry 分支调用。

在本目录上一级按顺序运行 `node scripts/contract.mjs --genesis --lifecycle`、`npm run build`，先用 [check-world-wasm.mjs](check-world-wasm.mjs) 在本地节点模拟上传，检查三份产物是否通过插桩和构造。再分别运行 `node scripts/genesis.mjs --smoke --registry`、`node scripts/genesis.mjs --smoke --survey` 和 `node scripts/genesis.mjs --smoke --integrated`。三者共享本地签名人，只可串行。后者使用普通版和一项创世预留，先出生再部署工坊。见[接口约定](../../../docs/development/vara-v24-abi.md)。

[上级目录](../README.md) · [开发约定](../../../AGENTS.md)
