# 注册程序实现

[共享天文公式](../../solar.rs)同时供注册中心与世界账本使用。历法仍由首次授权区块锚定，天气查询见[账本 v22](../../../../../docs/development/vara-v22-abi.md)。

负责代码与地址绑定、消息来源校验、首次授权及幂等重发。[sky.rs](sky.rs) 计算半球、当地日照和季节，只使用共享格号与首次授权时钟。[spatial.rs](spatial.rs) 仅将格号定位到逻辑分区，不授予写权限。业务执行和资产仍在 [Genesis](../../genesis/README.md)。测试随 [lib.rs](lib.rs) 维护。

[admission.rs](admission.rs)验证独立程序的代码、盐、程序地址和账本绑定，记录提名及撤销请求，实际生效高度以世界账本为准。
