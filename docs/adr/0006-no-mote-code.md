# ADR-0006 不复制原型 server/ 代码，创作工作台移出 MVP

- 状态：已接受
- 日期：2026-12-17
- 决策者：用户、架构师、法务（待签字）
- 关联：[总体架构](../architecture/ARCHITECTURE.md) §7.2；原型 `NOTICE`

## 背景

原型 `server/` 基于 hughedward/openCreator（Mote）二次开发，原项目**未声明开源许可证**，依著作权法默认保留所有权利。`desktop/` 基于 Eigent（Apache-2.0），可复用但有 NOTICE/商标义务。用户已拍板创作工作台移出 MVP。

## 选项

| 选项 | 优点 | 代价 |
| --- | --- | --- |
| A. 直接复用 server/ | 省开发 | 侵权风险；无法商用/分发 |
| B. 取得书面授权后复用 | 保留功能 | 谈判不确定；授权范围/素材需清理 |
| C. 移除并重写 | 法律风险最低；聚焦校园 | 少一个功能域 |

## 结论

选 **C**：MVP 移除创作工作台；B 作为后续并行事项，授权落地前 `server/` 不进入新仓库。

补充：

- 新仓库新建 git 历史，不导入原型历史、不做 subtree merge。
- 原型仅作阅读参考；新代码 clean-room，保留设计记录与人员隔离证据。
- 不使用 Eigent/Mote 的名称、Logo、截图、字体、插画、图标等素材。
- 依赖许可门禁：允许 MIT/Apache-2.0/BSD/ISC/PSF/PostgreSQL；拒绝 GPL/AGPL/SSPL/RSALv2；Redis 用 Valkey 8 或 ≤7.2.4。
- CI 生成 SBOM，发布前做代码相似度抽查。

## 影响

- MVP 少一个功能域；若业务坚持，需等待授权或独立重写。
- 需要法务出具书面许可结论；新项目采用专有许可（`LicenseRef-Proprietary`）。
- `packages/contracts` 是否以 Apache-2.0 开放，需法务确认。

## 验证

- 新仓库无原型 git 历史与 `server/` 目录。
- SCA 无拒绝列表依赖；SBOM 随发布归档。
- 法务签署许可清单；代码相似度抽查通过。
