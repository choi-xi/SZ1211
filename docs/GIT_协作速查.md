# Git 协作速查（SZ1211 小组用）

> 这是**操作手册**：具体怎么按键盘。规定本身在 `README.md` 第 4 节「Git 基本协作规定」，两份不冲突，冲突时以 README 为准。
> 读者假设：会 commit，但没和别人并行改过同一个仓库。

---

## 0. 三句话心智模型

1. **`main` 是唯一真相**，里面任何时候都应该是「能跑起来」的版本。谁都不要直接往 main 提交。
2. **你的分支是你的工作台**，在上面怎么折腾都不会影响别人。搞砸了直接删掉重开。
3. **PR 不是形式**，它是「我要合进去了，你们看一眼」的对话窗口，也是你唯一被别人看到改动的地方。

三条推论：动手前先同步 main；一次只做一件事；合进去之后再开下一个分支。

---

## 1. 每天开工：先同步，再动手

```bash
git switch main          # 回到主线
git pull                 # 拉最新，此时 main 是最新的
git switch -c feat/6-agent-step2   # 从最新 main 开新分支
```

如果你手上已经有一个旧分支，要先把它接上最新 main：

```bash
git switch main && git pull
git switch 你的分支
git merge main           # 把 main 的新东西并进你的分支
```

**用 `merge` 而不是 `rebase`**：merge 不重写历史，冲突只需解决一次；rebase 会改写提交，新手容易把别人的提交搞丢，而 README 明确禁止改历史。

---

## 2. 干活期间：小步提交

```bash
git status                        # 随时看：哪些改了、哪些被暂存
git diff                          # 看具体改了什么（比 status 详细）
git add engine/agent/tools.py     # 只加你这次想提交的文件
git commit -m "feat(6号): 工具表补 transition_matrix"
```

- **不要 `git add .`**。这个仓库有 `.env`、`runs/`、`outputs/`，一个 `add .` 就可能把密钥或几百 MB 产物塞进去。
- 一次改动一个主题。改了两件不相干的事，就分两次 commit。
- commit message 用你们的既有格式：`feat(2号): 时间轴支持拖动`、`fix(1号): 修正热点阈值`。

---

## 3. 推送与开 PR

```bash
git push -u origin feat/6-agent-step2    # -u 只需第一次，之后直接 git push
```

然后打开 https://github.com/choi-xi/SZ1211 ，顶部出现 **Compare & pull request**：

- base 选 `main`，compare 选你的分支
- 标题：`feat(6号): 一句话说清改了什么`
- 描述写四件事（照抄这个模板）：

```markdown
## 改了什么
- 新增 engine/agent/adapter.py 的 /api/agent/* 三个接口
- server.py 加 6 行挂钩

## 会影响谁
- 2 号：server.py 的 GET/POST 分支末尾各加一段，未动原有路由
- 4 号：暂不受影响

## 怎么验证
python engine/agent/smoke_test.py   → 全 PASS
python tests/acceptance_api.py      → TOTAL: PASS

## 需要谁确认
- 1 号：metrics 的单位口径
- 2 号：接口字段命名
```

**PR 越小越好**：一个 PR 改 200 行，队友十分钟能看完；改 2000 行，就没人看了，最后变成「你自己说的算」，这不是协作。

---

## 4. 合并之后：收尾，否则下次必冲突

GitHub 上点 **Merge pull request** → **Delete branch**（删的是远端分支，安全）。

本地收尾：

```bash
git switch main
git pull                          # 把刚合并的内容拉下来
git branch -d feat/6-agent-step2  # 删本地分支（已合并才能 -d）
```

然后开下一个分支前，回到第 1 节重新 pull。

---

## 5. 冲突：最让你害怕、其实最简单的一步

冲突不是错误，是「同一文件的同一处，两个人改了不同内容，Git 不敢替你决定」。

```bash
git switch main && git pull
git switch 你的分支
git merge main
# 输出：CONFLICT (content): Merge conflict in engine/server.py
```

处理三步：

1. `git status` 看哪些文件标了 `both modified`
2. 打开文件，会看到标记：

```
<<<<<<< HEAD
你分支里的内容
=======
main 里的内容
>>>>>>> main
```

   **保留正确的那份（或把两者合并），把 `<<<<<<<`、`=======`、`>>>>>>>` 三行标记全部删掉。** 用 VS Code 的「Accept Current / Accept Incoming / Accept Both」按钮更快。

3. 收尾：

```bash
git add engine/server.py
git commit                    # merge 冲突用默认信息即可
git push
```

**铁律**：冲突时**先问对方这段是干什么的，再决定删哪边**。凭感觉删掉队友的逻辑，是最常见的翻车方式。拿不准就先在群里说「我这边 server.py 和你冲突了，你这段是给哪个页面用的」。

---

## 6. 这个仓库特有的 6 个坑

