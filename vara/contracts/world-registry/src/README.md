# 注册程序实现

[governance.rs](governance.rs)实现可选治理章程、独立换签、质押表决、提案摘要和产出范围的继任登记。手续费、质押及玩家库存均不由它管理。[v25 接口](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v25-abi.md)

[Offices](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v26-abi.md)在 governance.rs 管理 G1 和技术单席，TransferReview 只发起技术提案。公示 6 个 Gear 块（约 18 秒），自批准起 100 块（约 5 分钟）截止。每岗限一份有效提案。同一地址跨岗冲突时首个生效，其余作废。测试覆盖过期、撤销、交付保护、空委员、两席审批和旧授权失效。

[共享天文公式](../../solar.rs)同时供注册中心与世界账本使用。历法仍由首次授权区块锚定，天气查询见[账本 v22](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v22-abi.md)。

负责代码与地址绑定、消息来源校验、首次授权及幂等重发。[sky.rs](sky.rs) 计算半球、当地日照和季节，只使用共享格号与首次授权时钟。[spatial.rs](spatial.rs) 仅将格号定位到逻辑分区，不授予写权限。业务执行和资产仍在 [Genesis](../../genesis/README.md)。测试随 [lib.rs](lib.rs) 维护。

[admission.rs](admission.rs)验证独立程序的代码、盐、程序地址和账本绑定，记录提名及撤销请求，实际生效高度以世界账本为准。
