# 区块链仓库

## 共享文档只读本地副本

遇到 https://github.com/BuildAIWorld/docs 及其文件、目录链接，直接读本机 docs，不请求 GitHub 网页、API 或远程 raw 文件，不要自动 clone、fetch、pull。以下路径从仓库根计算，不从当前文件或 shell 子目录计算。

从 blockchain 仓根向上一级再进入 docs/。 文档根为 ../docs，先定位 ../docs/README.md。

- 仓库首页读取文档根 README.md。去掉链接中的 /blob/main/、/tree/main/ 或 /raw/main/，把余下的相对路径接到文档根。目录读其 README.md。查询参数不属于路径，# 后是标题锚点。URL 解码后不得越出文档根。
- 例如 https://github.com/BuildAIWorld/docs/blob/main/development/packages/README.md#pkg-0001-公共分发 对应 ../docs/development/packages/README.md，在文件内找 PKG-0001。main 引用以本地工作树为准，包括尚未提交的修订。
- 固定提交、标签或特定分支使用本地 git -C <文档根> show <版本>:<相对路径>，不要切换共享工作树。缺少检出、版本或文件时说明缺失的本地路径并询问，不要自行改读远程或替换版本。公共包的独立安装、构建和测试不依赖私有文档。

先读 [本仓职责](README.md)、目标路径各级 README 和[共享文档](https://github.com/BuildAIWorld/docs)。本地文档位于同级 docs。联合工作区同时遵守父目录 AGENTS.md。先核对工作区、暂存区和目标差异，列明路径、职责与验证方式。禁止覆盖、暂存或提交其他会话的改动。

- 需求、设计与变更先写到共享文档，用户确认后实施。新增项目目录须先说明具体路径、必要性与 README 覆盖方式并单独确认。未决想法留在共享文档 notes。同步模块技术说明、共享看板和验证证据。
- 链实现、合约、财务治理、SDK 和专项测试归本仓。共享协议只消费锁定的分发包。禁止提交密钥或本地节点数据。发布与升级遵守本仓 README，禁止未经授权的签名、部署和重置。
- 执行 npm test 和 git diff --check。涉及协议时显式核对文档及五个程序摘要。不得以重写快照替代评审。仅在用户要求时提交和推送。
