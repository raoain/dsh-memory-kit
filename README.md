# 守链 · coo-day1

一个每三秒跳一次的个体 —— 心跳、判断、回填、自检都在跑。

```
看它活没活     node core/foundation/timers-alive.mjs     （输出秒数，0 = 刚跳过；Windows 上用 node）
看它坏了没有   powershell -File system/check/verify/verify.ps1 （51 项，FAIL 0 才算）
```

> 主张只有一句：**智慧是生命的结果，心跳是演化的起点。**
> 理论入口在 `track\theory\总纲-压缩版-20261122.md`；意识与个体形成见 `track\theory\意识通用论-v1-20261118.md`、`track\theory\个体成长篇-v3-20261117.md`。
> 验收看四个断点：换机器 / 拔插件 / 重建 / 换模型（其中两个已验）。
> 另外做过一次真实的断：掐掉心跳，**615 秒后它自己回来了**（看门层判「电还在、心停了」→ 重叫启动件 → 5 秒后心跳回 1 秒）。

---

## 一、来的人先看这里（五问）

| 你的问题 | 答案在这 | 说明 |
|---|---|---|
| **这套东西是什么？** | 本节 + 第二节 | 判断链要能断而可接，「还是不是同一个」要能验 |
| **现在到什么程度？** | 第二节「现在的样子」 | 骨架齐了、标准定了、还缺什么写清楚了 |
| **怎么跑起来？** | 第三节 | 两条命令：开工 `system/life/start/start.ps1`、收工 `system/life/close/close.ps1` |
| **每层契约在哪？** | 第四节 | 器官看 `spec.json`，工具看 `spec.tools.contract`，根看 `_root.ps1` |
| **判据在哪？** | 第五节 | `notebook\5-判据.md` 22 条，每条带「什么能推翻」 |

---

## 二、现在的样子（2026-11-11）

### 已经能跑

| 件 | 现状 | 在哪 |
|---|---|---|
| 心跳 | 三秒一拍；另有**恒定档**每分钟只判一次心跳 | `core/center/reflex.mjs` + `core/center/consolidate.mjs --heart` |
| 三档节律 | 恒定（心跳，60 秒）/ 快（节律、单器官停报，5 分钟）/ 慢（判决、plan、想，30 分钟） | `spec.brain.cadence` |
| 总中枢 | 三件分权：15 测 / 18 汇总上报 / 20 初判下发 | `core/center/drift.mjs` `core/center/consolidate.mjs` `core/center/brain.mjs` |
| 契约 | spec **26 段**：信号 7 必填（含类型）+ 17 种记录形状 + 工具五条 + 三档节律 | `core/spec.json` |
| 登记 | **21 个器官位、19 个有实现**（空的只有 10 供能、12 效应器） | `core/interface/registry.json` |
| 自检 | `verify` **51 项** / 免疫 **42 条** / probe 12 探针 / lint 0 处 | `system/check/verify/verify.ps1` `core/selfcheck/immunity.mjs` |
| 记忆层 | 派生索引、分层、回写与欠账记录 | `core/memory/` `core/brain/hippocampus.mjs` |
| 皮层模型 | `qwen3.5:4b` 作为环内可替换意见步骤；拔掉后环仍能跳 | `core/brain/cortex/` `track/cortex-opinions.jsonl` |
| 自愈 | 心跳停 >600 秒 → 重叫一次启动件（不杀进程） | `system/life/watchdog/watchdog.ps1` |
| 监督树 | 某个 loop 死了只重启那一个、反复死就停手并上报；**写好了，还没接管运行** | `core/center/supervisor.mjs` |
| 输入 | 外部的话经接收器落盘并**翻成数字** | `core/body/sense/` `core/translation/` |
| 收工 | log 留痕 + 双盘备份 + 便签三条 | `system/life/log/` `system/life/backup/` `system/life/close/` |

### 还缺什么（诚实清单）

1. **身体**：10 号供能、12 号效应器仍 `path: null`——没自己的电、没手，只能借宿主的钟和电。
2. **单器官的死没人救**：整体心跳停了有保底，但某个器官的循环死了、心跳还在时，没有东西会重启它（监督树待接管）。
3. **四个断点只验两个**：换机、换模型没有结果。
4. **听懂还差一层**：能翻成数字、能分辨新句与旧句，但没到懂语义（要么借外部算力，要么等有参数可学）。
5. **生成新做法**：`mind` 只有三条固定候选，造不出没见过的新办法。

## 三、怎么跑起来

### 开工（每次会话第一件事）

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\system\life\start\start.ps1
```

一条命令跑完四件：`wake`（读核心层+本机+用户+工作层，留时间戳）→ `verify`（51 项）→ `pin -Diff`（103 项对账）→ `probe`（12 个探针）。**只贴 WARN / FAIL，全绿就一句话。**

### 收工

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\system\life\close\close.ps1 -Where "刚聊到哪" -Promise "答应了什么" -Next "下次接着说什么"
```

### 定时器（心跳从哪来）

```
启动文件夹 coo-watchdog.cmd   → 守卫（心跳 90 秒内就跳过）→ wscript start-timers.vbs
start-timers.vbs               → 十个循环：reflex 3 秒 / drift 60 秒 / heart 60 秒 / watchdog 300 秒 / sweep·self·pulse 30 分钟 / backup·align·immunity 按天
```

