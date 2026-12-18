# Vara 国家与护照合约

[运行步骤](../../../docs/development/vara.md) · [Rust 源码](src/lib.rs) · [SCALE 编解码](../sdk/registry.ts) · [链上回归](../scripts/passport.mjs)

这是本机 Gear 2.2.1 上的 Rust / Sails 2 合约。两国在构造时一次初始化。DEV 中由 Alice 部署，Bob 与 Charlie 分别代表 Aurora 和 Solara 的国库，Dave 代表项目运营。公开开发账户只用于本机测试。

| 调用 | 含义 |
| --- | --- |
| `Country(country)` | 读取国家名称、货币代号、两个收款地址、原生币价格和国库份额。0 为 Aurora，1 为 Solara |
| `Buy(country, name, avatar, bio)` | 以消息发送者为持有人，付 10 TVARA 签发护照，8 TVARA 转入所属国国库，2 TVARA 转入运营账户。拒绝时序号为 0，退回附带款项，网络费另计 |
| `Passport(country, owner)` | 读取国家内序号、链上签发时间（毫秒）、昵称、头像索引和简介 |
| `OwnerOf(country, serial)` | 按国家和序号反查持有人。没有转让、修改和销毁入口 |

护照是本合约登记的不可转让唯一凭证。完整标识包含网络、合约、国家和序号。尚未适配第三方钱包的通用 NFT 列表。每国独立记录公开资料，登录用的 World ID 不参与链上授权。昵称为 1–32 个 Unicode 字符，首尾不能留空白。头像索引为 0–3，简介最多 160 个字符，均禁止控制字符。

在仓库根目录执行 `npm run vara:contract` 运行 Rust 测试、构建 Wasm 并由 [Sails 元数据](examples/headers.rs)生成 SDK 调用头。部署脚本按字节码和固定盐推导本地程序地址，校验国库及运营账户后更新 [DEV 地址](../sdk/deployment.ts)。相同构建会复用已有合约。更换字节码会得到新地址，旧合约和已签发记录仍留在原链上，不会自动迁移。

国家代币尚未发行。[独立土地合约](land/README.md) 在登记时向此合约查询护照，负责地块、资源配额、探索权限和结算。
