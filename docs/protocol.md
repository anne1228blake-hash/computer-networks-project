# 接口契约草案

状态：初始化草案。消息类型和示例来自说明书；未确定的细节须 A/B/C 首次联调前确认，不能视为已实现接口。

## 关键操作封套
```json
{"type":"CARD_CREATE","room_id":"R001","client_id":"C001","operation_id":"C001:001","client_seq":1,"payload":{"text":"活动策划方案"}}
```

消息类型：CARD_CREATE、CARD_UPDATE、CARD_DELETE、COMMENT_CREATE、VOTE、ACK、ROOM_EVENT、SYNC_REQUEST、PING/PONG。

## 必须保持的语义
- 关键操作先持久化到客户端待发队列，再发送。
- A 以 operation_id 查重；重复操作不重复执行，返回已有结果与 ACK。
- 关键状态与 room_version 在同一事务中提交。
- B 负责有上限的退避重试，失败必须通知界面。
- 恢复顺序：处理未确认操作 → 快照/版本同步 → 显示已同步。
- AI 结果经用户审阅确认后保存；无密钥时提供演示降级。

## 首次联调待确认
- operation_id 唯一范围、客户端身份持久化及 client_seq 重置规则。
- ACK 完整字段、错误码、失败 ACK、重复标志与版本语义。
- HTTP 路径、WebSocket 地址、权限与加入房间流程。
- 快照字段、恢复握手、重发顺序和版本冲突处理。
- B 向 C 提供的函数签名、指标事件名与载荷。
- AI 输入裁剪、输出 JSON、超时和确认保存接口。

当前已实现接口仅 GET /health；上述业务接口待开发。
