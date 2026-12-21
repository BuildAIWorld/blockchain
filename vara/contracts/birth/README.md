# 出生入口合约

接收出生签名并转发给绑定的世界账本。居民档案和出生地资格以 genesis 账本为准。

v13 与 v14 的 `New(world, entry, root, attest)` 固定账本、登记调用头、注册中心和确认调用头。只有预先绑定的注册中心能发出初代授权。授权前或范围、代次错误时拒绝出生并退回附款。转发时携带原发送者、消息 ID、报价条件和授权范围，最终以账本登记为准。详见[初代授权流程](../genesis/README.md#初代授权流程)。

v14 新增 [Selection 服务](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v14-abi.md)。原始版沿用 Born，选择已发布版本时调用 BornEdition。两个入口复用表单、附款和授权验证，世界账本收到时核对当前版本与摘要。合约不接收模型文件。

[上级目录](../README.md) · [开发约定](../../../AGENTS.md)