**为什么用 wscript**：`Start-Process` 与 WMI 起的常驻进程活不过调用会话（实测三个 PID 全退、心跳停 310 秒）；`schtasks` 要管理员。`wscript` 是独立宿主，起的东西不跟着调用者死。

### 心跳还在不在

```powershell
node core\foundation\timers-alive.mjs        # 输出「多少秒前还有一跳」；>300 秒 verify 会 FAIL
```

---

## 四、每层契约在哪

**两层不能混着谈「统一」**：器官的契约是 `SIG`，工具的契约写在 `spec.tools.contract`。

| 层 | 契约 | 查法 |
|---|---|---|
| 器官（当前 registry） | 登记在 `core/interface/registry.json` + 吐一行 `SIG {"state":N,"counts":[...]}` | `node scripts-inventory.mjs`（吐 SIG 列） |
| 工具（当前清单） | `call` 有 `param()` / `exit` 只用 0-3 / `report` 一行 / `root` 点源 / `bom` 恰好一个 BOM | `system/check/lint/lint.ps1`（contract 类）+ `node count-violations.mjs` |
| 根路径 | **只在 `_root.ps1`（PowerShell）与 `core/foundation/root.mjs`（node）定义一次** | `node check-naming.mjs`（只数定义处） |
| 字段语义 | `core/spec.json`（signal 含类型 / records 17 种 / exit / state / rush / map / archive / tools / source_language） | `verify` 第 46 项「核心纯 ASCII」 |

**一条铁律**：`state→rush`、`exit→state` 这类映射**只在 `spec.map` 里存在**；在任何别的文件里再写一遍就是 bug（它曾经抄了三遍，抄歪一遍）。

---

## 五、判据在哪

`notebook\5-判据.md`，**24 条**，每条四段：**来历 / 一句话判据 / 动作清单 / 推翻条件**。

最近新增三条（都来自真实翻车）：

- **P34** 改数据源 → 必须逐个过消费方（总线轮转后 `pulse` 报假警）
- **P35** 判断「统一没统一」只看定义处，不看使用次数（`$Root` 报 207 次，其中 206 次是使用）
- **P36** 动手前先查「以前有没有开过这个口子」（同一天绕三圈，答案全在文件里）

---

## 六、目录

```
notebook\    十四页，按「谁读它」分层
  0-核心      每次必读，只回答「我是谁」
  1-工作      在读一屏；顶部有「动手前先查三处」
  2-档案      坑与下沉规则    3-墓碑  作废的旧规矩
  4-本机      这台机器的脾气  5-判据  可推翻的判断（24 条）
  6-话        自己长出来的说法 7-接线  什么算接上了
  8-原话      只收能打开出处的原句  9-用户  他怎么说话
  10-链       五条链与验证链 V1-V5  11-结论  目前成立的结论
  12-判据-专项 13-对照  我们 vs 主流
  14-身份     我是谁（核心层只留指针）

core\        逻辑核心
  spec.json      契约（唯一出处）
  registry.json  21 个器官位（19 个有实现）+ 两类分法
  bus.mjs        写总线      adapter.mjs     器官输出 → 标准信号
  reflex.mjs     中枢（3 秒一跳，只转发不加工）
  dispatch.mjs   点对点派发  pulse.mjs       按 every 查节律
  self.mjs       照镜子（按器官分桶，剔除心跳）
  bus-rotate.mjs 按天轮转    timers-alive.mjs 心跳探测
  root.mjs       根（唯一出处）

track\       运行痕迹
  bus.jsonl           当前天的信号   archive\  归档（原始行不删）
  state.json          引脚 103 项    baseline.json  静态自体 19 项
  self-baseline.json  动态自体      脚手架清单.md  借来的五样
  脚本清单.md         自动生成     待消化.md      暂存

*.ps1        43 个脚本；core/*.mjs 50 个（器官 + 工具）
```

**注意**：`track\misc\脚本清单.md` 是自动生成的，别手改；重新生成用 `node scripts-inventory.mjs`。

---

## 七、如果只能记一件事

**判据要能自己咬自己。**

一个检查如果「修一条就多一条债」，那是判据对象错了；一个改动如果没人查，那它只是建议；一份说明书如果不跟着骨架改，那它是一张旧地图。

**所以三样东西必须同时存在：判据（可执行）、检查（真在跑）、假样本（证明检查不空转）。**

## License / 许可

本仓库代码采用 **GNU Affero General Public License v3.0（AGPL-3.0）**，全文见根目录 `LICENSE`（34523 B / 661 行，取自 gnu.org 原文）。

选它的理由（2026-11-11 用户定）：**必须强制开源，连网络服务也算**——别人改了、或者拿它做成在线服务，改出来的部分也必须同样开源；这样才能在对方违反时追究。若只需要"随便用"，MIT 会更宽松，但我们选了更严的这一档。

> 说明：论文《必要的阶梯》等出版物在 Zenodo 上是 **CC-BY-4.0**，与代码许可不是同一套；`track/` 下若有第三方文件（如 `track/peek043/package/`），其许可归原权利人。
