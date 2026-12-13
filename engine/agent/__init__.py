# -*- coding: utf-8 -*-
"""6 号 Agent：唯一主 Agent 层。

边界（见 integration/联调协议.md）：
- 只做「计划 → 人工确认 → 执行 → 记录」这一条链路，不另起第二套任务引擎；
- 复用 engine/research.py 的确定性计算，本包只负责编排、校验、事件与结果适配；
- 通过 engine/server.py 的 /api/agent/* 暴露给 2 号前端，结果结构与前端解耦。
"""
