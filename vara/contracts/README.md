# Vara 合约目录

[基础合约分工](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/contract-domains.md)按服务划分游戏、项目治理和共用注册职责。岗位和审批仍在 world-registry，项目资金由原生代理管理。网页接入不得引入额外管理员。

[v25 受限治理](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v25-abi.md)把[居民质押](voting-bond/README.md)、[双轨审批](world-registry/README.md)、[工坊产出账本](workshop/README.md)和[主账本](genesis/README.md)分开。章程与创世清单、旧演练角色互斥。已登记世界没有补装章程的入口。

[v23 位置和到场登记](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v23-abi.md)采用同一账本下的两个服务。L0 约束实际位置、到场和资金守恒，L1 追加行程，L2 仅允许既有范围内的探索参数，L3 接管须保留完整历史，L4 新业务不能代签移动或揭晓。

[v22 环境服务](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v22-abi.md)在普通账本追加只读查询。注册中心与账本共用 [solar.rs](solar.rs) 的世界时间、坐标与太阳公式。更改此文件须回归两份程序及旧版日照向量。

[v13 接口快照](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v13-abi.md)列出三个程序的构造、查询与写入入口。[v14 追加服务](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v14-abi.md)、[v15 身份服务](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v15-abi.md)和 [v16 世界时钟](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v16-abi.md)保留旧调用头，构建时逐项检查。新增或更换合约时先核对[长期接口设计](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/foundations.md)。保留旧版本快照，不能以改写生成文件代替兼容性验证。

当前 `/vara` 从无主之地开始。开发使用 [world-genesis](genesis/README.md) 和 [world-birth](birth/src/lib.rs)，在仓库根目录运行 `npm run vara:genesis`。出生后才能探索、买地、采集和整备，不要求护照。

[v21 独立扩展账本](extension/README.md)仅用于隔离演练。L0 固定来源、编号、资源上限和守恒检查，L1 保留审批、签发、撤销和退出记录。L2 仅演练两个明确来源批准同一操作，L4 发行者只能按获批配方结算。没有 L3 继任权。详见[接口与限制](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v21-abi.md)。

## 创世规则分级

