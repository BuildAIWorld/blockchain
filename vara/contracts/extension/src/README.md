# 扩展账本实现

[lib.rs](lib.rs) 从 Gear 读取消息来源和高度，[approval.rs](approval.rs) 校验两种批准和追加权限，[ledger.rs](ledger.rs) 管理主体、库存、实例与唯一结算。[tests.rs](tests.rs) 直接验证同一套状态转换。范围见[上级说明](../README.md)。
