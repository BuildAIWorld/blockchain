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

## 合约更新顺序

按[发布顺序](../docs/requirements/technical/README.md#合约与客户端发布顺序)执行。先更新 docs 并经用户确认，再改 blockchain 合约，测试通过后部署到目标链并在 GitHub 发布对应版本。两项完成后才改 SDK，验证通过后发布到 npm。确认新包可安装后，Web 与 Council 才分别更新依赖，按接口或语义变化适配。上一步未通过不得提前进入下一步。签名、部署、推送和发布须有明确授权。

同仓合约与对外 SDK 分阶段修改。合约测试与部署所需的生成件应独立验证。核对链上程序、代码摘要、ABI 与 GitHub 提交一致后再适配 SDK。用独立样例验证玩家、治理入口、导出类型和兼容范围，发布后复验注册表安装。不得提前改前端联调。

每条链只维护一个版本化 SDK 包。Web 使用 /game，Council 使用 /council，world-node 后续使用 /node。三个入口按同一版本发布，各消费仓独立锁定、升级与验收，未迁移的节点保留原归档。

## 业务 SDK 与素材发布顺序

遵循[同仓分发规则](../docs/requirements/technical/resource-packs.md#业务-sdk-分发)。packages 只管理 protocol、game-core 等公共基础库。blockchain/<链> 与 assets 各自维护实现及对外 SDK，分别锁定内容或合约版本、SDK 版本与兼容范围。禁止向基础库或应用搬运业务实现。

素材需求或格式变更先更新 docs 并确认。制作后校验授权、规范和摘要，预览最终字节、验收并发布版本化内容，保留可回退版本。兼容的动态纯数据只切换已审核清单，禁止执行投稿代码。内置模型、纹理代码或接口变化再更新 assets SDK，禁止将私人原件和组织投稿打入 npm。

两类 SDK 均须独立构建、测试、审包并在空项目验证安装及类型。经授权发布 npm，复验注册表包后受影响应用才能分别锁定版本、适配并回归。禁止新增兄弟源码、dist 或本地归档依赖。候选包只用于隔离验证，旧应用在迁移前保留原锁。发布、部署与推送单独授权。

## npm 自动发布

按 [OPS-0020](../docs/development/devops/README.md#ops-0020) 执行。发布标签须逐包获明确授权，只能指向 main 上已验证的提交。先演练 publish.yml，通过后再推送对应版本标签。只允许 GitHub 托管执行器的发布作业使用 npm OIDC。禁止长期令牌、自动升版和移动标签。版本冲突或回读失败须先核实注册表，不能直接重发。完成摘要与隔离安装复验后才可升级消费方。