按[链上规则变更分级](../../README.md#规则变更分级)逐条记录。以下为新建 DEV v23 世界及隔离演练的能力，已部署的旧世界沿用各自的程序。新增规则时同时写明等级、谁能更改、合约如何拒绝越权和对应回归。

| 级别 | 规则及变更边界 | 当前实现和验证 |
| --- | --- | --- |
| L0 永久固定 | 世界起源、初代账本及出生入口、资产编号含义、资源预算、分账规则。任何钱包均无改写入口 | [注册中心](world-registry/src/lib.rs)和[模块绑定](binding.rs)固定初代权限。[资产及资金](genesis/README.md#资产与资金)由账本结算。未验证跨代继承 |
| L1 仅追加 | 模型编号、发布历史和出生事实随合法登记追加，转移只改控制关系。规则生效后保留历史 | [居民登记](genesis/src/residents.rs)和[规则历史](genesis/src/rules.rs)。在途订单、付款和产权状态可按业务流程变化 |
| L2 有界治理 | 允许演练治理授予或撤销目录发布权、调整列明的单价和时限，受理后的订单沿用原条款。应急权限仅限有时限的暂停 | [规则约束和回归](genesis/README.md#规则账本与订单快照)仅在隔离演练中开放变更。普通构建无治理或应急账户，正式投票尚未接入 |
| L3 受限升级 | 继任须经停写、核对、封存、单向授权，优先沿用原账本 | [注册中心](world-registry/README.md)仅激活全域初代。现有[归档演练](genesis/src/lifecycle.rs)没有授权下一代的能力 |
| L4 可扩展业务 | 城市、护照、动物、房屋、车辆等独立业务程序仅可使用明确授权的接口 | [工坊](workshop/README.md)仅在独立 DEV 演练接入。旧护照程序没有新账本的写权限 |

### 独立业务授权

[v20 准入和结算](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v20-abi.md)中，物品编号和库存守恒属于 L0，发行记录与已撤销的授权历史属于 L1。隔离治理可在 L2 指定发行程序、已发布类型、固定配方和该授权的发行上限，不能改写已签发物品。新增 L4 业务不能取得居民控制权、土地或其他发行号。v20 普通版只认固定创世清单，没有工坊授权。v25 的[治理服务](world-registry/src/governance.rs)在启用章程的隔离实例中分别核验技术和世界权限。

### 空间与物理原件

[v19 分区与地表](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v19-abi.md)为 L0。注册中心公开规范坐标和分区。账本按固定规则生成原貌，已揭晓格只追加一次。木材和矿石是两项独立有限预算。未来工程、生产和气候变化不覆盖原件。物理分片及隐藏地质输入尚未接入。

[v22 气候与短期覆盖](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v22-abi.md)沿用 L0 坐标与时钟，同一模型版本的计算规则固定。只读服务按需重算，不产生新产权或储量。普通世界与治理演练均无改天气入口。DEV 种子公开，尚未开放 L4 经济结算。

### 世界方向与时钟

[规范格号](coordinates.rs)供账本与注册程序共同使用。[WorldSky](world-registry/src/sky.rs) 固定世界方向、跨赤道行、时间原点与日年周期，属于 L0。[v18](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v18-clock.md) 每 560 块（约 28 分钟）推进一个游戏日，四季同速推进。首次授权后没有重置入口，任何账户都不能改写某个地区的时间或季节。按需查询不会改变工资、费用、交易截止高度或资源。验证入口为 `npm run registry:test -w @myaiworld/vara`。

### 居民身份的变更边界

[v15 居民身份](genesis/src/identity.rs)将世界、类别、发行域、永久编号的含义固定为 L0。出生事实和签收历史只追加，属于 L1。控制人可按交接流程变化，控制证明只能在限定版本、核验者、挑战和有效期内消费一次。项目方和应急钱包均无权重设持有人。回归入口为 `npm run identity:test -w @myaiworld/vara`。

### 当前目录限制

[v14 目录](genesis/src/catalog.rs)将[初始人物数量](identity_fee.rs)保留为 24。普通构建不绑定治理，不能授权发布者。演练版可在类别 1 顺延人物编号、追加素材摘要，或从类别 10 起分配新目录。旧 Born 只接受仍为原始版本的模型，新版本通过 BornEdition 显式确认。目录授权与资产发行分离，新增目录不改变[对象查询](genesis/src/protocol.rs)、物理属性或库存。

[目录回归模型](genesis/tests/p4/catalog.rs)中的地形物理映射和护照签发仍仅做离线验证。

## 旧版国家与护照合约

旧版程序包括本目录根包的护照、[国别土地](land/README.md)和[采集](gather/src/lib.rs)。保留用于旧地址回归。以下两国初始化及分账只适用于旧程序。

[运行步骤](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara.md) · [Rust 源码](src/lib.rs) · [SCALE 编解码](../sdk/registry.ts) · [链上回归](../scripts/passport.mjs)

这是本机 Gear 2.2.1 上的 Rust / Sails 2 合约。两国在构造时一次初始化。DEV 中由 Alice 部署，Bob 与 Charlie 分别代表 Aurora 和 Solara 的国库，Dave 代表项目运营。公开开发账户只用于本机测试。

| 调用 | 含义 |
| --- | --- |
| `Country(country)` | 读取国家名称、货币代号、两个收款地址、原生币价格和国库份额。0 为 Aurora，1 为 Solara |
| `Buy(country, name, avatar, bio)` | 以消息发送者为持有人，付 10 TVARA 签发护照，8 TVARA 转入所属国国库，2 TVARA 转入运营账户。拒绝时序号为 0，退回附带款项，网络费另计 |
| `Passport(country, owner)` | 读取国家内序号、链上签发时间（毫秒）、角色姓名、头像代号和签发留言 |
| `OwnerOf(country, serial)` | 按国家和序号反查持有人。没有转让、修改和销毁入口 |

护照是本合约登记的不可转让唯一凭证。完整标识包含网络、合约、国家和序号。尚未适配第三方钱包的通用 NFT 列表。每国独立记录公开资料，护照归属以合约登记的持有人地址为准。角色姓名为 1–32 个 Unicode 字符，首尾不能留空白。留言可空，最多 160 个字符。两个文本字段均禁止控制字符。头像代号为 `u8`（0–255）。合约不依赖前端可选列表、图片或护照样式。

[SDK](../sdk/passportCodes.ts) 按顺序拼接 UTF-8 域标记 `MyAIWorld/Passport/v1`、创世哈希和合约地址（各 32 字节）、国家代号（u8）及本国序号（u32 小端），计算 BLAKE2b-256 作为 Passport Hash。该指纹可由链上记录复算，不单独写入合约，也不随插画更新。验证归属仍需查询 `OwnerOf`。签发交易哈希另从最终确认区块查找，仅在签发区块中有唯一匹配的账户、程序、金额和购买负载时显示。

在仓库根目录执行 `npm run vara:contract` 运行 Rust 测试、构建 Wasm 并由 [Sails 元数据](examples/headers.rs)生成 SDK 调用头。部署脚本按字节码和固定盐推导本地程序地址，校验国库及运营账户后更新 [DEV 地址](../sdk/deployment.ts)。相同构建会复用已有合约。若节点已存在初代 DEV 签发程序，脚本优先保留该地址及其关联的土地与采集程序。更换字节码会得到新地址，旧合约和已签发记录仍留在原链上，不会自动迁移。

初代 DEV 的特殊编码仅适用于 SDK 中的 `legacyIssuer`，它只接受 0–3。对新头像或以 `@maw/1/` 开头的留言，SDK 将头像字段置为 3，在原留言前写入 10 字符的 `@maw/1/xx:`（xx 为两位小写十六进制代号）。读取时仅解一层，兼容启用前的记录保留全文。页面统一为前缀预留 10 字符。新合约直接写入完整代号，留言按原文保存。

国家代币尚未发行。[独立土地合约](land/README.md) 在登记时向此合约查询护照，负责地块、资源配额、探索权限和结算。

[v26](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v26-abi.md)只扩展注册中心的章程与岗位交接。财务依赖原生代理，玩家签收仍由主账本约束。可选章程不授予项目方重置资产的权限。
