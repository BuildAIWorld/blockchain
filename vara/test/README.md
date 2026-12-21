# Vara 适配测试

验证链协议版本、查询、交易和回执的兼容性。路径最优性归 game-core，通用路径字节格式归 protocol。

[上级目录](../README.md) · [开发约定](../../AGENTS.md)

目录和居民身份测试从 [abi.lock](../scripts/abi.lock) 读取 v13、v15 固定向量。[接口测试](abi.test.mjs)检查锁的摘要、服务路由、五个程序的清单、错误长度与同长度字节变动。文档一致性单独运行 npm run check:docs。独立开发先提供 protocol 分发包、TypeScript 和 tsx，在 Vara 根执行 `npm run build` 和 `node --import tsx --test test/*.test.ts test/*.test.mjs`。Wasm 实物核对另跑 [构建与接口检查](../README.md#构建与接口检查)中的构建检查。

[项目财务测试](project-control.test.mjs)用固定 DEV 事件验证单人创建地址、区块及交易序号。原生变更和受限权限另见[隔离复测](../scripts/README.md#原生授权测试)。

[财务轮换回归](project-control.test.mjs)覆盖接任组的待执行公告、未完成多签、空记录和查询失败。

[注册中心](world-registry.test.ts)覆盖空委员会与地址冲突。[调用头](abi.test.mjs)验证新增岗位服务与快照一致。
