# 世界账本实现

[mobility.rs](mobility.rs)维护居民位置、行程引用和逐步计价。[frontier.rs](frontier.rs)协调受理、到场校验和登记快照。[funds.rs](funds.rs)分别核算即时路费与竞探预付，[receipts.rs](receipts.rs)保留原订单引用和终态。[回归](travel_tests.rs)覆盖路径、并发、换钥、费率切换、过期和满轮。见 [v23 接口](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v23-abi.md)。

[climate.rs](climate.rs)只计算公开大气与可见地块的局地覆盖。前者不读取地形，后者与 SurfaceAt 共用可见性判断。按 [v22 规则](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v22-abi.md)在指定链快照重算，禁止用于变更地块或资源。

lib.rs 暴露服务，map.rs 组织状态，grid.rs 与 exploration.rs 校验开放范围并结算。[terrain.rs](terrain.rs) 固定创世选址、地表采样与天然储量扣减，向已揭晓格提供只读查询。只在此执行共识所需的验证和状态变更。链外寻路留在 game-core。

[上级目录](../README.md) · [开发约定](../../../../AGENTS.md)

[trade.rs](trade.rs)负责发行授权、库存托管和唯一签发记录。[identity.rs](identity.rs)将未结订单纳入居民交接冲突。独立工坊可重建工具归属，派生物余额和产出期次由工坊持有。

[atlas.rs](atlas.rs)提供分区揭晓位图和按轮次追加的付款键，不复制当前产权或库存。见[接口](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v24-abi.md)。

[身份单测](identity.rs)用 `include_str!` 读取 [abi.lock](../../../scripts/abi.lock) 中的 v15 固定向量。仅测试依赖该文件，生产合约不读文档。独立复制源码时保留 Vara 模块内的 scripts 目录。

末轮竞探由 [travel_tests.rs](travel_tests.rs) 验证固定输入下的跨区排序、有限名额与超时退款。合成容量仅用于本机单测，正式链随机性另验。

[atlas.rs](atlas.rs)的 atlas_scale_growth_per_chunk_and_closed_round 测量揭晓位图和轮次索引的 SCALE 增量。
