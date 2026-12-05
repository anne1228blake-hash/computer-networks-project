# A 组接口

HTTP 成功为 {"ok":true,"data":...}，失败为 {"ok":false,"error":{"code":"...","message":"..."}}。除建房、加入和健康检查外，HTTP 请求须带 Authorization: Bearer <member_token>。

| 方法 | 路径 | 请求或用途 |
|---|---|---|
| POST | /api/rooms | title、display_name，返回 201 |
| POST | /api/rooms/join | room_code、display_name |
| GET | /api/rooms/{room_id}/members | 成员与在线状态 |
| GET | /api/rooms/{room_id}/cards | 卡片及 room_version |
| GET | /api/rooms/{room_id}/snapshot | 完整房间快照 |
| POST | /api/rooms/{room_id}/comments | operation_id、card_id、text |
| POST | /api/rooms/{room_id}/votes | operation_id、card_id、value（整数 0 或 1） |

创建和加入返回 room（room_id、room_code、title）、member（member_id、display_name、online）和 member_token。快照包含 room、members、cards、room_version。卡片包含 card_id、author_id、text、comments、vote_count 和当前成员的 my_vote。

WebSocket 地址为 /ws/rooms/{room_id}。首帧发送 {"type":"AUTH","payload":{"member_token":"..."}}，等待 READY。C 通过 B 的 enqueueOperation(type, payload) 提交五类关键操作。B 发送的帧包含 type、room_id、client_id、operation_id、client_seq、payload。上表两个 POST 写入口供兼容调用，三方联调采用下表的 WebSocket 操作。

| type | payload |
|---|---|
| CARD_CREATE | text |
| CARD_UPDATE | card_id、text |
| CARD_DELETE | card_id |
| COMMENT_CREATE | card_id、text |
| VOTE | card_id、value（1 投票，0 撤票） |

HTTP 写入的 data 与 WebSocket 成功回执均包含 type=ACK、operation_id、status=ok、room_version、duplicate。关键操作重试保持 operation_id 和业务载荷一致。重复操作返回原版本。同一编号改写请求内容返回 OPERATION_CONFLICT（HTTP 409）。WebSocket 写入失败返回 rejected 或 retryable 和 error。HTTP 5xx 可按原编号重试。

状态变化后广播 ROOM_EVENT，包含 operation_id、room_version 和 payload。payload.event_type 为操作类型，同级字段为变化内容。VOTE 包含 card_id、member_id、value、vote_count。CARD_CREATE 包含 card_id、author_id、text，新卡的评论和投票初始为空。重复提交或写入与当前状态相同的值时，成功 ACK 仍有效，且没有 ROOM_EVENT。

MEMBER_STATUS 的 payload 包含 member_id、display_name、online。C 按 member_id 新增或更新成员，独立于房间版本处理。一个成员打开多个页面时，第一个连接上线、最后一个连接下线时发送事件。首次进入和重连后以快照为成员列表基准。

PING 的 payload 原样随 PONG 返回。重连后收到 READY，补发未确认操作，再发送 {"type":"SYNC_REQUEST"}。SNAPSHOT 的 payload 与 HTTP 快照数据一致。客户端同步期间缓存 ROOM_EVENT，应用快照后仅处理版本更高的消息，发现版本跳号则重新同步。

C 可用带鉴权的房间快照获取 AI 整理所需文本。AI 服务路由与结果保存按 C 的输入输出契约接入，现阶段等待双方确认字段。

具体交接和验收见 [三方联调说明](联调交接.md)。

## 广播顺序与慢连接

服务器在同一写锁中提交数据库事务，并按提交顺序将回执和广播放入连接队列。每条连接由独立任务发送，队列最多保留 64 条消息，单条发送限时 2 秒。达到上限或发送超时时关闭连接（1013）。客户端按断线恢复流程重连，通过快照更新到服务端最新版本。ACK 说明操作已提交，收到 ACK 后仍以 ROOM_EVENT 或快照更新界面。

## 三端验收场景

| 场景 | 操作 | 预期 |
|---|---|---|
| 提交后未收到确认 | 投票成功后模拟丢弃回执，使用原 operation_id 重试 | 回执 duplicate=true，原版本和票数保持，其他成员只收到一次业务广播 |
| 断线期间有新消息 | 一端断线，其他端新增卡片，断线端恢复后补发离线评论，再请求快照 | 评论保留，快照包含其他端新增卡片，三端版本一致 |
| 相同编号不同载荷 | 重用投票编号，把 value 从 1 改成 0 | 服务端返回 OPERATION_CONFLICT，原投票保持 |
| 重复打开页面 | 同一成员使用两个连接，关闭其中一个 | 成员仍在线，最后一个连接关闭后广播离线 |