| # | 坑 | 做法 |
|---|---|---|
| 1 | **数据不能进 git**。`深圳数据.rar` 是 1.2 GB，GitHub 单文件上限 100 MB，塞进去之后清理历史非常痛苦 | 数据走网盘 / 交付包；仓库只放处理后的小文件 |
| 2 | **密钥不能进 git**。`agent_min/.env` 里有 DeepSeek key | `.gitignore` 已覆盖 `.env` 和 `.env.*`；仍要养成 `git add 具体文件` 的习惯 |
| 3 | **`server.py`、`README.md` 是多人热点**，谁都想改 | 改动尽量小、尽早开 PR；不要在自己分支上憋一周再合 |
| 4 | **运行产物不是代码** `runs/`、`outputs/`、`.server.pid` | 已在 `.gitignore`，别手动 `-f` 强加 |
| 5 | **中文路径**在命令行会显示成 `\346\267\261...` 八进制 | 执行一次 `git config --global core.quotepath false`，中文就正常显示 |
| 6 | **换行符**：本机 `core.autocrlf=true`，有人若设成 `false`，同一文件会整篇 diff | 建议团队加一个 `.gitattributes`：`* text=auto eol=lf` 加 `*.bat text eol=crlf`。**这是团队决定，不是一个人能定的**，先提出来 |

---

## 6.1 下载的 ZIP 不能当仓库用

| 你手上的东西 | 有 `.git` 吗 | 能提交吗 |
|---|---|---|
| GitHub 上点 **Download ZIP** 解压的文件夹（名字常带 `-main`） | 没有 | 不能，只能看 |
| `git clone` 出来的文件夹 | 有 | 能，这才是工作副本 |

- **已经 clone 过，就不要再动 ZIP**。更不要把它里面的文件粘回克隆目录：ZIP 是某一时刻的快照，粘回去等于用旧文件覆盖队友后来的修改，而且 `git status` 会把这件事显示成「你改了那个文件」，让人以为是你改的。
- 判断方法：在文件夹里 `ls -a`，看到 `.git` 才是仓库。
- 同一台电脑上有多个 `index.html` 互不影响：浏览器访问的是**某个端口后面的服务**，不是磁盘上的某个文件。本仓库的 `engine/server.py` 把 `web/` 当作根目录，所以 `http://127.0.0.1:8011/index.html` 一定返回 `SZ1211/web/index.html`；`agent_min/server.py` 把 `../demo` 当作根目录，同样是 `/index.html` 却返回另一个文件。

## 6.2 为什么 `git status` 干净，`diff` 却说整仓库都不同

本机 `core.autocrlf=true`：**工作区是 CRLF，仓库里存 LF**。

- `diff`、文件管理器、比较工具都逐字节比 → 显示「不同」；
- `git` 会先把行尾正常化再比 → `git status` 是空的。

实测：ZIP 快照与克隆目录用 `diff -rq` 比对有上百个文件 "differ"；加上 `--strip-trailing-cr` 后全部相同。

**结论：判断「我有没有改动」，只认 `git status` 和 `git diff`，不要用别的工具比文件。**

## 7. 减少冲突的根本办法：按目录分所有权

6 个人改同一个仓库，冲突多少取决于**目录划分**，不取决于沟通多努力。建议一人一个地盘：

| 人 | 地盘 | 说明 |
|---|---|---|
| 1 号 | `data/group_results/composite/`、`integration/` | 综合成果与联调文档 |
| 2 号 | `web/`、`engine/research.py`、`engine/history_tools.py`、`engine/advanced_research.py` | 前端与历史工具 |
| 3/4/5 号 | `data/group_results/{commercial,office,residential}/` | 各自租金成果，互不重叠 |
| 6 号 | `engine/agent/`、`engine/server.py` 的 `/api/agent` 段 | 主 Agent 与接口 |

规则：**动别人的目录，先在群里说一声，或者开一个只改那一处的 PR**。`engine/server.py` 归 6 号维护，但任何人要加接口都得改它，所以 6 号必须做到「只加不改、集中合并」。

---

## 8. 权限与仓库设置（组长 choi-xi 该做的三件事）

1. **加人**：Settings → Collaborators → 邀请 5 位成员（Write 权限）。
2. **保护 main**：Settings → Branches → 加规则保护 `main`：禁止直接 push、要求 PR、可选要求 1 个 approve。这样「有人直接推 main 把平台搞崩」就不会发生。
3. **开 Issues**：把「1 号交付 6 个文件」「3/4/5 号交付 clean.csv」这类事写成 issue，PR 里写 `closes #3`，进度一眼可见。

---

## 9. 出事了怎么救（按严重程度）

| 情况 | 命令 | 说明 |
|---|---|---|
| 提交信息写错了，还没 push | `git commit --amend -m "新信息"` | 只改最后一条 |
| 多提交了文件，还没 push | `git reset --soft HEAD~1` | 撤销提交，改动留在工作区 |
| 暂存错了文件 | `git restore --staged 文件` | 只取消暂存，不改内容 |
| 已经 push 了，想撤销某个提交 | `git revert <commit>` | 生成一个反向提交，**不改历史**，可以安全 push |
| 分支彻底乱了 | `git switch main; git branch -D 坏分支; git switch -c 新分支` | 只要改动已提交过就能找回；没提交的改动会丢 |
| 不小心 commit 了大文件 | 别 push！先 `git reset --soft HEAD~1`，把它加进 `.gitignore` | 一旦 push 出去，清理历史要给所有人添麻烦 |

**绝对不要做**：`git push --force`、`git reset --hard` 后再 push、`git rebase` 已经 push 的分支。这三件事会覆盖别人的工作。

---

## 10. 一页流程图

```
pull main ──► 开分支 ──► 小步 commit ──► push ──► 开 PR
   ▲                                                 │
   │                                                 ▼
   └──── 合并后 pull、删分支 ◄── 队友 review / 改 ──┘
                              （冲突就 merge main 解决）
```

记住一句话：**每次动手前 pull，每次动手后 PR。**
