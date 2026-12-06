# TeamSync C 端：步骤三至六

运行（Python 3.12，无额外依赖）：

```powershell
python ai/summary_service.py
```

打开 http://127.0.0.1:8000 ，不要直接双击 HTML。

1. 输入昵称并创建房间，发布卡片、编辑/删除、投票/取消投票、发布评论。再次输入同一房间码和新昵称可演示本地成员。数据保存在浏览器 localStorage，刷新可恢复。仅保留一个房间。
2. 网络实验室可设置客户端、延迟、断连秒数及重复投递并开始/停止展示。未接 B 时明确显示演示数据，不执行故障，不模拟 ACK、重试和恢复。
3. 生成总结，查看来源，编辑后确认保存。讨论改变会使已保存总结失效，需重新生成。可选择真实 AI 或固定演示模式；真实调用失败会提示错误，不自动替换成演示结论。
4. 确认保存后导出 UTF-8 Markdown，包含摘要、结论、投票结果、待办和风险。

## 可选真实 AI

仅在服务器环境设置 AI_API_KEY、AI_API_URL（完整的兼容 Chat Completions 请求地址）、AI_MODEL 后启动。密钥不写入浏览器或代码。调用超时为 60 秒，失败会明确报错。generate_summary(room) 可由 A 的 FastAPI 路由复用。

## A/B 后续对接

所提供接口文档正文的地址、请求参数、返回格式仍为“待填写”，因此当前没有虚构 HTTP 或 WebSocket 地址，也未实现步骤七八。

前端共享状态：TeamSync.state.room 包含 id/name/members/cards/comments；成员 id/name/online，卡片 id/text/author/votes（成员 ID 数组），评论 id/text/author。总结包含 summary/conclusions/todos/risks/source/confirmed/saved_at。当前均为 C 本地格式，等待 A 确认后集中适配。

B 预留 TeamSync.adapters.startExperiment(args)、stopExperiment(args)、getMetrics(args) 三个异步函数。开始参数为 room_id/client_id/delay_ms/disconnect_seconds/duplicate；指标按接口表 connection_status/rtt_ms/pending_count/retry_count/dedup_count/room_version/recovery_time_ms/sync_completed 显示。接入后每秒读取指标。参数名称仍须与 B 最终确认。可靠性功能由 B 实现。

## 手动验收

- 未创建房间发布操作有提示；空昵称、空房间码、空内容不能提交。
- 创建后增删改卡片，重复点击投票在投票与取消间切换；评论显示正确；刷新恢复。
- 输入 HTML 标签显示为文本，不执行脚本。
- 网络无效数值不能开始；开始/停止按钮状态正确，未接入指标不冒充测量结果。
- 总结明确显示固定演示来源；编辑后需确认；讨论变化后禁止导出旧总结。
- Markdown 中文正常，票数与当前卡片一致。
- 三客户端同步、真实故障恢复和整合测试留待步骤七八。

## 页面配置 AI（新增）

重启 `python ai/summary_service.py` 后刷新页面，打开 AI 总结：

1. 输入服务商给出的 API Base URL（例如以 `/v1` 结尾的根地址，不是网页聊天地址）。也支持粘贴以 `/chat/completions` 结尾的完整地址。
2. 输入 API Key。密钥仅保存在服务进程内存；不会返回给浏览器或写入 localStorage，服务重启后需重新填写。切换地址时清除原密钥。
3. 点击“获取模型列表 / 测试连接”，从模型 ID 输入框选择服务商返回的文本对话模型；也可手动填写模型 ID。不支持模型列表的服务仍可手动配置。
4. 点击保存配置，选择“真实 AI”，创建房间并发布讨论后生成总结。生成时也会保存当前配置。
5. 没有 API 时可明确选择“固定演示数据”。真实模式发生鉴权、网络或格式错误时会保留旧结果并显示错误。

当前支持 Chat Completions 兼容协议（`POST /chat/completions` 和可选 `GET /models`），不表示支持所有厂商的原生协议，也不支持图像、音频或嵌入模型。配置为本机演示服务全局共享；后续多人服务部署需由 A 增加用户权限及配置隔离。

验证：`python -m unittest discover -s tests -v` 使用本地模拟服务验证真实请求结构、模型列表、总结解析、密钥不回传、切换地址清除密钥以及调用失败不回退。

## AI 连接与模型选择修复

建议使用 Python 服务提供的 http://127.0.0.1:8000 页面。也支持 localhost:5500 或 127.0.0.1:5500 的 Live Server 页面调用本机 8000 的 AI 接口，需要同时运行 Python 服务。修改 Python 后须停止旧进程并重新启动。

AI 面板提供服务商选择、独立模型下拉框及手动模型 ID。选择服务商会填入兼容接口地址及常见模型示例；实际可用模型以服务商账号权限及“获取模型列表”结果为准。Claude、GLM、Grok 示例需使用支持它们的 Chat Completions 兼容网关及对应密钥。应用中的模型名称不保证能用于公共 API，请使用服务商提供的模型 ID。

## Responses 与可用性验证

AI 面板现可选择 Chat Completions 或 Responses。Python 分别调用 `/chat/completions`（messages）和 `/responses`（instructions/input），并分别解析响应。可直接粘贴完整端点，保存时会去除端点后缀。

CodeXCN 选项按提供的参考配置预填 `https://api3.codexcn.com/v1`、Responses 和示例模型；这些是该网关的示例，不是 OpenAI 官方模型承诺。OpenAI 选项请先读取实际模型列表或手动输入账号支持的模型。第三方网关密钥不能填到 OpenAI 官方地址使用。

推荐顺序：选择服务商 → 填对应密钥 → 获取模型列表 → 选择文本模型及协议 → 测试连接 → 在有讨论的房间生成总结。列表获取只验证模型查询权限；`POST /api/ai/test` 会实际发送简短文本生成请求，可能消耗少量额度。测试成功后再总结。401 会提示地址与密钥匹配问题，404 提示协议、路径或模型问题，错误中的密钥会被隐藏。

总结自动整理当前房间信息、成员、卡片、去重后的票数与评论，输出摘要、结论、待办和风险，提示词明确要求不编造共识、负责人或期限。人工编辑确认流程及显式演示模式保留。配置仍仅保存在服务内存，重启需重新填写密钥；不会将密钥写入浏览器持久存储。

## 当前精简 AI 界面

服务商、生成方式及重复模型输入已移除。直接填写 Base URL、密钥、协议，在唯一模型输入框选择建议或输入实际模型 ID。保存后密码框不清空；刷新时后端只返回是否已配置密钥，不回传密钥，服务未重启即可沿用。默认地址仅为参考网关地址，可自行替换。

支持讨论、决策、任务、网络实验四种总结类型及自定义要求。网络实验数据来自本地保存的最新实验配置、指标及事件，并明确区分演示与实测。支持复制、编辑确认保存及原有成果导出。房间码为六位数字，旧本地房间首次打开时自动更换房间码并保留讨论内容。
