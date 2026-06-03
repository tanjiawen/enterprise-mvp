---
name: startup
description: >
  初始化或检查 enterprise-mvp 环境。
  当启动新会话、重启服务或验证 proxy 是否运行时使用。
documentation-only: true
---

# Startup

## 版本

版本存储在项目根目录的 `VERSION` 文件中。由系统自动管理，请勿手动编辑。

**自动递增规则**：
- 每次 `./start.sh` → patch+1（如 0.1.0 → 0.1.1）
- 每次 `git commit` → patch+1（通过 pre-commit hook）
- 手动编辑：仅在发布新周期时使用（major/minor bump）

```
SKILL_ROOT/../../VERSION   →  当前版本
```

## 路径

以下路径均相对于 skill 目录。
`../..` = enterprise-mvp 项目根目录。

## 快速检查

```bash
curl -s http://127.0.0.1:3047/health
```

若返回 `{"overall":"ok"}` → proxy 正在运行。

## 启动 proxy

```bash
cd ../../proxy
screen -dmS enterprise-mvp-proxy bash -c 'exec node --import tsx/esm server.ts >> /tmp/enterprise-mvp-proxy.log 2>&1'
sleep 3
curl -s http://127.0.0.1:3047/health
```

## 关闭 proxy

```bash
lsof -ti:3047 | xargs kill
```

## 一键启动（proxy + agent）

```bash
cd ../../ && ./start.sh
```
