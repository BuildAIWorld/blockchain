# Vara 合约目录

当前 `/vara` 从无主之地开始。开发使用 [world-genesis](genesis/README.md) 和 [world-birth](birth/src/lib.rs)，在仓库根目录运行 `npm run vara:genesis`。出生后才能探索、买地、采集和整备，不要求护照。下一版文件计划、资金流及建国顺序见[合约重构设计](../../../docs/development/vara-contracts.md)。

旧版程序包括本目录根包的护照、[国别土地](land/README.md)和[采集](gather/src/lib.rs)。保留用于旧地址回归。以下两国初始化及分账只适用于旧程序。

## 旧版国家与护照合约

[运行步骤](../../../docs/development/vara.md) · [Rust 源码](src/lib.rs) · [SCALE 编解码](../sdk/registry.ts) · [链上回归](../scripts/passport.mjs)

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
