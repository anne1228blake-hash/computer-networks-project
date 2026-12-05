# B：可靠性与网络实验

浏览器实现位于 ../frontend/js/reliable_sender.js、reconnect_sync.js、network_simulator.js。本目录保存规则与实验记录，避免另写重复实现。

负责持久待发队列、operation_id/client_seq、ACK、有限退避重试、重连补发、延迟/断连/重复投递和指标事件。服务端查重与事务由 A 实现。指标包括 RTT、队列长度、重试数、服务端去重数、恢复耗时；具体事件契约见 docs/protocol.md，待共同确认。

## C 接入

建房或加入后，用同源页面调用 `reconnect_sync.js` 的
`connectRoom({room_id, member_id, member_token, onSnapshot, onRoomEvent, onError})`。
三个身份字段来自建房或加入的响应。两个状态回调同步应用数据。
`onSnapshot(snapshot)` 用快照替换当前视图，`onRoomEvent(frame)` 接收
`ROOM_EVENT` 和服务端的 `MEMBER_STATUS`，后者按成员编号更新在线状态。
`onError(error)` 可选，用于显示连接或同步错误。离开房间时调用返回的关闭函数。

通过 `reliable_sender.js` 的 `enqueueOperation(type, payload)` 持久化关键操作。
通过 `reconnect_sync.js` 上的 `networkEvents` 订阅 `network-event`。
入队结果只确认本地保存。最终发送结果由 `operation_succeeded` 或
`operation_failed` 事件的 `operation_id` 匹配。界面数据仍由广播和快照更新。
实验控制函数及 `getMetrics()`、`getRecoveryStatus()` 可从
`network_simulator.js` 导入。延迟只施加于操作发送，ACK 超时从实际发送开始计时。
RTT 由 PING/PONG 测量。实验延迟可通过操作在待发队列中的停留观察。

## 联调检查

启动已具备 A 组 HTTP、WebSocket 和数据库模块的服务后，运行
`node tests/b_reliability.mjs`。测试需要 Edge 和 Playwright。
默认测试地址是 `http://127.0.0.1:8765`，可通过 `COLLAB_TEST_URL` 修改。
`PLAYWRIGHT_MODULE` 可指向已安装的 Playwright 模块。请使用独立测试数据库，
脚本会创建房间并连接三个客户端。
